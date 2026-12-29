//go:build !darwin

package main

func install(_, _ string) error { return errManual }
func uninstall() error          { return errManual }

func quiet(read func() (string, error)) (string, error) { return read() }

func browse(string) {}
