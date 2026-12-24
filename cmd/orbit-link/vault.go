package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/adityahimaone/orbit/internal/agent"
	"github.com/adityahimaone/orbit/internal/link"
	"github.com/adityahimaone/orbit/internal/vault"
)

// vaultToken may only send the numbers of vault.Report. It is not the token of the VPS.
const vaultToken = "ORBIT_VAULT_TOKEN"

// checkVault counts the weak points of the owner's Bitwarden vault and sends the numbers. It
// runs only when the owner types it: nothing that arrives from Orbit can start it.
func checkVault(p link.Places, args []string) (err error) {
	var list, leaks, keep bool
	for _, a := range args {
		switch a {
		case "--list":
			list = true
		case "--leaks":
			leaks = true
		case "--no-send":
			keep = true
		default:
			return fmt.Errorf("unknown option %s", a)
		}
	}
	bin, err := exec.LookPath("bw")
	if err != nil {
		return errors.New("install Bitwarden's own command line program first: https://bitwarden.com/help/cli/")
	}
	var cfg agent.Config
	if !keep {
		store := link.Store(p)
		for name, to := range map[string]*string{link.OrbitURL: &cfg.URL, link.AccessID: &cfg.AccessClientID, link.AccessSecret: &cfg.AccessSecret, vaultToken: &cfg.Token} {
			if *to = os.Getenv(name); *to != "" {
				continue
			}
			v, ok, err := store.Get(name)
			if err != nil {
				return err
			}
			if !ok && name == vaultToken {
				return fmt.Errorf("save the token for this first: orbit-link set %s", vaultToken)
			}
			*to = v
		}
		if err := cfg.Validate(); err != nil {
			return fmt.Errorf("%w (orbit-link setup asks for the address and the Access token)", err)
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	session := ""
	bw := func(ctx context.Context, args ...string) ([]byte, error) {
		cmd := exec.CommandContext(ctx, bin, append(args, "--nointeraction")...)
		var problem bytes.Buffer
		cmd.Env, cmd.Stderr = append(os.Environ(), "BW_SESSION="+session), &problem
		out, err := cmd.Output()
		if err != nil {
			return nil, fmt.Errorf("bw %s: %w %s", args[0], err, strings.TrimSpace(problem.String()))
		}
		return out, nil
	}
	out, err := bw(ctx, "status")
	if err != nil {
		return err
	}
	var status struct {
		Status string `json:"status"`
	}
	if json.Unmarshal(out, &status) != nil || status.Status == "" {
		return errors.New("bw status gave no usable answer")
	}
	if status.Status == "unauthenticated" {
		return errors.New("sign in to Bitwarden first: bw login")
	}

	// Whatever happens from here on, the vault is locked again at the end.
	defer func() {
		done, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if _, e := bw(done, "lock"); e != nil {
			err = errors.Join(err, fmt.Errorf("the vault may still be unlocked, run: bw lock (%w)", e))
		}
	}()
	// bw asks for the master password itself. This program never sees it.
	unlock := exec.CommandContext(ctx, bin, "unlock", "--raw")
	unlock.Stdin, unlock.Stderr = os.Stdin, os.Stderr
	if out, err = unlock.Output(); err != nil {
		return errors.New("Bitwarden was not unlocked")
	}
	session = strings.TrimSpace(string(out))
	fmt.Println("\nReading the vault. Nothing is written to disk.")
	if _, err := bw(ctx, "sync"); err != nil {
		return err
	}
	r, found, err := vault.Check(ctx, bw, leaks, time.Now())
	if err != nil {
		return err
	}
	if list {
		for _, f := range found {
			fmt.Printf("%s: %s\n", f.Name, strings.Join(f.Problems, ", "))
		}
	}
	b, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return err
	}
	if keep {
		fmt.Printf("Not sent:\n%s\n", b)
		return nil
	}
	if _, err := agent.Push(ctx, cfg, "vault", map[string]any{"vault": r}); err != nil {
		return err
	}
	fmt.Printf("Sent to Orbit, and nothing else:\n%s\n", b)
	return nil
}
