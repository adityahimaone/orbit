//go:build !darwin && !windows

package main

import "github.com/adityahimaone/orbit/internal/link"

func install(string, link.Places) error    { return errServer }
func uninstall(link.Places) error          { return errServer }
func background(string, link.Places) error { return errServer }

func quiet(read func() (string, error)) (string, error) { return read() }
