package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/adityahimaone/orbit/internal/agent"
	"github.com/adityahimaone/orbit/internal/link"
)

// computerToken is for the two commands that the owner types: it may send the numbers of
// vault.Report and read the skill library, as its scopes say. The VPS has another one.
const computerToken = "ORBIT_COMPUTER_TOKEN"

// connection reads where Orbit is and how to sign in, from variables or from the store.
func connection(p link.Places) (agent.Config, error) {
	var cfg agent.Config
	store := link.Store(p)
	for name, to := range map[string]*string{link.OrbitURL: &cfg.URL, link.AccessID: &cfg.AccessClientID, link.AccessSecret: &cfg.AccessSecret, computerToken: &cfg.Token} {
		if *to = os.Getenv(name); *to != "" {
			continue
		}
		v, ok, err := store.Get(name)
		if err != nil {
			return cfg, err
		}
		if !ok && name == computerToken {
			return cfg, fmt.Errorf("save the token for this first: orbit-link set %s", computerToken)
		}
		*to = v
	}
	if err := cfg.Validate(); err != nil {
		return cfg, fmt.Errorf("%w (orbit-link setup asks for the address and the Access token)", err)
	}
	return cfg, nil
}

// syncSkills copies the skills of Orbit to the agents of this computer. Like the check of the
// vault it runs only when the owner types it, and it shows the changes first.
func syncSkills(p link.Places, args []string) error {
	write := false
	var folders []string
	for _, a := range args {
		if a == "--write" {
			write = true
		} else if strings.HasPrefix(a, "-") {
			return fmt.Errorf("unknown option %s", a)
		} else {
			f, err := filepath.Abs(a)
			if err != nil {
				return err
			}
			folders = append(folders, f)
		}
	}
	if len(folders) == 0 {
		home, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		if folders = link.SkillFolders(home); len(folders) == 0 {
			return errors.New("no Claude Code, Antigravity or Codex found here, name a folder: orbit-link skills FOLDER")
		}
	}
	cfg, err := connection(p)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// A pointer, because an answer without the list must not look like an empty library.
	var library struct {
		Skills *[]link.Skill `json:"skills"`
	}
	if err := agent.Get(ctx, cfg, "skills", &library); err != nil {
		return err
	}
	if library.Skills == nil {
		return errors.New("Orbit did not send its skills")
	}
	open := false
	for _, f := range folders {
		changes, err := link.SyncSkills(f, *library.Skills, write)
		fmt.Println(f)
		for _, c := range changes {
			open = open || c.Action != link.Skip
			line := "  " + c.Action + " " + c.Name
			if c.Reason != "" {
				line += ": " + c.Reason
			}
			fmt.Println(line)
		}
		if err != nil {
			return err
		}
		if len(changes) == 0 {
			fmt.Println("  up to date")
		}
	}
	if open && !write {
		fmt.Println("\nNothing is changed yet. To do this: add --write")
	}
	return nil
}
