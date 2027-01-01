package link

import (
	"maps"
	"path"
	"slices"
)

// Difference is one difference between two versions of link.json.
type Difference struct {
	Part string `json:"part"` // servers, runs, power, terminals, probes, metrics, clipboard
	Name string `json:"name,omitempty"`
	Kind string `json:"kind"` // added, removed, changed
	// Fields are the settings that differ, for a change.
	Fields []string `json:"fields,omitempty"`
	// Opens: Orbit could reach or run something it could not before.
	Opens bool `json:"opens,omitempty"`
	// After is the new entry. It is only shown on this computer, before a yes.
	After any `json:"-"`
}

// Compare lists what is different, in the order of the file. When it is not sure that a change
// takes something away, it says that the change opens something.
func Compare(before, after File) []Difference {
	out := compare("servers", before.Servers, after.Servers, func(s Server) string { return s.Name }, changedServer)
	out = append(out, compareRuns(before.Runs, after.Runs)...)
	out = append(out, compare("power", before.Power, after.Power, func(t PowerTarget) string { return t.ID }, changedPower)...)
	out = append(out, compare("terminals", before.Terminals, after.Terminals, func(t Terminal) string { return t.ID }, func(a, b Terminal) (d diff) {
		d.field("device", a.Device == b.Device, true)
		d.field("ssh", a.SSH == b.SSH, true)
		return
	})...)
	out = append(out, compare("probes", before.Probes, after.Probes, func(p Probe) string { return p.Device }, func(a, b Probe) (d diff) {
		d.field("ssh", a.SSH == b.SSH, true)
		return
	})...)
	switch b, a := before.Clipboard, after.Clipboard; {
	case b == nil && a != nil:
		out = append(out, Difference{Part: "clipboard", Kind: "added", Opens: true, After: a})
	case b != nil && a == nil:
		out = append(out, Difference{Part: "clipboard", Kind: "removed"})
	case b != nil:
		var d diff
		d.field("database", b.Database == a.Database, true)
		d.field("exclude", slices.Equal(b.Exclude, a.Exclude), !within(b.Exclude, a.Exclude))
		if len(d.fields) > 0 {
			out = append(out, Difference{Part: "clipboard", Kind: "changed", Fields: d.fields, Opens: d.opens, After: a})
		}
	}
	on := func(f File) bool { return f.Metrics == nil || *f.Metrics }
	if on(before) != on(after) {
		out = append(out, Difference{Part: "metrics", Kind: "changed", Fields: []string{"metrics"}, Opens: on(after)})
	}
	return out
}

type diff struct {
	fields []string
	opens  bool
}

func (d *diff) field(name string, same, opens bool) {
	if !same {
		d.fields = append(d.fields, name)
		d.opens = d.opens || opens
	}
}

// compare matches entries by name. Two entries with one name only happen for probes, and then
// each is compared with the first that is left.
func compare[T any](part string, before, after []T, name func(T) string, changed func(a, b T) diff) []Difference {
	out := []Difference{}
	left := slices.Clone(before)
	for _, b := range after {
		i := slices.IndexFunc(left, func(a T) bool { return name(a) == name(b) })
		if i < 0 {
			out = append(out, Difference{Part: part, Name: name(b), Kind: "added", Opens: true, After: b})
			continue
		}
		if d := changed(left[i], b); len(d.fields) > 0 {
			out = append(out, Difference{part, name(b), "changed", d.fields, d.opens, b})
		}
		left = slices.Delete(left, i, i+1)
	}
	for _, a := range left {
		out = append(out, Difference{Part: part, Name: name(a), Kind: "removed"})
	}
	return out
}

func changedServer(a, b Server) (d diff) {
	d.field("command", slices.Equal(a.Command, b.Command), true)
	d.field("url", a.URL == b.URL, true)
	d.field("socket", a.Socket == b.Socket && a.Path == b.Path, true)
	d.field("env", maps.Equal(a.Env, b.Env), true)
	d.field("secrets", slices.Equal(a.Secrets, b.Secrets), !within(b.Secrets, a.Secrets))
	d.field("bearer", a.Bearer == b.Bearer, true)
	// A new pattern takes nothing new when an old one covers it as a plain name.
	covered := func(p string) bool {
		return slices.ContainsFunc(a.Tools, func(old string) bool {
			ok, _ := path.Match(old, p)
			return old == p || old == "*" || (ok && toolRe.MatchString(p))
		})
	}
	d.field("tools", slices.Equal(a.Tools, b.Tools), !all(b.Tools, covered))
	return
}

func changedPower(a, b PowerTarget) (d diff) {
	argv := func(name string, x, y []string) { d.field(name, slices.Equal(x, y), len(y) > 0) }
	d.field("device", a.Device == b.Device, true)
	argv("on", a.On, b.On)
	argv("shutdown", a.Shutdown, b.Shutdown)
	argv("cut", a.Cut, b.Cut)
	argv("live", a.Live, b.Live)
	argv("energy", a.Energy, b.Energy)
	d.field("tariff", a.Tariff == b.Tariff, false)
	return
}

func compareRuns(a, b *Runs) []Difference {
	if a == nil {
		a = &Runs{}
	}
	if b == nil {
		b = &Runs{}
	}
	out := compare("runs", a.Workspaces, b.Workspaces, func(w Workspace) string { return w.ID }, func(x, y Workspace) (d diff) {
		// From the one that may do least to the one that may do most.
		rank := []string{"plan", "default", "accept-edits", "full"}
		d.field("path", x.Path == y.Path, true)
		d.field("harness", slices.Equal(x.Harness, y.Harness), !within(y.Harness, x.Harness))
		d.field("permission", x.Permission == y.Permission, slices.Index(rank, y.Permission) > slices.Index(rank, x.Permission))
		// A check is a command of the owner: a new one is something Orbit can have run.
		d.field("checks", slices.Equal(x.Checks, y.Checks), !within(y.Checks, x.Checks))
		d.field("setup", slices.Equal(x.Setup, y.Setup), !within(y.Setup, x.Setup))
		d.field("push", x.Push == y.Push, y.Push)
		d.field("merge", x.Merge == y.Merge, y.Merge)
		d.field("ask", x.Ask == y.Ask, y.Ask)
		d.field("office", x.Office == y.Office, y.local())
		d.field("herdr", x.Herdr == y.Herdr, y.Herdr)
		return
	})
	var d diff
	if len(a.Workspaces) > 0 && len(b.Workspaces) > 0 {
		d.field("parallel", a.Parallel == b.Parallel, false)
		d.field("minutes", a.Minutes == b.Minutes, false)
	}
	if len(d.fields) > 0 {
		out = append(out, Difference{Part: "runs", Kind: "changed", Fields: d.fields})
	}
	return out
}

func within(list, of []string) bool {
	return all(list, func(s string) bool { return slices.Contains(of, s) })
}

func all(list []string, ok func(string) bool) bool {
	return !slices.ContainsFunc(list, func(s string) bool { return !ok(s) })
}
