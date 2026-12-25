package link

// This computer and the owner's other servers: updates that wait, ports that listen, and
// who tried to sign in. Addresses stay here.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

func command(ctx context.Context, limit time.Duration, name string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Env = plain("LC_ALL=C")
	cmd.WaitDelay = time.Second
	hide(cmd)
	out, err := cmd.Output()
	return string(out), err
}

func update(name, severity string) Finding {
	return Finding{Key: "update/" + name, Kind: "update", Severity: severity, Title: name, Package: name}
}

// aptUpdates reads "apt list --upgradable". Only updates from a security source count.
func aptUpdates(out string) (list []Finding) {
	for line := range strings.Lines(out) {
		name, rest, ok := strings.Cut(line, "/")
		suite, rest, _ := strings.Cut(rest, " ")
		if ok && strings.Contains(suite, "-security") {
			f := update(name, "medium")
			f.Fix, _, _ = strings.Cut(rest, " ")
			list = append(list, f)
		}
	}
	return list
}

func macUpdates(out string) (list []Finding) {
	for line := range strings.Lines(out) {
		if _, label, ok := strings.Cut(line, "* Label: "); ok {
			list = append(list, update(strings.TrimSpace(label), "medium"))
		}
	}
	return list
}

const windowsUpdates = `$s=(New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher()
$s.Search('IsInstalled=0 and IsHidden=0').Updates | Where-Object { $_.Categories | Where-Object { $_.Name -eq 'Security Updates' } } | ForEach-Object { $_.Title }
if (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') { 'orbit-reboot-required' }`

func updates(ctx context.Context) Report {
	r := Report{Check: "updates", OK: true, Complete: true}
	reboot := func() {
		r.Findings = append(r.Findings, Finding{Key: "reboot", Kind: "reboot", Severity: "medium", Title: "reboot_required"})
	}
	var out string
	var err error
	switch runtime.GOOS {
	case "linux":
		if out, err = command(ctx, 2*time.Minute, "apt", "list", "--upgradable"); err != nil {
			return failed("updates", "", "apt_unavailable")
		}
		r.Tool, r.Findings = "apt", aptUpdates(out)
		if _, err := os.Stat("/var/run/reboot-required"); err == nil {
			reboot()
		}
	case "darwin":
		if out, err = command(ctx, 10*time.Minute, "softwareupdate", "-l"); err != nil {
			return failed("updates", "", "softwareupdate_failed")
		}
		r.Tool, r.Findings = "softwareupdate", macUpdates(out)
	case "windows":
		if out, err = command(ctx, 10*time.Minute, "powershell", "-NoProfile", "-NonInteractive", "-Command", windowsUpdates); err != nil {
			return failed("updates", "", "windows_update_failed")
		}
		r.Tool = "windows-update"
		for line := range strings.Lines(out) {
			switch title := strings.TrimSpace(line); title {
			case "":
			case "orbit-reboot-required":
				reboot()
			default:
				r.Findings = append(r.Findings, update(title, "medium"))
			}
		}
	default:
		return failed("updates", "", "unsupported_system")
	}
	return r
}

// listening turns "ip:port" of a listening socket into a finding. Loopback is left out.
func listening(seen map[int]bool, list []Finding, address, program string) []Finding {
	i := strings.LastIndexByte(address, ':')
	if i < 0 {
		return list
	}
	host, _, _ := strings.Cut(strings.Trim(address[:i], "[]"), "%")
	port, err := strconv.Atoi(address[i+1:])
	if ip := net.ParseIP(host); err != nil || port <= 0 || (ip != nil && ip.IsLoopback()) || seen[port] {
		return list
	}
	seen[port] = true
	title := "tcp/" + address[i+1:]
	if program != "" {
		title += " " + program
	}
	return append(list, Finding{Key: "tcp/" + address[i+1:], Kind: "port", Severity: "info", Title: title, Port: port})
}

var ssProgram = regexp.MustCompile(`\(\("([^"]+)"`)

// sockets reads the list of listening sockets of this system.
func sockets(system, out string) (list []Finding) {
	seen := map[int]bool{}
	for line := range strings.Lines(out) {
		f := strings.Fields(line)
		switch {
		case system == "linux" && len(f) >= 4 && f[0] == "LISTEN":
			program := ""
			if m := ssProgram.FindStringSubmatch(line); m != nil {
				program = m[1]
			}
			list = listening(seen, list, f[3], program)
		case system == "darwin" && len(f) >= 10 && f[len(f)-1] == "(LISTEN)":
			list = listening(seen, list, f[len(f)-2], f[0])
		case system == "windows" && len(f) >= 4 && f[0] == "TCP" && f[3] == "LISTENING":
			list = listening(seen, list, f[1], "")
		}
	}
	slices.SortFunc(list, func(a, b Finding) int { return a.Port - b.Port })
	return list
}

