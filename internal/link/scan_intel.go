package link

// Who knows about vulnerabilities: OSV for what is affected, CISA for what is being
// exploited, FIRST for how likely that is. Only package names, versions and CVE numbers
// are sent out.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

type intel struct {
	osv, kev, epss string
	http           *http.Client
	cache          map[string]*advisory
}

func newIntel() *intel {
	return &intel{
		osv: "https://api.osv.dev", kev: "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
		epss: "https://api.first.org/data/v1/epss", http: &http.Client{Timeout: 30 * time.Second}, cache: map[string]*advisory{},
	}
}

type advisory struct {
	ID       string
	Aliases  []string
	Summary  string
	Severity []struct{ Type, Score string }
	Database struct {
		Severity string
	} `json:"database_specific"`
	Affected []struct {
		Package struct{ Name, Ecosystem string }
		Ranges  []struct {
			Type   string
			Events []struct{ Introduced, Fixed string }
		}
		Database struct{ Informational string } `json:"database_specific"`
	}
	Withdrawn string
}

var ecosystems = map[string]string{"npm": "npm", "rust": "crates.io", "go": "Go", "pip": "PyPI"}

func (i *intel) call(ctx context.Context, method, url string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "orbit-link")
	res, err := i.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("status %d", res.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(out)
}

// affected returns the advisory ids for each package, in the order given.
func (i *intel) affected(ctx context.Context, list []pkg) ([][]string, error) {
	type query struct {
		Package map[string]string `json:"package"`
		Version string            `json:"version"`
		Page    string            `json:"page_token,omitempty"`
	}
	out := make([][]string, len(list))
	queries := make([]query, len(list))
	todo := make([]int, len(list))
	for k, p := range list {
		queries[k] = query{Package: map[string]string{"ecosystem": ecosystems[p.eco], "name": p.name}, Version: p.version}
		todo[k] = k
	}
	for round := 0; len(todo) > 0; round++ {
		if round > 20 {
			return nil, fmt.Errorf("too many pages")
		}
		var more []int
		for part := range slices.Chunk(todo, 500) {
			in := struct {
				Queries []query `json:"queries"`
			}{}
			for _, k := range part {
				in.Queries = append(in.Queries, queries[k])
			}
			var res struct {
				Results []struct {
					Vulns []struct{ ID string }
					Next  string `json:"next_page_token"`
				}
			}
			if err := i.call(ctx, http.MethodPost, i.osv+"/v1/querybatch", in, &res); err != nil {
				return nil, err
			}
			if len(res.Results) != len(part) {
				return nil, fmt.Errorf("an answer is missing")
			}
			for n, r := range res.Results {
				k := part[n]
				for _, v := range r.Vulns {
					out[k] = append(out[k], v.ID)
				}
				if r.Next != "" {
					queries[k].Page = r.Next
					more = append(more, k)
				}
			}
		}
		todo = more
	}
	return out, nil
}

func (i *intel) advisory(ctx context.Context, id string) (*advisory, error) {
	if a := i.cache[id]; a != nil {
		return a, nil
	}
	a := &advisory{}
	if err := i.call(ctx, http.MethodGet, i.osv+"/v1/vulns/"+id, nil, a); err != nil {
		return nil, err
	}
	i.cache[id] = a
	return a, nil
}

// exploited is the CISA list of CVEs that are being used in attacks.
func (i *intel) exploited(ctx context.Context) ([]string, error) {
	var res struct{ Vulnerabilities []struct{ CveID string } }
	if err := i.call(ctx, http.MethodGet, i.kev, nil, &res); err != nil {
		return nil, err
	}
	var out []string
	for _, v := range res.Vulnerabilities {
		out = append(out, v.CveID)
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("the list is empty")
	}
	return out, nil
}

