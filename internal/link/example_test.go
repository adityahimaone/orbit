package link

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// The link.json that the Harness page and docs/DEPLOY.md show must be one that orbit-link accepts.
func TestShownExamplesParse(t *testing.T) {
	block := regexp.MustCompile("(?s)(?:EXAMPLE = `|```json\n)(\\{[^`]*?\"runs\"[^`]*?)(?:`|\n```)")
	for _, src := range []string{"../../web/src/pages/Harness.tsx", "../../docs/DEPLOY.md"} {
		raw, err := os.ReadFile(src)
		if err != nil {
			t.Fatal(err)
		}
		// Git on Windows checks files out with CRLF.
		m := block.FindSubmatch([]byte(strings.ReplaceAll(string(raw), "\r\n", "\n")))
		if m == nil {
			t.Fatalf("%s: no runs example", src)
		}
		// The folder has to exist, so the shown one is swapped for a real one.
		dir := t.TempDir()
		text := strings.ReplaceAll(string(m[1]), "/Users/you/code/orbit", filepath.ToSlash(dir))
		file := filepath.Join(dir, "link.json")
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		c, err := Read(file)
		if err != nil {
			t.Fatalf("%s: %v", src, err)
		}
		if c.Runs == nil || len(c.Runs.Workspaces) == 0 {
			t.Fatalf("%s: no workspaces read", src)
		}
	}
}
