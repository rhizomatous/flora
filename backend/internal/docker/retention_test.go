package docker

import (
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/devcontainer"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type retentionFixture struct {
	c       *Client
	mu      sync.Mutex
	ids     map[string]string
	sizes   map[string]int64
	removed []string
}

func newRetentionFixture(t *testing.T) *retentionFixture {
	t.Helper()
	f := &retentionFixture{ids: map[string]string{}, sizes: map[string]int64{}}
	f.c = newBuildClient(t, func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		ref := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/v"+APIVersion+"/images/"), "/json")
		w.Header().Set("Content-Type", "application/json")
		id := f.ids[ref]
		if id == "" {
			http.Error(w, `{"message":"gone"}`, 404)
			return
		}
		if r.Method == http.MethodDelete {
			if !ownedImageTag.MatchString(ref) || r.URL.Query().Get("force") != "" || r.URL.Query().Get("noprune") != "1" {
				t.Errorf("unsafe removal %s", r.URL)
			}
			f.removed = append(f.removed, ref)
			delete(f.ids, ref)
			fmt.Fprint(w, "[]")
			return
		}
		fmt.Fprintf(w, `{"Id":%q,"Size":%d}`, id, f.sizes[id])
	})
	store, err := storage.Open(t.Context(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	if err = f.c.UseDevcontainerCache(store); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *retentionFixture) add(t *testing.T, letter string, size int64) storage.DevcontainerImage {
	t.Helper()
	image := storage.DevcontainerImage{Tag: "flora-devcontainer:" + strings.Repeat(strings.ToUpper(letter), 26), ID: "sha256:" + strings.Repeat(letter, 64), Revision: "commit"}
	f.ids[image.ID], f.ids[image.Tag] = image.ID, image.ID
	f.sizes[image.ID] = size
	if err := f.c.imageStore.RememberDevcontainer(t.Context(), f.c.buildVersion+":"+letter, image); err != nil {
		t.Fatal(err)
	}
	return image
}

func (f *retentionFixture) deleted() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.removed)
}

func TestRetireOnlyUnusedOwnedTags(t *testing.T) {
	f := newRetentionFixture(t)
	old := f.add(t, "a", 4<<30)
	recent := f.add(t, "b", 8<<30)
	moved := f.add(t, "c", 1)
	f.ids[moved.Tag] = old.ID
	gone := f.add(t, "d", 1)
	delete(f.ids, gone.ID)
	protect := f.add(t, "e", 15<<30)
	f.c.retention.defaultID = protect.ID
	release := f.c.HoldDevcontainerImages()
	f.c.cleanupImages(t.Context(), false)
	if len(f.deleted()) != 0 {
		t.Fatal("removed an image during selection")
	}
	release()
	f.c.cleanupImages(t.Context(), false)
	if !slices.Equal(f.deleted(), []string{old.Tag}) {
		t.Fatal(f.deleted())
	}
	if err := f.c.pruneUnused(t.Context(), time.Now().Add(8*24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(f.deleted(), []string{old.Tag, recent.Tag}) {
		t.Fatal(f.deleted())
	}
	images, err := f.c.imageStore.UnusedDevcontainers(t.Context())
	if err != nil || len(images) != 1 || images[0].ID != protect.ID {
		t.Fatal(images, err)
	}
}

func TestBuildSpaceProtectsHitsAndRemeasuresAfterCleanup(t *testing.T) {
	f := newRetentionFixture(t)
	hit := f.add(t, "a", 500)
	f.add(t, "b", 600)
	f.c.retention.freeBytes = func() (uint64, error) { return 1, nil }
	release := f.c.HoldDevcontainerImages()
	defer release()
	builds := 0
	build := func() (string, error) { builds++; return "sha256:" + strings.Repeat("d", 64), nil }
	key := imageKey{inputs: "a", outputTag: "flora-devcontainer:" + strings.Repeat("D", 26), revision: "commit"}
	if got, err := f.c.cachedImage(t.Context(), key, build); err != nil || got != hit.ID || builds != 0 || len(f.deleted()) != 0 {
		t.Fatal(got, err)
	}
	key.inputs = "missing"
	other := f.c.HoldDevcontainerImages()
	_, err := f.c.cachedImage(t.Context(), key, build)
	other()
	if !errors.Is(err, devcontainer.ErrLowDiskSpace) || builds != 0 || len(f.deleted()) != 0 {
		t.Fatal("another selection was not protected", err)
	}
	f.c.retention.freeBytes = func() (uint64, error) {
		if len(f.deleted()) > 0 {
			return buildSpaceReserve, nil
		}
		return 1, nil
	}
	if _, err := f.c.cachedImage(t.Context(), key, build); err != nil || builds != 1 || len(f.deleted()) != 1 {
		t.Fatal(err, builds, f.deleted())
	}
}

func TestBuildRefusedIfCleanupCannotFreeSpace(t *testing.T) {
	f := newRetentionFixture(t)
	f.add(t, "a", 100)
	f.c.retention.freeBytes = func() (uint64, error) { return 0, nil }
	key := imageKey{inputs: "missing", outputTag: "fresh"}
	_, err := f.c.cachedImage(t.Context(), key, func() (string, error) { t.Fatal("started build on full disk"); return "", nil })
	if !errors.Is(err, devcontainer.ErrLowDiskSpace) || len(f.deleted()) != 1 {
		t.Fatal(err, f.deleted())
	}
}
