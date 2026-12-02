package settings

import (
	"context"
	"sync"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestPartialPreferencesPreserveConcurrentEdits(t *testing.T) {
	ctx := context.Background()
	store, err := storage.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	initial := storage.DefaultPreferences()
	initial.MessageBytes, initial.InlineDiffBytes = 2048, 4096
	if err := store.SavePreferences(ctx, initial); err != nil {
		t.Fatal(err)
	}
	service := New(store)
	cpus, sound, name := 3.5, false, "Changed author"
	var group sync.WaitGroup
	for _, patch := range []PreferencePatch{{CPUs: &cpus}, {Sound: &sound}, {AuthorName: &name}} {
		group.Go(func() {
			if _, err := service.PatchPreferences(ctx, patch); err != nil {
				t.Error(err)
			}
		})
	}
	group.Wait()
	want := initial
	want.CPUs, want.Sound, want.AuthorName = cpus, sound, name
	got, err := store.Preferences(ctx)
	if err != nil || got != want {
		t.Fatalf("partial edits lost saved values: got %+v, want %+v, error %v", got, want, err)
	}
	bad := 0
	if _, err := service.PatchPreferences(ctx, PreferencePatch{MaxRunning: &bad, Sound: new(true)}); err == nil {
		t.Fatal("invalid patch accepted")
	}
	got, err = store.Preferences(ctx)
	if err != nil || got != want {
		t.Fatal("failed patch changed preferences", got, err)
	}
	if _, err := service.PatchPreferences(ctx, PreferencePatch{}); err != nil {
		t.Fatal(err)
	}
	got, err = store.Preferences(ctx)
	if err != nil || got != want {
		t.Fatal("empty patch changed preferences", got, err)
	}
}
