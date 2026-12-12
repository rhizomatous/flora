package chat

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/devcontainer"
	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestDevcontainerReservation(t *testing.T) {
	for _, mode := range []string{"build", "absent", "read failure", "build failure", "project changed"} {
		t.Run(mode, func(t *testing.T) {
			ctx := context.Background()
			s, p, project := testService(t, newFixture(t))
			p.startError = true // finish the worker without sending a prompt
			reads, builds := 0, 0
			id := "sha256:" + strings.Repeat("c", 64)
			s.Devcontainers = &devcontainer.Resolver{
				Read: func(_ context.Context, repo, branch string) ([]byte, error) {
					reads++
					if repo != project.Configuration.Repositories[0].URL || branch != "feature/override" {
						t.Fatal(repo, branch)
					}
					switch mode {
					case "absent":
						return nil, nil
					case "read failure":
						return nil, errors.New("github_SECRET")
					}
					return []byte(`{"image":"ubuntu:24.04"}`), nil
				},
				Build: func(ctx context.Context, base string) (string, error) {
					builds++
					if !strings.HasPrefix(base, "ubuntu:24.04@sha256:") {
						t.Fatal(base)
					}
					switch mode {
					case "build failure":
						return "", errors.New("build_SECRET")
					case "project changed":
						project.Configuration.Repositories[0].URL = "https://github.com/another/core"
						if err := s.Store.UpdateProject(ctx, project.ID, project.Name, project.Configuration); err != nil {
							t.Fatal(err)
						}
					}
					return id, nil
				},
			}
			create := func() (storage.Chat, error) {
				return s.CreateWithBranches(ctx, project.ID, "Demo", "create", "hello", nil, map[string]string{"core": "feature/override"})
			}
			c, err := create()
			if mode != "build" && mode != "absent" {
				if err == nil || strings.Contains(err.Error(), "SECRET") || (mode == "project changed" && !strings.Contains(err.Error(), "Project repositories changed")) {
					t.Fatal(err)
				}
				if _, err := s.Store.ChatRequest(ctx, project.ID, "create"); !errors.Is(err, storage.ErrNotFound) {
					t.Fatal("reserved a chat on failure")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			waitStatus(t, s, c.ID, storage.Failed)
			want, wantBuilds := provisioning.LocalImageDigest(id), 1
			if mode == "absent" {
				want, wantBuilds = testImage, 0
			}
			retry, err := create()
			if err != nil || c.ImageDigest != want || retry.ID != c.ID || retry.ImageDigest != want || reads != 1 || builds != wantBuilds {
				t.Fatal(err, c.ImageDigest, retry.ImageDigest, reads, builds)
			}
		})
	}
}

func TestInvalidRequestSkipsDevcontainer(t *testing.T) {
	s, _, project := testService(t, newFixture(t))
	s.Devcontainers = &devcontainer.Resolver{Read: func(context.Context, string, string) ([]byte, error) {
		t.Fatal("invalid input reached devcontainer discovery")
		return nil, nil
	}}
	if _, err := s.Create(context.Background(), project.ID, "Demo", "id", "  "); !errors.Is(err, storage.ErrInvalid) {
		t.Fatal(err)
	}
}
