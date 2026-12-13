package docker

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/devcontainer"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestDevcontainerCacheAcrossCommits(t *testing.T) {
	id := "sha256:" + strings.Repeat("a", 64)
	base := "sha256:" + strings.Repeat("b", 64)
	other := "sha256:" + strings.Repeat("c", 64)
	var local atomic.Value
	local.Store(base)
	engine := newBuildClient(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v" + APIVersion + "/images/" + id + "/json":
			fmt.Fprintf(w, `{"Id":%q}`, id)
		case "/v" + APIVersion + "/images/debian:bookworm/json":
			if tag := local.Load().(string); tag != "" {
				fmt.Fprintf(w, `{"Id":%q}`, tag)
			} else {
				http.Error(w, `{"message":"not found"}`, http.StatusNotFound)
			}
		default:
			t.Errorf("unexpected Docker request %s", r.URL)
			http.Error(w, "unexpected", 400)
		}
	})

	var commit, config string
	var builds int
	var moveDuringBuild bool
	resolver := devcontainer.Resolver{
		Trusted: map[string]bool{"example/app@main": true, "example/other@main": true},
		Head:    func(context.Context, string, string) (string, error) { return commit, nil },
		Read:    func(context.Context, string, string) ([]byte, error) { return []byte(config), nil },
		Build: func(ctx context.Context, src devcontainer.Source, _ func() (io.ReadCloser, error)) (string, error) {
			return engine.cachedImage(ctx, devcontainerKey(src), func() (string, error) {
				builds++
				if moveDuringBuild {
					local.Store(other)
				}
				return id, nil
			})
		},
	}
	resolve := func(repo, revision, data string, wantBuilds int) {
		t.Helper()
		commit, config = revision, data
		core := storage.Repository{Name: repo, URL: "https://github.com/" + repo + ".git", Role: "core", BaseBranch: "main"}
		got, err := resolver.Resolve(t.Context(), []storage.Repository{core}, nil)
		if err != nil || got.ID != id || got.Commit != revision || builds != wantBuilds {
			t.Fatalf("%s@%s: got %+v, %v, builds %d, want %d", repo, revision, got, err, builds, wantBuilds)
		}
	}
	const repo = "example/app"
	pinned := `{"image":"debian@` + base + `"}`
	resolve(repo, "1", pinned, 1)
	resolve(repo, "2", pinned, 1)
	resolve("example/other", "2", pinned, 2)
	resolve(repo, "3", strings.Replace(pinned, base, other, 1), 3)

	const tagged = `{"image":"debian:bookworm"}`
	resolve(repo, "4", tagged, 4)
	resolve(repo, "5", tagged, 4)
	local.Store(other)
	resolve(repo, "6", tagged, 5)
	local.Store("")
	resolve(repo, "7", tagged, 6)
	resolve(repo, "7", tagged, 6)
	resolve(repo, "8", tagged, 7)
	local.Store(base)
	moveDuringBuild = true
	resolve(repo, "9", tagged, 8)
	moveDuringBuild = false
	resolve(repo, "10", tagged, 9)

	const dockerfile = `{"build":{"dockerfile":"Dockerfile","context":".."}}`
	resolve(repo, "11", dockerfile, 10)
	resolve(repo, "11", dockerfile, 10)
	resolve(repo, "12", dockerfile, 11)
}

func TestFailedBuildDoesNotPopulateCache(t *testing.T) {
	c := newBuildClient(t, func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("unexpected inspection %s", r.URL)
	})
	key := imageKey{inputs: "same config"}
	fail := errors.New("failed")
	if _, err := c.cachedImage(t.Context(), key, func() (string, error) { return "", fail }); !errors.Is(err, fail) {
		t.Fatal(err)
	}
	id := "sha256:" + strings.Repeat("a", 64)
	if got, err := c.cachedImage(t.Context(), key, func() (string, error) { return id, nil }); err != nil || got != id {
		t.Fatal(got, err)
	}
}
