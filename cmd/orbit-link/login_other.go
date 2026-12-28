//go:build !darwin && !windows

package main

import (
	"path/filepath"

	"github.com/adityahimaone/orbit/internal/link"
)

func install(string, link.Places) error    { return errServer }
func uninstall(link.Places) error          { return errServer }
func background(string, link.Places) error { return errServer }

func installed() string         { return "" }
func home(p link.Places) string { return filepath.Join(filepath.Dir(p.Key), "orbit-link") }

func quiet(read func() (string, error)) (string, error) { return read() }
