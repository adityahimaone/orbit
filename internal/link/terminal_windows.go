package link

import "context"

// Shells is not available on Windows: run the orbit-link that holds the terminals on a server.
type Shells struct{}

func NewShells([]Terminal, []string) *Shells                                       { return nil }
func (*Shells) Offer() []map[string]any                                            { return nil }
func (*Shells) Open(context.Context, string, string, int, int, func(string, bool)) {}
func (*Shells) Input(string, string)                                               {}
func (*Shells) Resize(string, int, int)                                            {}
func (*Shells) Close(string)                                                       {}
