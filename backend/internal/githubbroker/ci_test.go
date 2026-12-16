package githubbroker

import (
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestCIObservesOnlyCreatedPullsAndPushesInActiveTurn(t *testing.T) {
	s, c, b := fixture(t)
	ctx := t.Context()
	const graphql = `{"data":{"createPullRequest":{"pullRequest":{"url":"https://github.com/Octo/Demo/pull/1"}}}}`
	const rest = `{"html_url":"https://github.com/octo/demo/pull/2"}`
	head := strings.Repeat("b", 40)
	command := strings.Repeat("a", 40) + " " + head + " refs/heads/topic\x00report-status\n"
	pack := fmt.Sprintf("%04x%s0000PACK", len(command)+4, command)
	b.transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/graphql":
			return response(r, 200, graphql), nil
		case "/repos/octo/demo/pulls":
			return response(r, 201, rest), nil
		case "/octo/demo.git/git-receive-pack":
			data, err := io.ReadAll(r.Body)
			if err != nil || string(data) != pack {
				t.Fatalf("push changed: %q %v", data, err)
			}
			return response(r, 200, "ok"), nil
		}
		return response(r, 200, rest), nil
	})
	request(b, "POST", "/api/graphql", "{}", fixtureCapability)
	if rows, err := s.CIWatches(ctx, c.ID); err != nil || len(rows) != 0 {
		t.Fatalf("idle: %+v %v", rows, err)
	}
	turn, err := s.AcceptMessage(ctx, c.ID, "start", "open a PR")
	if err != nil {
		t.Fatal(err)
	}
	request(b, "GET", "/api/v3/repos/octo/demo/pulls/2", "", fixtureCapability)
	if rows, err := s.CIWatches(ctx, c.ID); err != nil || len(rows) != 0 {
		t.Fatalf("read: %+v %v", rows, err)
	}
	for path, want := range map[string]string{"/api/graphql": graphql, "/api/v3/repos/octo/demo/pulls": rest, "/octo/demo.git/git-receive-pack": "ok"} {
		body := "{}"
		if want == "ok" {
			body = pack
		}
		if got := request(b, "POST", path, body, fixtureCapability); got.Body.String() != want {
			t.Fatalf("%s: %s", path, got.Body)
		}
	}
	rows, err := s.CIWatches(ctx, c.ID)
	if err != nil || len(rows) != 2 || !rows["https://github.com/octo/demo/pull/1"].Active() || !rows["https://github.com/octo/demo/pull/2"].Active() {
		t.Fatalf("%+v %v", rows, err)
	}
	if got, err := s.CIPush(ctx, c.ID, "octo/demo", "topic", turn.Message.ID); err != nil || got != head {
		t.Fatalf("head: %s %v", got, err)
	}
}

func TestJobLogRedirectIsPrivateAndUnauthenticated(t *testing.T) {
	_, _, b := fixture(t)
	location := "https://logs.blob.core.windows.net/job?sig=private"
	calls := 0
	b.transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Hostname() == "api.github.com" {
			res := response(r, 302, "")
			res.Header.Set("Location", location)
			return res, nil
		}
		calls++
		if r.Header.Get("Authorization") != "" || r.URL.String() != location {
			t.Fatal("unexpected signed request")
		}
		res := response(r, 200, "failure "+fixtureToken)
		res.Header.Set("X-Test", location)
		return res, nil
	})
	path := "/api/v3/repos/octo/demo/actions/jobs/123/logs"
	got := request(b, "GET", path, "", fixtureCapability)
	if got.Code != 200 || got.Body.String() != "failure [redacted]" || strings.Contains(fmt.Sprint(got.Header()), "private") {
		t.Fatalf("%d %s %v", got.Code, got.Body, got.Header())
	}
	location = "https://example.com/job"
	if request(b, "GET", path, "", fixtureCapability).Code != 502 || calls != 1 {
		t.Fatal("followed untrusted redirect")
	}
}