func ports(ctx context.Context) Report {
	name, args := "ss", []string{"-tlnpH"}
	switch runtime.GOOS {
	case "darwin":
		name, args = "lsof", []string{"-nP", "-iTCP", "-sTCP:LISTEN"}
	case "windows":
		name, args = "netstat", []string{"-ano", "-p", "tcp"}
	}
	out, err := command(ctx, time.Minute, name, args...)
	if err != nil {
		return failed("ports", "", name+"_failed")
	}
	// lsof shows only this user's programs unless it runs as root.
	return Report{Check: "ports", OK: true, Complete: true, Tool: name, Findings: sockets(runtime.GOOS, out)}
}

var (
	refused  = regexp.MustCompile(`^(Failed \S+ for|Invalid user|Disconnected from (invalid|authenticating) user)`)
	accepted = regexp.MustCompile(`^Accepted \S+ for (\S+) from (\S+) `)
)

// sshLog counts refused tries and notices a user signing in from a new place.
func sshLog(out string, known []string) (list []Finding, logins []string) {
	seen := map[string]bool{}
	for _, k := range known {
		seen[k] = true
	}
	tries := 0
	fresh := map[string]int{}
	for line := range strings.Lines(out) {
		if refused.MatchString(line) {
			tries++
		} else if m := accepted.FindStringSubmatch(line); m != nil {
			h := sha256.Sum256([]byte(m[1] + " " + m[2]))
			key := hex.EncodeToString(h[:8])
			if !seen[key] {
				seen[key] = true
				known = append(known, key)
				fresh[m[1]]++
			}
		}
	}
	if tries >= 20 {
		severity := "medium"
		if tries >= 200 {
			severity = "high"
		}
		list = append(list, Finding{Key: "ssh_failures", Kind: "auth", Severity: severity, Title: "ssh_failures", Location: strconv.Itoa(tries)})
	}
	// The first look only learns who is usual.
	if len(seen) > len(fresh) {
		for user, n := range fresh {
			list = append(list, Finding{Key: "ssh_new_source/" + user, Kind: "auth", Severity: "high", Title: "ssh_new_source", Location: fmt.Sprintf("%s · %d", user, n)})
		}
	}
	if len(known) > 500 {
		known = known[len(known)-500:]
	}
	return list, known
}

func (s *Scanner) host(ctx context.Context, mem *scanMemory, emit func(Report)) {
	emit(updates(ctx))
	emit(ports(ctx))
	if runtime.GOOS != "linux" {
		return
	}
	out, err := command(ctx, time.Minute, "journalctl", "-t", "sshd", "-t", "sshd-session", "--since", "-24h", "--no-pager", "-q", "-o", "cat")
	// Without the right to read the journal it prints nothing, which looks like a quiet day.
	if err != nil || (strings.TrimSpace(out) == "" && !journalReadable(ctx)) {
		emit(failed("auth", "", "journal_not_readable"))
		return
	}
	list, logins := sshLog(out, mem.Logins)
	mem.Logins = logins
	// A new place is shown until the next look, a day later.
	emit(Report{Check: "auth", OK: true, Complete: true, Tool: "journalctl", Findings: list})
}

func journalReadable(ctx context.Context) bool {
	out, err := command(ctx, time.Minute, "journalctl", "--system", "-n", "1", "--no-pager", "-q", "-o", "cat")
	return err == nil && strings.TrimSpace(out) != ""
}

// usualPorts are where services that should not be open to everyone tend to listen.
var usualPorts = []int{21, 22, 23, 25, 80, 443, 445, 1433, 2375, 2376, 3000, 3001, 3306, 3389, 5000, 5432, 5900, 6379, 8000, 8080, 8443, 8888, 9000, 9090, 9200, 11211, 27017}

func lookFromOutside(ctx context.Context, o Outside) Report {
	expect := o.Expect
	if expect == 0 {
		expect = 443
	}
	list := o.Ports
	if len(list) == 0 {
		list = usualPorts
	}
	answers := func(port int) bool {
		d := net.Dialer{Timeout: 4 * time.Second}
		c, err := d.DialContext(ctx, "tcp", net.JoinHostPort(o.Address, strconv.Itoa(port)))
		if err != nil {
			return false
		}
		c.Close()
		return true
	}
	if !answers(expect) {
		return failed("exposed", o.Name, "target_unreachable")
	}
	var mu sync.Mutex
	var wg sync.WaitGroup
	open := []int{}
	limit := make(chan struct{}, 8)
	for _, p := range list {
		wg.Add(1)
		limit <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-limit }()
			if answers(p) {
				mu.Lock()
				open = append(open, p)
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	slices.Sort(open)
	r := Report{Check: "exposed", Target: o.Name, OK: true, Complete: ctx.Err() == nil, Tool: "tcp"}
	for _, p := range open {
		// Web ports are meant to be open.
		if p != 80 && p != 443 {
			title := "tcp/" + strconv.Itoa(p)
			r.Findings = append(r.Findings, Finding{Key: title, Kind: "port", Severity: "medium", Title: title, Port: p})
		}
	}
	return r
}
