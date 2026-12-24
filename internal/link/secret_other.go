//go:build !darwin && !windows

package link

type noStore struct{}

// Store has nothing to offer here: systemd reads link.env.
func Store(Places) Secrets { return noStore{} }

func (noStore) Get(string) (string, bool, error) { return "", false, nil }
func (noStore) Set(string, string) error         { return errNoStore }
