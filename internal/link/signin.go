package link

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

// SignIn gets a token for a server that signs its clients in through the browser, as T3 Code
// does. The browser runs on this computer and the token stays here: Orbit never sees it.
// open shows the page where the owner approves.
func SignIn(ctx context.Context, s Server, open func(page string)) (token string, until time.Time, err error) {
	if s.URL == "" || s.Bearer == "" {
		return "", until, errors.New("only for a server with url and bearer in link.json")
	}
	at, err := url.Parse(s.URL)
	if err != nil {
		return "", until, err
	}
	origin := at.Scheme + "://" + at.Host
	client := &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

	var about struct {
		Resource string   `json:"resource"`
		Servers  []string `json:"authorization_servers"`
		Scopes   []string `json:"scopes_supported"`
	}
	if err := fetchJSON(ctx, client, http.MethodGet, origin+"/.well-known/oauth-protected-resource"+strings.TrimSuffix(at.Path, "/"), nil, "", &about); err != nil {
		return "", until, fmt.Errorf("this server does not say how to sign in: %w", err)
	}
	var meta struct {
		Issuer    string   `json:"issuer"`
		Authorize string   `json:"authorization_endpoint"`
		Token     string   `json:"token_endpoint"`
		Register  string   `json:"registration_endpoint"`
		PKCE      []string `json:"code_challenge_methods_supported"`
		SaysIss   bool     `json:"authorization_response_iss_parameter_supported"`
	}
	if err := fetchJSON(ctx, client, http.MethodGet, origin+"/.well-known/oauth-authorization-server", nil, "", &meta); err != nil {
		return "", until, fmt.Errorf("this server does not say how to sign in: %w", err)
	}
	// Everything must stay with the server from link.json. Another address would get the code.
	for _, v := range append([]string{about.Resource, meta.Issuer, meta.Authorize, meta.Token, meta.Register}, about.Servers...) {
		if u, err := url.Parse(v); err != nil || u.Scheme+"://"+u.Host != origin {
			return "", until, fmt.Errorf("the server names another address for its sign-in: %q", v)
		}
	}
	if !slices.Contains(meta.PKCE, "S256") {
		return "", until, errors.New("the server does not protect sign-ins well enough (no PKCE)")
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", until, err
	}
	redirect := fmt.Sprintf("http://%s/callback", listener.Addr())
	state, verifier := random(), random()
	type outcome struct {
		code string
		err  error
	}
	done := make(chan outcome, 1)
	web := &http.Server{ReadHeaderTimeout: 5 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if r.URL.Path != "/callback" || q.Get("state") != state {
			http.NotFound(w, r) // not the answer to this sign-in, so it keeps waiting
			return
		}
		o := outcome{code: q.Get("code")}
		iss, named := q["iss"]
		switch {
		case (named || meta.SaysIss) && (len(iss) != 1 || iss[0] != meta.Issuer):
			o = outcome{err: errors.New("the answer came from another service")}
		case o.code == "":
			o.err = errors.New("the sign-in was not approved")
		}
		text := "Orbit Link is signed in. You can close this page."
		if o.err != nil {
			text = "Not signed in: " + o.err.Error() + "."
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = io.WriteString(w, text)
		select {
		case done <- o:
		default:
		}
	})}
	go func() { _ = web.Serve(listener) }()
	defer func() {
		// Lets the browser receive the last page.
		end, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = web.Shutdown(end)
	}()

	scope := strings.Join(about.Scopes, " ")
	var me struct {
		ID string `json:"client_id"`
	}
	registration := raw(map[string]any{
		"client_name": "Orbit Link", "redirect_uris": []string{redirect}, "grant_types": []string{"authorization_code"},
		"response_types": []string{"code"}, "token_endpoint_auth_method": "none", "scope": scope,
	})
	if err := fetchJSON(ctx, client, http.MethodPost, meta.Register, strings.NewReader(string(registration)), "application/json", &me); err != nil || me.ID == "" {
		return "", until, errors.Join(errors.New("the server did not accept Orbit Link as an app"), err)
	}
	challenge := sha256.Sum256([]byte(verifier))
	page, _ := url.Parse(meta.Authorize)
	q := page.Query()
	for k, v := range map[string]string{
		"response_type": "code", "client_id": me.ID, "redirect_uri": redirect, "state": state, "scope": scope, "resource": about.Resource,
		"code_challenge": base64.RawURLEncoding.EncodeToString(challenge[:]), "code_challenge_method": "S256",
	} {
		q.Set(k, v)
	}
	page.RawQuery = q.Encode()
	open(page.String())

	var o outcome
	select {
	case <-ctx.Done():
		return "", until, errors.New("nobody approved the sign-in in time")
	case o = <-done:
	}
	if o.err != nil {
		return "", until, o.err
	}
	var got struct {
		Token string `json:"access_token"`
		Type  string `json:"token_type"`
		Lasts int64  `json:"expires_in"`
	}
	form := url.Values{"grant_type": {"authorization_code"}, "code": {o.code}, "redirect_uri": {redirect}, "client_id": {me.ID}, "code_verifier": {verifier}, "resource": {about.Resource}}
	if err := fetchJSON(ctx, client, http.MethodPost, meta.Token, strings.NewReader(form.Encode()), "application/x-www-form-urlencoded", &got); err != nil {
		return "", until, fmt.Errorf("the server did not hand over a token: %w", err)
	}
	if got.Token == "" || !strings.EqualFold(got.Type, "bearer") {
		return "", until, errors.New("the server did not hand over a token")
	}
	if got.Lasts > 0 {
		until = time.Now().Add(time.Duration(got.Lasts) * time.Second)
	}
	return got.Token, until, nil
}

func random() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b) // never fails, see crypto/rand
	return base64.RawURLEncoding.EncodeToString(b)
}

// fetchJSON never shows what the server answered: it could hold a code or a token.
func fetchJSON(ctx context.Context, c *http.Client, method, address string, body io.Reader, kind string, into any) error {
	req, err := http.NewRequestWithContext(ctx, method, address, body)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	if kind != "" {
		req.Header.Set("Content-Type", kind)
	}
	res, err := c.Do(req)
	if err != nil {
		return errors.New("no answer, is the program running?")
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return fmt.Errorf("status %d", res.StatusCode)
	}
	if json.NewDecoder(io.LimitReader(res.Body, 256*1024)).Decode(into) != nil {
		return errors.New("no usable answer")
	}
	return nil
}
