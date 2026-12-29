//go:build !darwin

package main

import "errors"

var errMac = errors.New("starting at login is only built for the Mac: run orbit-office yourself")

func install(string) error { return errMac }
func uninstall() error     { return errMac }

func quiet(read func() (string, error)) (string, error) { return read() }
