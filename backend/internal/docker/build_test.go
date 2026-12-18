package docker

import (
	"archive/tar"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/moby/moby/client"
)

// The session uses an upgraded socket alongside the ordinary build request.
func newBuildClient(t *testing.T, handler http.HandlerFunc) *Client {
	t.Helper()
	var active sync.Map
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/session" {
			id := r.Header.Get("X-Docker-Expose-Session-Uuid")
			if id == "" || r.Header.Get("Upgrade") != "h2c" {
				t.Error("missing BuildKit session headers")
				http.Error(w, "bad session", 400)
				return
			}
			conn, _, err := w.(http.Hijacker).Hijack()
			if err != nil {
				t.Error(err)
				return
			}
			defer conn.Close()
			active.Store(id, true)
			defer active.Delete(id)
			io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n")
			io.Copy(io.Discard, conn)
			return
		}
		if r.Method == "POST" {
			if _, ok := active.Load(r.URL.Query().Get("session")); !ok {
				t.Error("build has no active session")
			}
		}
		handler(w, r)
	}))
	t.Cleanup(server.Close)
	sdk, err := client.New(client.WithHost("tcp://"+server.Listener.Addr().String()), client.WithAPIVersion(APIVersion))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sdk.Close() })
	return &Client{sdk: sdk}
}

func TestBuildAgentSessionUnavailable(t *testing.T) {
	c, err := New("/nonexistent/flora-test.sock")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if _, err := c.buildAgent(t.Context(), "fixture", "fixture"); err == nil || !strings.Contains(err.Error(), "open BuildKit session") {
		t.Fatalf("expected session setup failure, got %v", err)
	}
}

func TestBuildAgentContextAndCache(t *testing.T) {
	base := "ubuntu:24.04@sha256:" + strings.Repeat("a", 64)
	id := "sha256:" + strings.Repeat("b", 64)
	var builds atomic.Int32
	var pruned atomic.Bool
	c := newBuildClient(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v" + APIVersion + "/build":
			builds.Add(1)
			q := r.URL.Query()
			if r.Method != "POST" || q.Get("version") != "2" || q.Get("buildargs") != `{"BASE_IMAGE":"`+base+`"}` || q.Get("remote") != "" {
				t.Errorf("unexpected build request %s", r.URL)
			}
			var files []string
			tr := tar.NewReader(r.Body)
			for {
				h, err := tr.Next()
				if err == io.EOF {
					break
				}
				if err != nil {
					t.Error(err)
					return
				}
				if h.Typeflag == tar.TypeReg {
					files = append(files, h.Name)
				}
			}
			want := []string{"Dockerfile", "cli/main.go", "entrypoint.sh", "flora/bashrc", "flora/devcontainer-feature.json", "flora/install.sh", "instructions.txt", "opencode.json"}
			if !slices.Equal(files, want) {
				t.Errorf("unexpected build files %v", files)
			}
			fmt.Fprintf(w, `{"aux":"progress"}{"aux":{"ID":%q}}`, id)
		case "/v" + APIVersion + "/images/" + id + "/json":
			if pruned.Swap(false) {
				http.Error(w, `{"message":"not found"}`, 404)
				return
			}
			fmt.Fprintf(w, `{"Id":%q}`, id)
		default:
			t.Errorf("unexpected request %s", r.URL)
			http.Error(w, "unexpected", 400)
		}
	})
	build := func() {
		got, err := c.cachedImage(t.Context(), imageKey{inputs: base}, func() (string, error) { return c.buildAgent(t.Context(), base, base) })
		if err != nil || got != id {
			t.Errorf("build returned %s, %v", got, err)
		}
	}
	var wg sync.WaitGroup
	for range 5 {
		wg.Go(build)
	}
	wg.Wait()
	if builds.Load() != 1 {
		t.Fatal("concurrent chats built the same base multiple times")
	}
	pruned.Store(true)
	build()
	if builds.Load() != 2 {
		t.Fatal("missing local image was not rebuilt for a new chat")
	}
}

func TestBuildAgentRejectsIncompleteOrFailedResults(t *testing.T) {
	for _, stream := range []string{
		`{"stream":"no result"}`,
		`{"aux":{"ID":"mutable:tag"}}`,
		`{"aux":{"ID":"sha256:` + strings.Repeat("a", 64) + `"}}{"error":"SECRET"}`,
		`{"errorDetail":{"message":"SECRET"}}`,
		`{"stream":`,
	} {
		c := newBuildClient(t, func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "POST" {
				t.Error("inspected failed build")
			}
			io.WriteString(w, stream)
		})
		_, err := c.buildAgent(context.Background(), "fixture", "fixture")
		if err == nil || strings.Contains(err.Error(), "SECRET") {
			t.Fatal(err)
		}
		if strings.Contains(stream, "SECRET") {
			var failure *BuildError
			if !errors.As(err, &failure) || failure.Detail != "SECRET" {
				t.Fatal("lost the daemon diagnostic")
			}
		}
	}
}
