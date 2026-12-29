package link

// DeepSeek Harness has no command that lists its models. They are read from the patch of the
// profile that cards run with. Only the names of providers and models are taken from the file.

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
)

func dshModels() []Model {
	home := os.Getenv("DSH_HOME")
	if home == "" {
		user, err := os.UserHomeDir()
		if err != nil {
			return nil
		}
		home = filepath.Join(user, ".dsh")
	}
	b, err := os.ReadFile(filepath.Join(home, "profiles", "headless", "cordis.patch.yml"))
	if err != nil {
		return nil
	}
	return parseDshModels(string(b))
}

// parseDshModels walks `providers:`, then a provider, then its `models:` and their `- id:`,
// by indentation. A gateway can have more than a thousand: the names without a prefix, which
// are the owner's own routes, come first.
func parseDshModels(text string) []Model {
	var own, rest []string
	providers, provider, models := -1, "", -1
	at := -1 // the indentation of a provider's name
	for _, line := range strings.Split(text, "\n") {
		word := strings.TrimSpace(line)
		if word == "" || strings.HasPrefix(word, "#") {
			continue
		}
		depth := len(line) - len(strings.TrimLeft(line, " "))
		if models >= 0 && (depth < models || depth == models && !strings.HasPrefix(word, "-")) {
			models = -1
		}
		switch {
		case word == "providers:":
			providers, at, provider, models = depth, -1, "", -1
		case providers >= 0 && depth <= providers:
			providers, provider, models = -1, "", -1
		case providers < 0:
		case at < 0 || depth == at:
			at, provider = depth, strings.Trim(strings.TrimSuffix(word, ":"), `"'`)
		case word == "models:":
			models = depth
		case models >= 0 && strings.HasPrefix(word, "- id:"):
			model := strings.Trim(strings.TrimSpace(strings.TrimPrefix(word, "- id:")), `"'`)
			id := provider + "/" + model
			if !modelRe.MatchString(id) || slices.Contains(own, id) || slices.Contains(rest, id) {
				continue
			}
			if strings.Contains(model, "/") {
				rest = append(rest, id)
			} else {
				own = append(own, id)
			}
		}
	}
	var out []Model
	for _, id := range append(own, rest...) {
		if len(out) == maxModels {
			break
		}
		out = append(out, Model{ID: id})
	}
	return out
}
