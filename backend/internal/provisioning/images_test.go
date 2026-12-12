package provisioning

import (
	"context"
	"strings"
	"testing"
)

func TestSavedImageSurvivesDifferentInstallationDefault(t *testing.T) {
	ctx := context.Background()
	engine := newFakeEngine()
	// The chat was reserved before the installation changed to a local build.
	otherID := "sha256:" + strings.Repeat("c", 64)
	engine.images["agent:dev"] = otherID
	delete(engine.images, testDigest)
	m, store := newTestManager(t, engine, Config{
		ImageRef: "agent:dev", ImageDigest: "agent@sha256:" + strings.Repeat("d", 64), ImageID: otherID,
	}, nil)
	chat := newChat(t, store)
	ep, err := m.Start(ctx, chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(engine.pulled) != 1 || engine.pulled[0] != chat.ImageDigest || engine.created[0].Image != testImageID {
		t.Fatalf("wrong selection: pulled %v, created with %s", engine.pulled, engine.created[0].Image)
	}
	if state, err := m.Runtime(ctx, chat.ID); err != nil || state.State != "running" {
		t.Fatalf("saved image not recognized: %+v, %v", state, err)
	}
	engine.containers[ep.ContainerID].imageID = otherID
	if _, err := m.Endpoint(ctx, chat.ID); err == nil {
		t.Fatal("recovered a machine using the default instead of the saved image")
	}
	if _, err := m.Wake(ctx, chat.ID); err == nil {
		t.Fatal("woke a mismatched machine")
	}
	if err := m.Stop(ctx, chat.ID); err == nil || len(engine.stopped) != 0 {
		t.Fatal("stopped a mismatched machine")
	}
	if state, err := m.Runtime(ctx, chat.ID); err != nil || state.State != "unknown" || state.CollectionError == "" {
		t.Fatal("reported a mismatched machine as owned")
	}
	engine.containers[ep.ContainerID].imageID = testImageID
	delete(engine.images, testDigest)
	if _, err := m.Endpoint(ctx, chat.ID); err == nil {
		t.Fatal("recovered without verifying the image")
	}
	if len(engine.pulled) != 1 || len(engine.created) != 1 {
		t.Fatal("inspection pulled or replaced the missing image")
	}
}

func TestInvalidAndLocalImagesNeverPullOrFallBack(t *testing.T) {
	ctx := context.Background()
	engine := newFakeEngine()
	m, store := newTestManager(t, engine, Config{}, nil)
	for _, ref := range []string{"", "agent:latest", "agent@sha256:invalid", "broken image@" + testImageID} {
		if _, err := m.resolveImage(ctx, ref, true); err == nil {
			t.Fatalf("accepted %q", ref)
		}
	}
	first := newChat(t, store)
	localID := "sha256:" + strings.Repeat("c", 64)
	chat, err := store.CreateChat(ctx, first.ProjectID, "Local", LocalImageDigest(localID), first.HarnessVersion)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.Start(ctx, chat.ID); err == nil {
		t.Fatal("accepted missing local image")
	}
	engine.images[localID] = testImageID
	if _, err := m.Start(ctx, chat.ID); err == nil {
		t.Fatal("accepted local image ID drift")
	}
	if len(engine.created) != 0 || len(engine.pulled) != 0 {
		t.Fatal("pulled or substituted a different image")
	}
	engine.images[localID] = localID
	if _, err := m.Start(ctx, chat.ID); err != nil || engine.created[0].Image != localID {
		t.Fatal("could not retry with restored local image", err)
	}
}
