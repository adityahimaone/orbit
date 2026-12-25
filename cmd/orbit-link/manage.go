package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
)

// manage decides, on this computer, whether Orbit may change link.json.
func manage(p link.Places, args []string) error {
	direct, code := false, ""
	for _, a := range args {
		switch {
		case a == "--direct":
			direct = true
		case strings.HasPrefix(a, "-") || code != "":
			return fmt.Errorf("unknown option %s", a)
		default:
			code = a
		}
	}
	if code == "off" {
		if err := os.Remove(p.Owner); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		fmt.Println("Orbit can not change link.json any more.")
		return nil
	}
	if code != "" {
		o, err := link.ParseCode(code)
		if err != nil {
			return err
		}
		o.Direct = direct
		file, err := link.Allow(p, o)
		if err != nil {
			return err
		}
		fmt.Printf("Orbit may change %s.\n\n", file)
		if file != p.Config {
			fmt.Printf("%s is not read any more.\n\n", p.Config)
		}
	} else if direct {
		return errors.New("add the code from Orbit > Harness")
	}
	o, err := link.ReadOwner(p.Owner)
	if errors.Is(err, fs.ErrNotExist) {
		fmt.Println("Orbit can not change link.json. To let it, copy the command from Orbit > Harness.")
		return nil
	}
	if err != nil {
		return err
	}
	fmt.Printf("Address:  %s\n", o.Origin)
	for _, k := range o.Keys {
		fmt.Printf("Passkey:  %s (%.12s)\n", printable(k.Label), printable(k.ID))
	}
	if o.Direct {
		fmt.Println("Changes:  applied right after your passkey")
	} else {
		fmt.Println("Changes:  what lets Orbit do more waits for: orbit-link approve")
	}
	fmt.Println("To stop:  orbit-link manage off")
	return nil
}

// printable keeps text from a file or from Orbit from controlling the terminal.
func printable(s string) string {
	return strings.Map(func(r rune) rune {
		if r < ' ' || r == 0x7f || (r >= 0x80 && r < 0xa0) {
			return '?'
		}
		return r
	}, s)
}

func approve(p link.Places) error {
	changes, apply, err := link.Waiting(p.Config)
	if errors.Is(err, fs.ErrNotExist) {
		fmt.Println("Nothing waits here.")
		return nil
	}
	if err != nil {
		return err
	}
	fmt.Println("Asked from Orbit and signed with your passkey:")
	for _, c := range changes {
		line := fmt.Sprintf("  %-8s %s %s", c.Kind, c.Part, printable(c.Name))
		if len(c.Fields) > 0 {
			line += ": " + strings.Join(c.Fields, ", ")
		}
		if c.Opens {
			line += "  (lets Orbit do more)"
		}
		fmt.Println(line)
		if c.After != nil {
			// The names alone would not show where a host or a command really goes.
			if b, err := json.Marshal(c.After); err == nil {
				fmt.Println("           " + printable(string(b)))
			}
		}
	}
	fmt.Printf("The whole new file is in %s.waiting\n\nApply it? yes, no to throw it away, or Enter to decide later: ", p.Config)
	answer, _ := input.ReadString('\n')
	switch strings.ToLower(strings.TrimSpace(answer)) {
	case "yes", "y":
		if err := apply(); err != nil {
			return err
		}
		fmt.Println("Applied. orbit-link uses it within a few seconds.")
	case "no", "n":
		if err := link.Discard(p.Config); err != nil {
			return err
		}
		fmt.Println("Thrown away.")
	default:
		fmt.Println("It still waits.")
	}
	return nil
}

func undo(p link.Places) error {
	name, err := link.Undo(p.Config)
	if err != nil {
		return err
	}
	if at, err := time.Parse("20060102T150405.000Z", name); err == nil {
		name = at.Local().Format("2 Jan 2006 15:04")
	}
	fmt.Printf("Put back the link.json that was replaced on %s. Running it again undoes this.\n", name)
	return nil
}
