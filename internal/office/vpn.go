package office

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strings"
	"time"
)

var errNoVPN = errors.New("not connected through the office VPN")

// Tailscale is a tunnel too, but not the one to the office.
var tailscale = []netip.Prefix{netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("fd7a:115c:a1e0::/48")}

// Route says which connections may carry a password of the office.
type Route struct {
	allowed func(netip.Addr) bool
}

// Up says whether this computer has any address that may be used, so whether the VPN is connected.
func (r Route) Up() bool {
	addrs, _ := net.InterfaceAddrs()
	return slices.ContainsFunc(addrs, func(a net.Addr) bool {
		p, err := netip.ParsePrefix(a.String())
		// macOS always has tunnels of its own, with nothing but a link-local address.
		return err == nil && !p.Addr().IsLinkLocalUnicast() && r.allowed(p.Addr().Unmap())
	})
}

// Step says how a server can be reached, as Orbit shows it. See web/src/office.ts.
func (r Route) Step(ctx context.Context, address string) string {
	switch {
	case r.Reachable(ctx, address) == nil:
		return "ready"
	case !r.Up():
		return "no_vpn"
	}
	return "unreachable"
}

// ParseRoute reads ORBIT_OFFICE_VPN. Empty: any VPN except Tailscale. A network such as
// 10.8.0.0/24: only when this computer has an address in it. "0": no check, for a computer
// that is in the office itself.
func ParseRoute(v string) (Route, error) {
	switch v {
	case "":
		return Route{tunnel}, nil
	case "0":
		return Route{func(netip.Addr) bool { return true }}, nil
	}
	p, err := netip.ParsePrefix(v)
	if err != nil {
		return Route{}, errors.New("ORBIT_OFFICE_VPN: give a network such as 10.8.0.0/24, 0 for no check, or leave it out")
	}
	return Route{p.Contains}, nil
}

func isTailscale(a netip.Addr) bool {
	return slices.ContainsFunc(tailscale, func(p netip.Prefix) bool { return p.Contains(a) })
}

// tunnel says whether an address of this computer belongs to a VPN interface.
func tunnel(local netip.Addr) bool {
	if isTailscale(local) {
		return false
	}
	list, _ := net.Interfaces()
	for _, i := range list {
		if !slices.ContainsFunc([]string{"utun", "tun", "tap", "wg", "ppp", "ipsec"}, func(p string) bool { return strings.HasPrefix(i.Name, p) }) {
			continue
		}
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			if p, err := netip.ParsePrefix(a.String()); err == nil && p.Addr().Unmap() == local {
				return true
			}
		}
	}
	return false
}

// dial checks the connection itself, after it is made and before a byte is sent. So a name that
// another network answers for never gets the password, whatever address it gives.
func (r Route) dial(ctx context.Context, network, address string) (net.Conn, error) {
	d := net.Dialer{Timeout: 5 * time.Second}
	conn, err := d.DialContext(ctx, network, address)
	if err != nil {
		return nil, err
	}
	local, err := netip.ParseAddrPort(conn.LocalAddr().String())
	if err != nil || !r.allowed(local.Addr().Unmap().WithZone("")) {
		_ = conn.Close()
		return nil, errNoVPN
	}
	return conn, nil
}

// Client is for the work tools. It uses no proxy, because a proxy would see the password.
func (r Route) Client() *http.Client {
	return &http.Client{Timeout: 30 * time.Second, CheckRedirect: stay, Transport: &http.Transport{DialContext: r.dial, DisableKeepAlives: true, TLSHandshakeTimeout: 10 * time.Second}}
}

// Reachable says whether a server answers over the VPN. It signs in to nothing.
func (r Route) Reachable(ctx context.Context, address string) error {
	u, err := url.Parse(address)
	if err != nil || u.Hostname() == "" {
		return fmt.Errorf("%w: bad address", ErrUnreachable)
	}
	port := u.Port()
	if port == "" {
		port = map[string]string{"http": "80", "https": "443"}[u.Scheme]
	}
	conn, err := r.dial(ctx, "tcp", net.JoinHostPort(u.Hostname(), port))
	if err != nil {
		return fmt.Errorf("%w: %w", ErrUnreachable, err)
	}
	return conn.Close()
}
