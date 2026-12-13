package provisioning

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/devcontainer"
	"github.com/rhizomatous/flora/backend/internal/devcontainer/testrepo"
	"github.com/rhizomatous/flora/backend/internal/docker"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

// Both containers stay live together before and after reopening the store.
// Workspace edits must survive without repeating setup or replacing a machine.
func TestChatImagesDocker(t *testing.T) {
	alpine := os.Getenv("FLORA_PROVISIONING_TEST_IMAGE")
	debian := os.Getenv("FLORA_TYPESCRIPT_TEST_CONFIG")
	if alpine == "" || debian == "" {
		t.Skip("set FLORA_PROVISIONING_TEST_IMAGE and FLORA_TYPESCRIPT_TEST_CONFIG")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	engine, err := docker.New("")
	if err != nil {
		t.Fatal(err)
	}
	defer engine.Close()
	network, err := engine.NetworkInspect(ctx, "bridge")
	if err != nil {
		t.Fatal(err)
	}
	base, err := engine.ImageInspect(ctx, alpine)
	if err != nil {
		t.Fatal(err)
	}
	devID, err := engine.BuildDevcontainer(ctx, devcontainer.Source{Repo: "test/mixed", Commit: "fixture", Config: []byte(debian)}, testrepo.Archive(debian))
	if err != nil {
		t.Fatal(err)
	}
	if base.ID == devID {
		t.Fatal("expected distinct agent images")
	}

	cfg := Config{NetworkID: network.ID, BrokerGateway: network.Gateways[0], ImageRef: alpine, ImageID: base.ID, ImageDigest: testDigest, HarnessVersion: "1.2.27", MaxRunning: 2}
	root := filepath.Join(t.TempDir(), "data")
	machines := []struct {
		distro, digest, imageID string
		chatID, containerID     string
	}{
		{distro: "alpine", digest: testDigest, imageID: base.ID},
		{distro: "debian", digest: LocalImageDigest(devID), imageID: devID},
	}
	defer func() {
		cleanup, stop := context.WithTimeout(context.Background(), 30*time.Second)
		defer stop()
		for _, machine := range machines {
			if machine.chatID != "" {
				_ = engine.ContainerRemove(cleanup, containerName(machine.chatID), true)
			}
		}
	}()
	open := func() (*storage.Store, *Manager) {
		t.Helper()
		store, err := storage.Open(ctx, root)
		if err != nil {
			t.Fatal(err)
		}
		manager, err := New(engine, store, cfg, nil)
		if err != nil {
			store.Close()
			t.Fatal(err)
		}
		return store, manager
	}
	store, manager := open()
	defer func() { store.Close() }()
	project, err := store.CreateProject(ctx, "Mixed images", storage.Configuration{
		Repositories: []storage.Repository{{Name: "core", URL: "https://github.com/example/core", BaseBranch: "main", Role: "core"}},
		SetupCommand: `test ! -e setup && . /etc/os-release && echo "$ID" > setup`,
	})
	if err != nil {
		t.Fatal(err)
	}
	for i := range machines {
		machine := &machines[i]
		c, err := store.CreateChat(ctx, project.ID, machine.distro, machine.digest, cfg.HarnessVersion)
		if err != nil {
			t.Fatal(err)
		}
		machine.chatID = c.ID
		ep, err := manager.Start(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		machine.containerID = ep.ContainerID
		paths, err := store.Paths(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(paths.Workspace, "edit"), []byte(c.ID), 0600); err != nil {
			t.Fatal(err)
		}
	}

	verifyAndStop := func() {
		t.Helper()
		for _, machine := range machines {
			ep, err := manager.Endpoint(ctx, machine.chatID)
			if err != nil {
				t.Fatal(err)
			}
			info, err := engine.ContainerInspect(ctx, ep.ContainerID)
			if err != nil || ep.ContainerID != machine.containerID || !info.State.Running || info.Image != machine.imageID {
				t.Fatalf("%s machine identity changed: %v", machine.distro, err)
			}
			check := `test "$(cat setup)" = "$1" && test "$(cat edit)" = "$2" &&
                if [ "$1" = debian ]; then tsc --version; else test -f /etc/alpine-release; fi`
			exit, err := engine.Exec(ctx, ep.ContainerID, "flora", []string{"sh", "-c", check, "sh", machine.distro, machine.chatID}, nil, io.Discard, io.Discard)
			if err != nil || exit != 0 {
				t.Fatalf("%s workspace or toolchain changed: exit=%d err=%v", machine.distro, exit, err)
			}
		}
		for _, machine := range machines {
			if err := manager.Stop(ctx, machine.chatID); err != nil {
				t.Fatal(err)
			}
		}
	}
	verifyAndStop()
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, manager = open()
	for _, machine := range machines {
		if _, err := manager.Wake(ctx, machine.chatID); err != nil {
			t.Fatal(err)
		}
	}
	verifyAndStop()
}