// likely is the EPSS score of each CVE: the chance of exploitation in the next 30 days.
func (i *intel) likely(ctx context.Context, cves []string) (map[string]float64, error) {
	out := map[string]float64{}
	for part := range slices.Chunk(cves, 100) {
		var res struct{ Data []struct{ CVE, EPSS string } }
		if err := i.call(ctx, http.MethodGet, i.epss+"?cve="+strings.Join(part, ","), nil, &res); err != nil {
			return out, err
		}
		for _, d := range res.Data {
			if v, err := strconv.ParseFloat(d.EPSS, 64); err == nil {
				out[d.CVE] = v
			}
		}
	}
	return out, nil
}

// severity takes the word of the database, or works it out from the CVSS 3 vector.
func (a *advisory) severity() string {
	switch s := strings.ToLower(a.Database.Severity); s {
	case "critical", "high", "low":
		return s
	case "moderate", "medium":
		return "medium"
	}
	for _, s := range a.Severity {
		if s.Type == "CVSS_V3" {
			switch v := cvss(s.Score); {
			case v >= 9:
				return "critical"
			case v >= 7:
				return "high"
			case v >= 4:
				return "medium"
			case v > 0:
				return "low"
			}
		}
	}
	return "unknown"
}

// cvss is the base score of a CVSS 3.x vector, 0 when it can not be read.
func cvss(vector string) float64 {
	m := map[string]string{}
	for _, part := range strings.Split(vector, "/") {
		k, v, _ := strings.Cut(part, ":")
		m[k] = v
	}
	changed := m["S"] == "C"
	privileges := map[string]float64{"N": 0.85, "L": 0.62, "H": 0.27}
	if changed {
		privileges = map[string]float64{"N": 0.85, "L": 0.68, "H": 0.5}
	}
	impacts := map[string]float64{"H": 0.56, "L": 0.22, "N": 0}
	av, ac := map[string]float64{"N": 0.85, "A": 0.62, "L": 0.55, "P": 0.2}[m["AV"]], map[string]float64{"L": 0.77, "H": 0.44}[m["AC"]]
	ui, pr := map[string]float64{"N": 0.85, "R": 0.62}[m["UI"]], privileges[m["PR"]]
	if av == 0 || ac == 0 || ui == 0 || pr == 0 {
		return 0
	}
	iss := 1 - (1-impacts[m["C"]])*(1-impacts[m["I"]])*(1-impacts[m["A"]])
	impact := 6.42 * iss
	if changed {
		impact = 7.52*(iss-0.029) - 3.25*math.Pow(iss-0.02, 15)
	}
	if impact <= 0 {
		return 0
	}
	total := impact + 8.22*av*ac*pr*ui
	if changed {
		total *= 1.08
	}
	return math.Ceil(math.Min(total, 10)*10-1e-9) / 10
}

// newer compares versions number by number. A pre-release is older than its release.
func newer(a, b string) bool {
	split := func(v string) ([]int, string) {
		v, _, _ = strings.Cut(strings.TrimPrefix(v, "v"), "+")
		core, pre, _ := strings.Cut(v, "-")
		var n []int
		for _, s := range strings.Split(core, ".") {
			x, _ := strconv.Atoi(s)
			n = append(n, x)
		}
		for len(n) < 4 {
			n = append(n, 0)
		}
		return n, pre
	}
	x, p := split(a)
	y, q := split(b)
	if c := slices.Compare(x, y); c != 0 {
		return c > 0
	}
	return p != q && (p == "" || (q != "" && p > q))
}

// fixed is the nearest version above the one in use that the advisory calls fixed.
func (a *advisory) fixed(p pkg) (version, informational string) {
	for _, f := range a.Affected {
		if f.Package.Name != p.name || f.Package.Ecosystem != ecosystems[p.eco] {
			continue
		}
		informational = f.Database.Informational
		for _, r := range f.Ranges {
			for _, e := range r.Events {
				if r.Type != "GIT" && e.Fixed != "" && newer(e.Fixed, p.version) && (version == "" || newer(version, e.Fixed)) {
					version = e.Fixed
				}
			}
		}
	}
	return version, informational
}
