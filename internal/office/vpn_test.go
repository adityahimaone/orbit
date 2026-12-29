package office

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"slices"
	"testing"
)

func TestThePasswordStaysHereWithoutTheVPN(t *testing.T) {
	asked := 0
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		asked++
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer s.Close()
	// The test server is on the loopback interface, which is no VPN.
	for v, want := range map[string]error{"": ErrUnreachable, "10.8.0.0/24": ErrUnreachable, "127.0.0.0/8": ErrAuth, "0": ErrAuth} {
		asked = 0
		route, err := ParseRoute(v)
		if err != nil {
			t.Fatal(err)
		}
		_, _, err = Taiga{URL: s.URL, Username: "u", Password: "p", Client: route.Client()}.Read(context.Background(), true)
		if !errors.Is(err, want) {
			t.Errorf("%q: %v", v, err)
		}
		if blocked := want == ErrUnreachable; blocked != (asked == 0) || blocked != (route.Reachable(context.Background(), s.URL) != nil) {
			t.Errorf("%q: the server was asked %d times", v, asked)
		}
	}
	if _, err := ParseRoute("office"); err == nil {
		t.Error("a word is no network")
	}
}

func TestTailscaleIsNotTheOfficeVPN(t *testing.T) {
	for v, want := range map[string]bool{"100.100.1.2": true, "fd7a:115c:a1e0::1": true, "10.8.0.2": false} {
		if isTailscale(netip.MustParseAddr(v)) != want {
			t.Error(v)
		}
	}
}

func TestBoardsTakesAddressesFromTheBrowser(t *testing.T) {
	server, projects, err := Boards("http://taiga.example.com:9000/project/one/kanban?assigned_users=1, http://taiga.example.com:9000/project/two")
	if err != nil || server != "http://taiga.example.com:9000" || !slices.Equal(projects, []string{"one", "two"}) {
		t.Fatal(server, projects, err)
	}
	for _, bad := range []string{"http://a.example/project/one,http://b.example/project/two", "http://a.example/discover", "http://a.example/project/"} {
		if _, _, err := Boards(bad); err == nil {
			t.Error(bad)
		}
	}
}
