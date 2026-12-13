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

func TestDevcontainerCacheRestart(t *testing.T) {
	ctx := t.Context()
	root := t.TempDir()
	first := "sha256:" + strings.Repeat("a", 64)
	second := "sha256:" + strings.Repeat("b", 64)
	var missing atomic.Bool
	var base atomic.Value
	base.Store("sha256:" + strings.Repeat("c", 64))
	var builds int
	run := func(commit, version, tag string, fail bool) string {
		t.Helper()
		store, err := storage.Open(ctx, root)
		if err != nil {
			t.Fatal(err)
		}
		defer store.Close()
		c := newBuildClient(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch r.URL.Path {
			case "/v" + APIVersion + "/images/" + first + "/json":
				if missing.Load() {
					http.Error(w, `{"message":"gone"}`, 404)
					return
				}
				fmt.Fprintf(w, `{"Id":%q}`, first)
			case "/v" + APIVersion + "/images/" + second + "/json":
				fmt.Fprintf(w, `{"Id":%q}`, second)
			case "/v" + APIVersion + "/images/debian:bookworm/json":
				fmt.Fprintf(w, `{"Id":%q}`, base.Load())
			default:
				t.Errorf("unexpected image lookup %s", r.URL)
				http.Error(w, "unexpected", 400)
			}
		})
		if err := c.UseDevcontainerCache(store); err != nil {
			t.Fatal(err)
		}
		c.buildVersion += version
		key := imageKey{inputs: "image:example/app@config" + tag, revision: commit, tag: tag, outputTag: "flora-devcontainer:" + commit + version + tag}
		got, err := c.cachedImage(ctx, key, func() (string, error) {
			builds++
			if fail {
				return "", errors.New("build failed")
			}
			if missing.Load() {
				return second, nil
			}
			return first, nil
		})
		if (err != nil) != fail {
			t.Fatal(got, err)
		}
		return got
	}
	run("one", "", "", true)
	if run("two", "", "", false) != first || run("three", "", "", false) != first || builds != 2 {
		t.Fatalf("restart did not reuse first successful build: %d builds", builds)
	}
	if run("four", "new-agent", "", false) != first || builds != 3 {
		t.Fatal("agent change did not invalidate cache")
	}
	missing.Store(true)
	if run("five", "", "", false) != second || run("six", "", "", false) != second || builds != 4 {
		t.Fatal("pruned image was not replaced")
	}
	run("seven", "", "debian:bookworm", false)
	run("eight", "", "debian:bookworm", false)
	if builds != 5 {
		t.Fatal("unchanged tag rebuilt")
	}
	base.Store("sha256:" + strings.Repeat("d", 64))
	run("nine", "", "debian:bookworm", false)
	if builds != 6 {
		t.Fatal("moved tag was reused")
	}
}
