package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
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
	cfg.URL = link.Address(cfg.URL)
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
	if len(args) > 0 && args[0] == "update" {
		return updateSkills(p, args[1:])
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
		var all []link.SkillFile
		for after := ""; ; {
			var got struct {
				Files []link.SkillFile `json:"files"`
				Next  string           `json:"next"`
			}
			if err := agent.Get(ctx, cfg, "skills/"+name+"?after="+url.QueryEscape(after), &got); err != nil {
				return nil, err
			}
			all = append(all, got.Files...)
			if got.Next <= after {
				return all, nil
			}
			after = got.Next
		}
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
	write, npx, force, from := false, false, false, ""
	names := map[string]bool{}
	for i := 0; i < len(args); i++ {
		switch a := args[i]; {
		case a == "--write":
			write = true
		case a == "--force":
			force = true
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
		parcel, err := s.Pack(force)
		if err != nil {
			fmt.Printf("  skip %s: %v\n", s.Name, err)
			continue
		}
		fmt.Println("  " + describe(parcel))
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
	return send(cfg, parcels)
}

func describe(p link.Parcel) string {
	line := p.Name + ": SKILL.md"
	if n := len(p.Files); n > 0 {
		line += fmt.Sprintf(" and %d more files", n)
	}
	if n := len(p.LeftOut); n > 6 {
		line += fmt.Sprintf(", without %s and %d more", strings.Join(p.LeftOut[:5], ", "), n-5)
	} else if n > 0 {
		line += ", without " + strings.Join(p.LeftOut, ", ")
	}
	return line
}

func send(cfg agent.Config, parcels []link.Parcel) error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	post := func(kind string, v, into any) error { return agent.Post(ctx, cfg, kind, v, into) }
	waiting, failed := 0, 0
	for _, parcel := range parcels {
		state, err := parcel.Send(post)
		if err != nil {
			fmt.Printf("  %s was not sent: %v\n", parcel.Name, err)
			if failed++; ctx.Err() != nil || errors.Is(err, agent.ErrDenied) {
				return err
			}
			continue
		}
		if state == "waiting" {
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

// updateSkills sends new versions of the skills that Orbit already has. Without --write it only
// compares. A version that the owner refused is not offered again.
func updateSkills(p link.Places, args []string) error {
	write, npx := false, true
	var names []string
	for _, a := range args {
		switch {
		case a == "--write":
			write = true
		case a == "--no-npx":
			npx = false
		case strings.HasPrefix(a, "-"):
			return fmt.Errorf("unknown option %s", a)
		default:
			names = append(names, a)
		}
	}
	cfg, err := connection(p)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	var library struct {
		Skills []struct{ Name, Mark, Refused, Waiting string } `json:"skills"`
	}
	if err := agent.Get(ctx, cfg, "skill-marks", &library); err != nil {
		return fmt.Errorf("%w (the token needs the scope skills-send)", err)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	if write && npx {
		if err := npxUpdate(names); err != nil {
			fmt.Printf("npx skills update did not finish: %v. Going on with what is on this computer.\n\n", err)
		}
	}
	all, err := link.LocalSkills(home)
	if err != nil {
		return err
	}
	here := map[string]link.LocalSkill{}
	for _, s := range all {
		here[s.Name] = s
	}
	known := map[string]bool{}
	var parcels []link.Parcel
	same := 0
	for _, o := range library.Skills {
		known[o.Name] = true
		s, ok := here[o.Name]
		if !ok || (len(names) > 0 && !slices.Contains(names, o.Name)) {
			continue
		}
		// The owner took this skill before, so its size is no question any more.
		parcel, err := s.Pack(true)
		if err != nil {
			fmt.Printf("  skip %s: %v\n", s.Name, err)
			continue
		}
		switch parcel.Mark() {
		case o.Mark:
			same++
		case o.Refused:
			fmt.Printf("  skip %s: you refused this version, or went back from it\n", s.Name)
		case o.Waiting:
			fmt.Printf("  %s waits for your review already\n", s.Name)
		default:
			fmt.Println("  " + describe(parcel))
			parcels = append(parcels, parcel)
		}
	}
	for _, n := range names {
		if !known[n] {
			return fmt.Errorf("%q is not in the library of Orbit yet: orbit-link skills send %s", n, n)
		}
	}
	fmt.Printf("\nUnchanged: %d. To send: %d\n", same, len(parcels))
	if !write {
		more := ""
		if npx {
			more = " It first runs npx skills update -g, which can change skills on this computer; --no-npx leaves that out."
		}
		fmt.Println("Nothing is sent yet. To do this: add --write." + more)
		return nil
	}
	if len(parcels) == 0 {
		return nil
	}
	return send(cfg, parcels)
}

// npxUpdate runs in the owner's terminal and without --yes, so that the warnings of its security
// check get an answer from a person. It is a program of others and does not see the keys of Orbit.
func npxUpdate(names []string) error {
	npx, err := exec.LookPath("npx")
	if err != nil {
		return err
	}
	cmd := exec.Command(npx, append([]string{"skills", "update", "-g"}, names...)...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool {
		return strings.HasPrefix(v, "ORBIT_") || strings.HasPrefix(v, "CF_ACCESS_")
	})
	return cmd.Run()
}
