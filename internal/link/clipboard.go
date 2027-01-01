package link

import (
	"database/sql"
	"errors"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"unicode"
	"unicode/utf8"

	_ "modernc.org/sqlite"
)

// ClipboardConfig lets the owner search the GlazeClip history of this computer from Orbit and from
// the desktop app. It is off until link.json names it. Only history.db is ever opened, read only:
// the vault of GlazeClip is a different file, and nothing here knows where it is.
type ClipboardConfig struct {
	// Exclude hides what was copied from these apps, on top of password managers.
	Exclude []string `json:"exclude,omitempty"`
	// Database is history.db when GlazeClip keeps it somewhere else.
	Database string `json:"database,omitempty"`
}

func (c ClipboardConfig) check() error {
	if len(c.Exclude) > 40 {
		return errors.New("at most 40 excluded apps")
	}
	if c.Database != "" && (!filepath.IsAbs(c.Database) || filepath.Base(c.Database) != "history.db") {
		return errors.New("database is the full path of history.db")
	}
	return nil
}

func (c ClipboardConfig) path() string {
	if c.Database != "" {
		return c.Database
	}
	home, _ := os.UserHomeDir()
	if runtime.GOOS == "windows" {
		return filepath.Join(os.Getenv("APPDATA"), "GlazeClip", "history.db")
	}
	// GlazeClip writes to the first. Its privacy page names the second.
	own := filepath.Join(home, "Library", "Application Support", "GlazeClip", "history.db")
	if other := filepath.Join(home, "Library", "Application Support", "com.glazeclip.app", "history.db"); !isFile(own) && isFile(other) {
		return other
	}
	return own
}

// Clip is what leaves the computer of one copied thing. Pictures and files only say what they are.
type Clip struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Text   string `json:"text"`
	Cut    bool   `json:"cut,omitempty"`
	App    string `json:"app,omitempty"`
	Bytes  int64  `json:"bytes"`
	Pinned bool   `json:"pinned,omitempty"`
	At     int64  `json:"at"` // Unix seconds
}

const (
	maxClips    = 40
	maxClipText = 16 << 10
	// All text of one answer. JSON can make a byte six, and the hub closes a frame over 2 MB.
	maxClipAll = 256 << 10
	// How far back one search looks. GlazeClip keeps 1000 unpinned by default.
	clipRows = 2000
)

var (
	errClipsOff = &Error{Code: "clipboard_off", Message: "link.json does not share the clipboard of this computer"}
	errNoClips  = &Error{Code: "no_glazeclip", Message: "no GlazeClip history was found on this computer"}
)

// Clips searches the history, newest first. Words are matched without regard to case.
func Clips(cfg *ClipboardConfig, query string) ([]Clip, error) {
	if cfg == nil {
		return nil, errClipsOff
	}
	file := cfg.path()
	if _, err := os.Stat(file); err != nil {
		return nil, errNoClips
	}
	db, err := sql.Open("sqlite", sqliteURL(file, "mode=ro&_pragma=busy_timeout(2000)"))
	if err != nil {
		return nil, errNoClips
	}
	defer db.Close()
	rows, err := db.Query(`SELECT id, type, coalesce(title, ''), coalesce(content, preview, ''), coalesce(source_app, ''), coalesce(byte_size, 0), coalesce(pinned, 0), created_at
		FROM clips WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT ?`, clipRows)
	if err != nil {
		return nil, &Error{Code: "clipboard_unread", Message: "the GlazeClip history could not be read"}
	}
	defer rows.Close()
	words := strings.Fields(strings.ToLower(query))
	out := []Clip{}
	for total := 0; rows.Next() && len(out) < maxClips && total < maxClipAll; {
		var c Clip
		var title, content string
		var pinned int
		var at int64
		if rows.Scan(&c.ID, &c.Kind, &title, &content, &c.App, &c.Bytes, &pinned, &at) != nil {
			continue
		}
		if excluded(c.App, cfg.Exclude) || Sensitive(content) || Sensitive(title) {
			continue
		}
		all := strings.ToLower(title + "\n" + content + "\n" + c.App)
		if !containsAll(all, words) {
			continue
		}
		switch c.Kind {
		case "image":
			content = title
		case "file":
			content = baseNames(content)
		}
		c.Text, c.Cut = clipCut(content, maxClipText)
		c.Pinned = pinned != 0
		// GlazeClip counts in milliseconds.
		if c.At = at; at > 1e11 {
			c.At = at / 1000
		}
		total += len(c.Text)
		out = append(out, c)
	}
	return out, rows.Err()
}

