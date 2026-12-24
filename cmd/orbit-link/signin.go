package main

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"os/signal"
	"runtime"
	"slices"
	"syscall"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
)

// signIn opens the sign-in page of a server and keeps the token in this computer's store.
func signIn(p link.Places, args []string) error {
	if !link.Desktop {
		return errServer
	}
	if len(args) != 1 {
		return errors.New("name one server from link.json, for example: orbit-link sign-in t3code")
	}
	list, err := link.Load(p.Config)
	if err != nil {
		return err
	}
	i := slices.IndexFunc(list, func(s link.Server) bool { return s.Name == args[0] })
	if i < 0 {
		return fmt.Errorf("%s has no server %q", p.Config, args[0])
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	token, until, err := link.SignIn(ctx, list[i], func(page string) {
		fmt.Printf("Approve Orbit Link in your browser. If no page opened, go to:\n%s\n", page)
		browse(page)
	})
	if err != nil {
		return err
	}
	if err := link.Store(p).Set(list[i].Bearer, token); err != nil {
		return err
	}
	fmt.Printf("Signed in to %s. The token stays on this computer.\n", list[i].Name)
	if !until.IsZero() {
		fmt.Printf("It ends on %s. Sign in again before that.\n", until.Format("2 January 2006"))
	}
	fmt.Println("Now run: orbit-link install, so that the running program uses it")
	return nil
}

// browse may fail: the address is printed as well.
func browse(page string) {
	if runtime.GOOS == "windows" {
		_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", page).Start()
		return
	}
	_ = exec.Command("/usr/bin/open", page).Start()
}
