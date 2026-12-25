package main

import (
	"cmp"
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
	if len(args) > 0 && args[0] == "send" {
		return sendSkills(p, args[1:])
	}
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
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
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
	fetch := func(name string) ([]link.SkillFile, error) {
		var got struct {
			Files []link.SkillFile `json:"files"`
		}
		err := agent.Get(ctx, cfg, "skills/"+name, &got)
		return got.Files, err
	}
	open := false
	for _, f := range folders {
		changes, err := link.SyncSkills(f, *library.Skills, write, fetch)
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

// sendSkills offers skills of this computer to the library. They wait in Orbit until the owner
// has read them there. Without names it lists what is here and sends nothing.
func sendSkills(p link.Places, args []string) error {
	write, npx, from := false, false, ""
	names := map[string]bool{}
	for i := 0; i < len(args); i++ {
		switch a := args[i]; {
		case a == "--write":
			write = true
		case a == "--npx":
			npx = true
		case a == "--from" && i+1 < len(args):
			i++
			from = args[i]
		case strings.HasPrefix(a, "-"):
			return fmt.Errorf("unknown option %s", a)
		default:
			names[a] = true
		}
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	all, err := link.LocalSkills(home)
	if err != nil {
		return err
	}
	pick := npx || from != "" || len(names) > 0
	if !pick {
		for _, s := range all {
			fmt.Printf("  %s  %s\n", s.Name, cmp.Or(s.Source, "written here, or from an unknown place"))
		}
		fmt.Printf("\nFound %d. Choose with names, --from OWNER/REPO, or --npx for all that npx skills got from GitHub\n", len(all))
		return nil
	}
	var parcels []link.Parcel
	for _, s := range all {
		if !names[s.Name] && !(npx && s.Source != "") && !(from != "" && strings.EqualFold(s.Source, from)) {
			continue
		}
		delete(names, s.Name)
		parcel, err := s.Pack()
		if err != nil {
			fmt.Printf("  skip %s: %v\n", s.Name, err)
			continue
		}
		line := fmt.Sprintf("  %s: SKILL.md", s.Name)
		if n := len(parcel.Files); n > 0 {
			line += fmt.Sprintf(" and %d more files", n)
		}
		if len(parcel.LeftOut) > 0 {
			line += ", without " + strings.Join(parcel.LeftOut, ", ")
		}
		fmt.Println(line)
		parcels = append(parcels, parcel)
	}
	for n := range names {
		return fmt.Errorf("no skill named %q here that did not come from Orbit", n)
	}
	if len(parcels) == 0 {
		return errors.New("nothing to send")
	}
	if !write {
		fmt.Println("\nNothing is sent yet. To do this: add --write")
		return nil
	}
	cfg, err := connection(p)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	waiting, failed := 0, 0
	for _, parcel := range parcels {
		var got struct {
			State string `json:"state"`
		}
		if err := agent.Post(ctx, cfg, "skills", parcel, &got); err != nil {
			fmt.Printf("  %s was not sent: %v\n", parcel.Name, err)
			if failed++; ctx.Err() != nil || errors.Is(err, agent.ErrDenied) {
				return err
			}
			continue
		}
		if got.State == "waiting" {
			waiting++
		}
	}
	fmt.Printf("\nWaiting for your review: %d, at %s/tools/skills\n", waiting, strings.TrimSuffix(cfg.URL, "/"))
	if n := len(parcels) - waiting - failed; n > 0 {
		fmt.Printf("In Orbit already: %d\n", n)
	}
	if failed > 0 {
		return fmt.Errorf("not sent: %d", failed)
	}
	return nil
}
