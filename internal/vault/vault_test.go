package vault

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

const items = `[
 {"id":"a","type":1,"name":"Bank\u001b[2J","organizationId":null,"creationDate":"2020-01-01T00:00:00.000Z","login":{"password":"hunter2-secret","totp":null,"username":"me@example.com","passwordRevisionDate":null,"uris":[{"uri":"http://bank.example.com"}]}},
 {"id":"b","type":1,"name":"Mail","organizationId":null,"creationDate":"2020-01-01T00:00:00.000Z","login":{"password":"long-secret","totp":"otpauth-secret","passwordRevisionDate":"2026-12-01T00:00:00.000Z","uris":[{"uri":"http://192.168.1.1"}]}},
 {"id":"c","type":1,"name":"Office","organizationId":"o1","creationDate":"2020-01-01T00:00:00.000Z","login":{"password":"office-secret","totp":null}},
 {"id":"d","type":2,"name":"Note","organizationId":null,"creationDate":"2020-01-01T00:00:00.000Z"},
 {"id":"e","type":1,"name":"Empty","organizationId":null,"creationDate":"2020-01-01T00:00:00.000Z","login":{"password":null}}]`

const report = `[{"object":"password-health","id":"a","name":"Bank","passwordStrength":1,"reuseCount":2,"exposed":true,"exposedCount":4,"exposedError":null},
 {"id":"b","name":"Mail","passwordStrength":4,"reuseCount":null,"exposed":false,"exposedCount":null,"exposedError":null},
 {"id":"c","name":"Office","passwordStrength":0,"reuseCount":2,"exposed":false,"exposedCount":null,"exposedError":null}]`

var now = time.Date(2026, 12, 24, 0, 0, 0, 0, time.UTC)

func fake(items, report string, calls *[]string) Runner {
	return func(_ context.Context, args ...string) ([]byte, error) {
		*calls = append(*calls, strings.Join(args, " "))
		if args[0] == "list" {
			return []byte(items), nil
		}
		return []byte(report), nil
	}
}

func TestCheckSendsOnlyNumbers(t *testing.T) {
	var calls []string
	r, found, err := Check(context.Background(), fake(items, report, &calls), false, now)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(r)
	if want := `{"collected_at":"2026-12-24T00:00:00Z","total":2,"reused":1,"weak":1,"old":1,"no_totp":1,"plain_http":1,"leaked":null}`; string(b) != want {
		t.Errorf("got  %s\nwant %s", b, want)
	}
	if calls[1] != "report password-health --no-check-exposed" {
		t.Errorf("leaks were checked without being asked: %q", calls)
	}
	if len(found) != 1 || found[0].Name != "Bank?[2J" || len(found[0].Problems) != 5 {
		t.Errorf("found %+v", found)
	}
}

func TestCheckLeaks(t *testing.T) {
	var calls []string
	r, _, err := Check(context.Background(), fake(items, report, &calls), true, now)
	if err != nil || r.Leaked == nil || *r.Leaked != 1 || calls[1] != "report password-health" {
		t.Errorf("%+v %v %q", r, err, calls)
	}
	failed := strings.Replace(report, `"exposed":false,"exposedCount":null,"exposedError":null`, `"exposed":false,"exposedCount":null,"exposedError":"offline"`, 1)
	if _, _, err := Check(context.Background(), fake(items, failed, &calls), true, now); err == nil {
		t.Error("an unfinished leak check was counted as clean")
	}
}

func TestCheckNeverQuotesTheVault(t *testing.T) {
	var calls []string
	for _, broken := range []string{`[{"id":"a","type":"hunter2-secret"}]`, `hunter2-secret`} {
		_, _, err := Check(context.Background(), fake(broken, report, &calls), false, now)
		if err == nil || strings.Contains(err.Error(), "hunter2") {
			t.Errorf("error %v", err)
		}
	}
	if _, _, err := Check(context.Background(), fake(items, `[]`, &calls), false, now); err == nil {
		t.Error("a login without a report was counted as healthy")
	}
}
