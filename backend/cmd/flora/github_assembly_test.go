package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/githubbroker"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type assemblyExecutor struct {
	mu           sync.Mutex
	credential   string
	fetchedExtra bool
}

func (e *assemblyExecutor) Exec(_ context.Context, id, _ string, _ []string, in io.Reader, out, _ io.Writer) (int, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	raw, _ := io.ReadAll(in)
	script := string(raw)
	if match := regexp.MustCompile(`'([A-Z2-7]+)' > /home/flora/\.flora-token`).FindStringSubmatch(script); len(match) == 2 {
		e.credential = match[1]
	}
	if strings.Contains(script, "git cat-file") {
		if id != "fixture-container" {
			return 1, nil
		}
		if strings.Contains(script, "owner/extra") {
			e.fetchedExtra = true
		}
		_, _ = io.WriteString(out, strings.Repeat("b", 40))
	}
	return 0, nil
}

func TestPrivateAPIProductionAssemblyMaterializesExtra(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	store, err := storage.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	project, err := store.CreateProject(ctx, "fixture", storage.Configuration{Repositories: []storage.Repository{
		{Name: "owner/core", URL: "https://github.com/owner/core.git", BaseBranch: "main", Role: "core"},
		{Name: "owner/extra", URL: "https://github.com/owner/extra.git", BaseBranch: "next", Role: "extra"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	chat, err := store.CreateChat(ctx, project.ID, "fixture", "fixture@sha256:"+strings.Repeat("a", 64), "1.2.27")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.BindRuntime(ctx, chat.ID, "fixture-container", ""); err != nil {
		t.Fatal(err)
	}
	paths, err := store.Paths(ctx, chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	public, ca, key, err := brokerAuthority(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	roots := x509.NewCertPool()
	roots.AppendCertsFromPEM(public)
	engine := &assemblyExecutor{}
	access, addr, err := startPrivateAPI(ctx, store, engine, githubbroker.CheckoutConfig{Host: brokerName, CACert: string(public)}, "127.0.0.1:0", brokerListenerConfig{TLS: brokerTLS(ca, key)})
	if err != nil {
		t.Fatal(err)
	}
	if err := access.Checkout(ctx, chat, paths, "fixture-container"); err != nil {
		t.Fatal(err)
	}
	engine.mu.Lock()
	credential := engine.credential
	engine.mu.Unlock()
	client := &http.Client{Transport: &http.Transport{
		TLSClientConfig: &tls.Config{RootCAs: roots},
		DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, addr.String())
		},
	}}
	defer client.CloseIdleConnections()
	for _, tc := range []struct {
		server, host, path string
		want               int
	}{
		{"flora.internal", brokerName, "/repositories", 421},
		{brokerName, brokerName, "/api/v3/user", 401},
		{"flora.internal", "flora.internal", "/api/v3/user", 404},
	} {
		req, _ := http.NewRequestWithContext(ctx, "GET", "https://"+tc.server+tc.path, nil)
		req.Host = tc.host
		req.Header.Set("Authorization", "Bearer "+credential)
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != tc.want {
			t.Fatalf("%s as %s: %d", tc.server, tc.host, resp.StatusCode)
		}
	}
	req, _ := http.NewRequestWithContext(ctx, "POST", "https://flora.internal/repositories", strings.NewReader(`{"repository":"owner/extra"}`))

	req.Header.Set("Authorization", "Bearer "+credential)
	response, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	if response.StatusCode != 200 || !strings.Contains(string(body), "/workspace/repos/owner/extra") {
		t.Fatalf("materialize: %d %s", response.StatusCode, body)
	}
	saved, err := store.Chat(ctx, chat.ID)
	if err != nil || len(saved.StartingCommits) != 2 || saved.StartingCommits["owner/extra"] != strings.Repeat("b", 40) {
		t.Fatalf("extra base: %+v %v", saved.StartingCommits, err)
	}
	engine.mu.Lock()
	defer engine.mu.Unlock()
	if !engine.fetchedExtra {
		t.Fatal("Flora API did not execute checkout callback")
	}
}
