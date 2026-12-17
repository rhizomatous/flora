package changes

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestDiscoverNestedClones(t *testing.T) {
	s, c, e := fixture(t)
	ctx := context.Background()
	repo := "outside/sample"
	path := "refs/a 'copy' [1]"
	dir := filepath.Join(e.dir, path)
	git(t, e.dir, "clone", e.dir, dir)
	git(t, dir, "remote", "set-url", "origin", "https://github.com/Outside/Sample")
	base := git(t, dir, "rev-parse", "HEAD")
	git(t, dir, "switch", "-c", "work")
	write(t, dir, "committed", "work\n")
	git(t, dir, "commit", "-am", "first edit")
	git(t, e.dir, "clone", e.dir, "second")
	git(t, filepath.Join(e.dir, "second"), "remote", "set-url", "origin", "https://flora-github.internal/outside/sample.git")
	if err := s.Store.ObserveFetch(ctx, c.ID, "Outside/Sample"); err != nil {
		t.Fatal(err)
	}
	// A refresh during checkout must leave discovery pending for the second copy.
	lock := filepath.Join(e.dir, "second", ".git", "index.lock")
	write(t, filepath.Dir(lock), "index.lock", "")
	if err := s.discoverClones(ctx, c); err != nil {
		t.Fatal(err)
	}
	if pending, err := s.Store.PendingFetches(ctx, c.ID); err != nil || pending[repo] == "" {
		t.Fatalf("lost pending checkout: %v %v", pending, err)
	}
	if err := os.Remove(lock); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		snap, err := s.capture(ctx, c)
		if err != nil {
			t.Fatal(err)
		}
		if len(snap.Bases) != 3 || snap.Bases[repo] != base || snap.Bases[repo+" (second)"] != base || len(snap.Files) != 1 || snap.Files[0].Repository != repo || snap.Files[0].Path != "committed" {
			t.Fatalf("wrong review: %+v", snap)
		}
		if pending, err := s.Store.PendingFetches(ctx, c.ID); err != nil || len(pending) != 0 {
			t.Fatalf("unconsumed fetches: %v %v", pending, err)
		}
		if err := s.Store.ObserveFetch(ctx, c.ID, repo); err != nil {
			t.Fatal(err)
		}
	}
	saved, err := s.Store.Chat(ctx, c.ID)
	if err != nil || len(saved.Configuration.Repositories) != 1 || len(saved.StartingCommits) != 1 {
		t.Fatal("discovery changed chat configuration")
	}
	if err := os.RemoveAll(dir); err != nil {
		t.Fatal(err)
	}
	write(t, e.dir, "committed", "core work\n")
	snap, err := s.capture(ctx, c)
	if err != nil || len(snap.Files) != 1 || snap.Files[0].Repository != "core" {
		t.Fatalf("lost core work: %+v %v", snap, err)
	}
}

func TestDiscoveryRequiresMatchingFetch(t *testing.T) {
	s, c, e := fixture(t)
	ctx := context.Background()
	git(t, e.dir, "clone", e.dir, "local")
	git(t, e.dir, "clone", e.dir, "github")
	git(t, filepath.Join(e.dir, "github"), "remote", "set-url", "origin", "https://github.com/other/project")
	if err := s.Store.ObserveFetch(ctx, c.ID, "some/project"); err != nil {
		t.Fatal(err)
	}
	before, err := s.Store.PendingFetches(ctx, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Store.ObserveFetch(ctx, c.ID, "some/project"); err != nil {
		t.Fatal(err)
	}
	if err := s.Store.RecordClones(ctx, c.ID, before, nil); err != nil {
		t.Fatal(err)
	}
	if pending, err := s.Store.PendingFetches(ctx, c.ID); err != nil || pending["some/project"] == "" {
		t.Fatal("concurrent fetch lost")
	}
	if err := s.discoverClones(ctx, c); err != nil {
		t.Fatal(err)
	}
	repos, err := s.Store.WorkspaceRepositories(ctx, c)
	if err != nil || len(repos) != 1 {
		t.Fatalf("unexpected clones: %v %v", repos, err)
	}
}
