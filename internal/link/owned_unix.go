//go:build !windows

package link

import (
	"os"
	"os/user"
	"strconv"
	"syscall"
)

// foreign names the owner of a file when this is root and the file is not.
func foreign(file string) string {
	st, err := os.Lstat(file)
	if err != nil || os.Geteuid() != 0 {
		return ""
	}
	s, ok := st.Sys().(*syscall.Stat_t)
	if !ok || s.Uid == 0 {
		return ""
	}
	id := strconv.Itoa(int(s.Uid))
	if u, err := user.LookupId(id); err == nil {
		return u.Username
	}
	return "#" + id
}

// sameOwner gives a file to the owner of another one. It only does something for root, who
// would otherwise leave files that the service can not read.
func sameOwner(file, like string) error {
	if os.Geteuid() != 0 {
		return nil
	}
	st, err := os.Stat(like)
	if err != nil {
		return err
	}
	if s, ok := st.Sys().(*syscall.Stat_t); ok {
		return os.Lchown(file, int(s.Uid), int(s.Gid))
	}
	return nil
}
