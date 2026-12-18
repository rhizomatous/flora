package githubbroker

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/agentapi"
	"github.com/rhizomatous/flora/backend/internal/changes"
	"github.com/rhizomatous/flora/backend/internal/docker"
	"github.com/rhizomatous/flora/backend/internal/githubapp"
	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
	"github.com/rhizomatous/flora/backend/internal/testfixture/githubtest"
)

// This fixture never uses a live GitHub token or sends a model request.
func TestMultiRepositoryDocker(t *testing.T) {
	image := os.Getenv("FLORA_MULTI_TEST_IMAGE")
	if image == "" {
		t.Skip("set FLORA_MULTI_TEST_IMAGE to a pinned local agent image")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	s, old, b := fixture(t)
	identity := image
	if !strings.Contains(identity, "@sha256:") {
		identity = old.ImageDigest
	}
	sha, _ := fixtureUpstream(t, b, "other/demo", "octo/extra", "outside/sample")
	repos := []storage.Repository{
		{Name: "octo/demo", URL: "https://github.com/octo/demo.git", BaseBranch: "main", Role: "core"},
		{Name: "other/demo", URL: "https://github.com/other/demo.git", BaseBranch: "release", Role: "core"},
		{Name: "octo/extra", URL: "https://github.com/octo/extra.git", BaseBranch: "main", Role: "extra"},
	}
	p, err := s.CreateProject(ctx, "collection", storage.Configuration{Repositories: repos, SetupCommand: "test -d repos/octo/demo/.git && test -d repos/other/demo/.git && test ! -e repos/octo/extra && printf ready > setup-ran"})
	if err != nil {
		t.Fatal(err)
	}
	chat, err := s.CreateChat(ctx, p.ID, "multi", identity, old.HarnessVersion)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle("/", b)
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
	app := githubtest.Installation(t)
	var created atomic.Bool
	if err := s.SaveGitHubApp(ctx, app); err != nil {
		t.Fatal(err)
	}
	github := githubapp.New(s)
	github.Client.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method == "POST" && r.URL.Path == "/app/installations/40/access_tokens" {
			return response(r, 201, fmt.Sprintf(`{"token":%q,"expires_at":%q}`, fixtureToken, time.Now().Add(time.Hour).Format(time.RFC3339))), nil
		}
		if r.Method == "GET" && r.URL.Path == "/app/installations/40" {
			return response(r, 200, `{"id":40,"app_id":12,"account":{"login":"org","type":"Organization"}}`), nil
		}
		if r.Header.Get("Authorization") != "Bearer "+fixtureToken {
			return response(r, 401, ""), nil
		}
		const repo = `{"id":7,"full_name":"org/flora-uploads","private":true,"visibility":"private"}`
		if r.Method == "POST" && r.URL.Path == "/orgs/org/repos" && created.CompareAndSwap(false, true) {
			return response(r, 201, repo), nil
		}
		if r.Method == "GET" && r.URL.Path == "/repos/org/flora-uploads" {
			if !created.Load() {
				return response(r, 404, ""), nil
			}
			return response(r, 200, repo), nil
		}
		var file struct{ Content string }
		if r.Method != "PUT" || !strings.HasPrefix(r.URL.Path, "/repos/org/flora-uploads/contents/flora/") || json.NewDecoder(r.Body).Decode(&file) != nil || file.Content != png {
			return response(r, 400, ""), nil
		}
		path := strings.TrimPrefix(r.URL.Path, "/repos/org/flora-uploads/contents/")
		return response(r, 201, fmt.Sprintf(`{"content":{"path":%q},"commit":{"sha":%q}}`, path, sha)), nil
	})
	b.connection.Client.Transport = github.Client.Transport
	media := githubapp.NewMediaRepository(github)
	mux.Handle("flora.internal/", agentapi.New(s, media))
	ca, host := privateTLS(t, mux, image)
	engine, err := docker.New("")
	if err != nil {
		t.Fatal(err)
	}
	defer engine.Close()
	img, err := engine.ImageInspect(ctx, image)
	if err != nil {
		t.Fatal(err)
	}
	access, err := NewAccess(s, engine, CheckoutConfig{Host: "flora-github.internal", CACert: ca, Timeout: time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	network, err := engine.NetworkInspect(ctx, "bridge")
	if err != nil {
		t.Fatal(err)
	}
	m, err := provisioning.New(engine, s, provisioning.Config{NetworkID: network.ID, BrokerGateway: host, ImageRef: image, ImageDigest: chat.ImageDigest, ImageID: img.ID, HarnessVersion: old.HarnessVersion, ReadyTimeout: time.Minute}, access)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = engine.ContainerRemove(context.Background(), "flora-chat-"+chat.ID, true) })
	upstream := b.transport
	var outage atomic.Bool
	var extraOutage atomic.Bool
	outage.Store(true)
	b.transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if outage.Load() && strings.HasPrefix(r.URL.Path, "/other/demo.git/") {
			return response(r, 503, "fixture outage"), nil
		}
		if extraOutage.Load() && strings.HasPrefix(r.URL.Path, "/octo/extra.git/") {
			return response(r, 404, "fixture missing extra"), nil
		}
		return upstream.RoundTrip(r)
	})
	if _, err := m.Start(ctx, chat.ID); err == nil {
		t.Fatal("partial checkout released setup")
	}
	chat, _ = s.Chat(ctx, chat.ID)
	if len(chat.StartingCommits) != 1 || chat.StartingCommits["octo/demo"] != sha {
		t.Fatal("partial checkout lost first base")
	}
	if err := engine.ContainerStart(ctx, chat.ContainerID); err != nil {
		t.Fatal(err)
	}
	run := func(script string) string {
		t.Helper()
		var out, diagnostic bytes.Buffer
		code, err := engine.Exec(ctx, chat.ContainerID, "flora", []string{"sh", "-c", "set -eu\n. /home/flora/.flora-github.env\n" + script}, nil, &out, &diagnostic)
		if err != nil || code != 0 {
			t.Fatalf("fixture command: %d %v %s", code, err, &diagnostic)
		}
		return strings.TrimSpace(out.String())
	}
	run("test ! -e /workspace/setup-ran; cd /workspace/repos/octo/demo; printf 'preserved\\n' > hello.txt; git add hello.txt; git commit -qm preserved")
	outage.Store(false)
	if _, err := m.Start(ctx, chat.ID); err != nil {
		t.Fatal(err)
	}
	chat, _ = s.Chat(ctx, chat.ID)
	if len(chat.StartingCommits) != 2 {
		t.Fatal("wrong eager bases")
	}
	run("test -f /workspace/setup-ran; test ! -e /workspace/repos/octo/extra; grep preserved /workspace/repos/octo/demo/hello.txt")
	review := changes.New(s, engine)
	if err := review.Refresh(ctx, chat.ID); err != nil {
		t.Fatal(err)
	}
	r, err := review.Read(ctx, chat.ID, false)
	if err != nil || len(r.Snapshot.Bases) != 2 || len(r.Snapshot.Files) != 1 || r.Snapshot.Files[0].Repository != "octo/demo" {
		t.Fatalf("before extra: %+v %v", r, err)
	}
	// The CLI must work without gh configuration and only read authorized chats.
	run("flora --help | grep 'chat read'; test $(stat -c %a /home/flora/.flora-token) = 600")
	run("if flora chat read " + old.ID + "; then exit 1; fi")
	refs := []storage.ContextReference{{Kind: "chat", Label: old.Title, ChatID: old.ID}}
	if _, err := s.AcceptMessageWithContext(ctx, chat.ID, "read-source", "Review", nil, refs); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AcceptMessageWithContext(ctx, old.ID, "source", "Hello from a referenced chat", nil, nil); err != nil {
		t.Fatal(err)
	}
	run("GH_HOST=invalid.invalid flora chat read " + old.PublicID + " | grep 'Hello from a referenced chat'")
	run("echo " + png + " | base64 -d > /tmp/screenshot.png")
	const disabled = "if flora upload /tmp/screenshot.png; then exit 1; fi"
	run(disabled)
	settings := githubapp.New(s)
	settings.Client.Transport = github.Client.Transport
	if result, err := settings.SetMedia(ctx, 40, githubapp.MediaSettings{Enabled: true}); err != nil || !result.Enabled {
		t.Fatal(result, err)
	}
	target := run("flora upload /tmp/screenshot.png")
	if !strings.HasPrefix(target, "../../../org/flora-uploads/blob/"+sha+"/flora/") || !strings.HasSuffix(target, ".png?raw=true") {
		t.Fatal("unexpected PR image target", target)
	}
	if _, err := settings.SetMedia(ctx, 40, githubapp.MediaSettings{}); err != nil {
		t.Fatal(err)
	}
	run(disabled)
	// A failed clone must leave the workspace and saved bases alone.
	extraOutage.Store(true)
	run("if git clone https://github.com/octo/extra /workspace/repos/octo/extra; then exit 1; fi; test ! -e /workspace/repos/octo/extra")
	chat, _ = s.Chat(ctx, chat.ID)
	if len(chat.StartingCommits) != 2 {
		t.Fatal("failed extra fetch recorded a base")
	}
	extraOutage.Store(false)
	// Later project edits cannot change what this chat fetches on demand.
	if err := s.UpdateProject(ctx, p.ID, "updated", storage.Configuration{Repositories: repos[:1], SetupCommand: "different setup"}); err != nil {
		t.Fatal(err)
	}
	next, err := s.CreateChat(ctx, p.ID, "later", identity, old.HarnessVersion)
	if err != nil || len(next.Configuration.Repositories) != 1 || next.Configuration.SetupCommand != "different setup" {
		t.Fatal("new chat did not use updated settings")
	}
	run("git clone --branch main https://github.com/octo/extra /workspace/repos/octo/extra")
	run("cd /workspace/repos/octo/extra; git switch -c work; printf 'extra\\n' > hello.txt; git commit -am edit; git fetch; printf '\\000binary' > binary; yes 'large line' | head -c 1100000 > large")
	run("gh repo clone outside/sample /workspace/reference; echo work >> /workspace/reference/hello.txt")
	if err := review.Refresh(ctx, chat.ID); err != nil {
		t.Fatal(err)
	}
	r, err = review.Read(ctx, chat.ID, true)
	if err != nil || len(r.Snapshot.Bases) != 4 || r.Snapshot.Bases["octo/extra"] != sha || r.Snapshot.Bases["outside/sample"] != sha || len(r.Snapshot.Files) != 5 {
		if r.Snapshot != nil {
			t.Logf("bases: %v", r.Snapshot.Bases)
			for _, f := range r.Snapshot.Files {
				t.Logf("file: %s %s %d", f.Repository, f.Path, f.Bytes)
			}
		}
		t.Fatalf("after extra: %+v %v", r, err)
	}
	for _, f := range r.Snapshot.Files {
		if f.Path == "binary" && (!f.Binary || f.Repository != "octo/extra") {
			t.Fatal("binary identity")
		}
		if f.Path == "large" && (!f.Truncated || f.Repository != "octo/extra") {
			t.Fatal("large identity")
		}
	}
	// GitHub's token permissions, rather than configured chat membership, decide
	// whether ordinary git/gh requests are authorized.
	run(". /home/flora/.flora-github.env; gh api repos/not-configured/repository >/dev/null")
	paths, _ := s.Paths(ctx, chat.ID)
	if err := access.Checkout(ctx, chat, paths, chat.ContainerID); err != nil {
		t.Fatal(err)
	}
	run("grep preserved /workspace/repos/octo/demo/hello.txt; grep extra /workspace/repos/octo/extra/hello.txt")
	run("mv /workspace/repos/other/demo /workspace/repos/other/backup")
	if err := access.Checkout(ctx, chat, paths, chat.ContainerID); err == nil {
		t.Fatal("missing recorded checkout was recreated")
	}
	run("test ! -e /workspace/repos/other/demo; grep preserved /workspace/repos/octo/demo/hello.txt")
}
