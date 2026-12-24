// Package vault counts weak points of a Bitwarden vault on the owner's own computer. Only the
// numbers in Report leave it. It uses the official "bw" program and never keeps a password:
// the types below hold whether there is one, not what it is.
package vault

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"time"
	"unicode"
)

// Report is everything that is sent to Orbit.
type Report struct {
	CollectedAt string `json:"collected_at"`
	Total       int    `json:"total"`
	Reused      int    `json:"reused"`
	Weak        int    `json:"weak"`
	Old         int    `json:"old"`
	NoTOTP      int    `json:"no_totp"`
	PlainHTTP   int    `json:"plain_http"`
	// Leaked is null when leaks were not checked.
	Leaked *int `json:"leaked"`
}

// Finding is shown in the terminal only.
type Finding struct {
	Name     string
	Problems []string
}

// Runner runs bw with these arguments and returns its output.
type Runner func(ctx context.Context, args ...string) ([]byte, error)

// present is true for a value that is there. The value itself is not kept.
type present bool

func (p *present) UnmarshalJSON(b []byte) error {
	*p = present(len(b) > 2 && string(b) != "null")
	return nil
}

type item struct {
	ID           string  `json:"id"`
	Type         int     `json:"type"`
	Name         string  `json:"name"`
	Organization *string `json:"organizationId"`
	Created      string  `json:"creationDate"`
	Login        *struct {
		Password present           `json:"password"`
		TOTP     present           `json:"totp"`
		Passkeys []json.RawMessage `json:"fido2Credentials"`
		Changed  *string           `json:"passwordRevisionDate"`
		URIs     []struct {
			URI string `json:"uri"`
		} `json:"uris"`
	} `json:"login"`
}

type health struct {
	ID       string  `json:"id"`
	Strength *int    `json:"passwordStrength"`
	Reuse    *int    `json:"reuseCount"`
	Exposed  bool    `json:"exposed"`
	Failed   present `json:"exposedError"`
}

const (
	loginType  = 1
	weakBelow  = 3 // of 4, on Bitwarden's own scale
	oldAfter   = 365 * 24 * time.Hour
	errMessage = "bw gave an answer that this version does not understand"
)

// Check reads the unlocked vault. Items that belong to an organization are left out, because
// they are not only the owner's. With leaks, bw asks Have I Been Pwned about each password.
func Check(ctx context.Context, bw Runner, leaks bool, now time.Time) (Report, []Finding, error) {
	none := Report{}
	out, err := bw(ctx, "list", "items")
	if err != nil {
		return none, nil, err
	}
	var items []item
	// The error of the decoder can quote the vault, so it is not passed on.
	if json.Unmarshal(out, &items) != nil {
		return none, nil, errors.New(errMessage)
	}
	args := []string{"report", "password-health"}
	if !leaks {
		args = append(args, "--no-check-exposed")
	}
	if out, err = bw(ctx, args...); err != nil {
		return none, nil, fmt.Errorf("%w (this needs a bw that knows \"bw report password-health\")", err)
	}
	var rows []health
	if json.Unmarshal(out, &rows) != nil {
		return none, nil, errors.New(errMessage)
	}
	byID := map[string]health{}
	for _, h := range rows {
		byID[h.ID] = h
	}

	r := Report{CollectedAt: now.UTC().Format(time.RFC3339)}
	leaked := 0
	var found []Finding
	for _, i := range items {
		if i.Type != loginType || i.Login == nil || !bool(i.Login.Password) || i.Organization != nil {
			continue
		}
		h, ok := byID[i.ID]
		if !ok {
			return none, nil, errors.New("bw did not report on every login")
		}
		if leaks && bool(h.Failed) {
			return none, nil, errors.New("the leak check did not finish, try again")
		}
		r.Total++
		f := Finding{Name: printable(i.Name)}
		note := func(bad bool, count *int, problem string) {
			if bad {
				*count++
				f.Problems = append(f.Problems, problem)
			}
		}
		changed := i.Created
		if i.Login.Changed != nil {
			changed = *i.Login.Changed
		}
		at, err := time.Parse(time.RFC3339, changed)
		if err != nil {
			return none, nil, errors.New(errMessage)
		}
		note(leaks && h.Exposed, &leaked, "leaked")
		note(h.Reuse != nil && *h.Reuse > 1, &r.Reused, "reused")
		note(h.Strength != nil && *h.Strength < weakBelow, &r.Weak, "weak")
		note(now.Sub(at) > oldAfter, &r.Old, "older than a year")
		note(!bool(i.Login.TOTP) && len(i.Login.Passkeys) == 0, &r.NoTOTP, "no second step in Bitwarden")
		plain := false
		for _, u := range i.Login.URIs {
			plain = plain || plainHTTP(u.URI)
		}
		note(plain, &r.PlainHTTP, "http address")
		if len(f.Problems) > 0 {
			found = append(found, f)
		}
	}
	if leaks {
		r.Leaked = &leaked
	}
	return r, found, nil
}

// plainHTTP is true for a public address without encryption. Devices at home often have no other.
func plainHTTP(v string) bool {
	u, err := url.Parse(strings.TrimSpace(v))
	if err != nil || !strings.EqualFold(u.Scheme, "http") {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if ip := net.ParseIP(host); ip != nil {
		return !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast()
	}
	return strings.Contains(host, ".") && !strings.HasSuffix(host, ".local") && !strings.HasSuffix(host, ".localhost")
}

// printable keeps a name from controlling the terminal.
func printable(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsPrint(r) {
			return r
		}
		return '?'
	}, s)
}