// A URL, so that a space or a question mark in the path stays part of the path.
func sqliteURL(file, query string) string {
	slashed := filepath.ToSlash(file)
	if !strings.HasPrefix(slashed, "/") {
		slashed = "/" + slashed
	}
	return (&url.URL{Scheme: "file", Path: slashed, RawQuery: query}).String()
}

func containsAll(text string, words []string) bool {
	for _, w := range words {
		if !strings.Contains(text, w) {
			return false
		}
	}
	return true
}

func clipCut(s string, n int) (string, bool) {
	if len(s) <= n {
		return s, false
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n], true
}

// A file clip holds paths: the folders stay here.
func baseNames(paths string) string {
	lines := strings.Split(paths, "\n")
	for i, p := range lines {
		p = strings.TrimRight(p, `/\`)
		lines[i] = p[strings.LastIndexAny(p, `/\`)+1:]
	}
	return strings.Join(lines, "\n")
}

var passwordApps = []string{"1password", "bitwarden", "keychain", "keepass", "lastpass", "dashlane", "proton pass", "enpass", "passwords"}

func excluded(app string, more []string) bool {
	a := strings.ToLower(app)
	if a == "" {
		return false
	}
	for _, x := range passwordApps {
		if strings.Contains(a, x) {
			return true
		}
	}
	for _, x := range more {
		if strings.EqualFold(app, x) {
			return true
		}
	}
	return false
}

var (
	secretRe  = regexp.MustCompile(`(?i)-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(AKIA|ASIA)[0-9A-Z]{16}\b|\bsk-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}|\bglpat-[A-Za-z0-9_-]{18,}|\bAIza[0-9A-Za-z_-]{30,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}|\b(password|passwd|pwd|secret|token|api[_-]?key|otp|pin)\b\s*[:=]\s*\S{4,}|\bbearer\s+[A-Za-z0-9._~+/-]{16,}|\b[a-z][a-z0-9+.-]*://[^/\s:@]+:[^/\s@]+@`)
	otpRe     = regexp.MustCompile(`^\s*(\d{4,8}|\d{3}[- ]\d{3})\s*$`)
	payCardRe = regexp.MustCompile(`\b(?:\d[ -]?){12,18}\d\b`)
)

// Sensitive says that a text looks like a secret, and so never leaves the computer. It would rather
// hide something harmless than show a password.
func Sensitive(s string) bool {
	if secretRe.MatchString(s) || otpRe.MatchString(s) {
		return true
	}
	for _, m := range payCardRe.FindAllString(s, 8) {
		if luhn(m) {
			return true
		}
	}
	return looksRandom(strings.TrimSpace(s))
}

func luhn(s string) bool {
	sum, n := 0, 0
	for i := len(s) - 1; i >= 0; i-- {
		d := int(s[i] - '0')
		if d < 0 || d > 9 {
			continue
		}
		if n%2 == 1 {
			if d *= 2; d > 9 {
				d -= 9
			}
		}
		sum += d
		n++
	}
	return n >= 13 && sum%10 == 0
}

// looksRandom spots a lone string that reads like a generated password or key.
func looksRandom(s string) bool {
	if len(s) < 8 || len(s) > 200 || strings.ContainsFunc(s, unicode.IsSpace) {
		return false
	}
	// Addresses, paths and mail addresses are long and mixed, and worth finding again.
	if strings.Contains(s, "://") || strings.ContainsAny(s, `/\`) || strings.Count(s, ".") > 1 {
		return false
	}
	var lower, upper, digit, other int
	seen := map[rune]float64{}
	for _, r := range s {
		seen[r]++
		switch {
		case unicode.IsLower(r):
			lower = 1
		case unicode.IsUpper(r):
			upper = 1
		case unicode.IsDigit(r):
			digit = 1
		default:
			other = 1
		}
	}
	// A short one counts only with every kind of character, the way password rules ask.
	if len(s) < 20 {
		return lower+upper+digit+other == 4
	}
	entropy, n := 0.0, float64(utf8.RuneCountInString(s))
	for _, c := range seen {
		entropy -= c / n * math.Log2(c/n)
	}
	return lower+upper+digit+other >= 3 && entropy > 3.5
}

func isFile(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular()
}
