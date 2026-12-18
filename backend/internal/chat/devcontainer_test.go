package chat

import (
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/devcontainer"
	"github.com/rhizomatous/flora/backend/internal/preparation"
	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestDevcontainerReservation(t *testing.T) {
	for _, mode := range []string{"build", "absent", "default", "removed", "read failure", "build failure", "low disk", "project changed"} {
		t.Run(mode, func(t *testing.T) {
			ctx := context.Background()
			s, p, project := testService(t, newFixture(t))
			project.Configuration.Repositories[0].URL = "https://github.com/example/core.git"
			project.Configuration.Repositories[0].Name = "example/core"
			if err := s.Store.UpdateProject(ctx, project.ID, project.Name, project.Configuration); err != nil {
				t.Fatal(err)
			}
			commit := strings.Repeat("d", 40)
			p.startError = true // finish the worker without sending a prompt
			reads, builds := 0, 0
			id := "sha256:" + strings.Repeat("c", 64)
			s.Devcontainers = &devcontainer.Resolver{
				Trusted: map[string]bool{"example/core@feature/override": true},
				Head: func(_ context.Context, repo, branch string) (string, error) {
					if repo != "example/core" || branch != "feature/override" {
						t.Errorf("unexpected source %s %s", repo, branch)
					}
					return commit, nil
				},
				Read: func(_ context.Context, repo, sha string) ([]byte, error) {
					reads++
					if sha != commit {
						t.Errorf("unexpected commit %s", sha)
					}
					switch mode {
					case "absent", "removed":
						return nil, nil
					case "read failure":
						return nil, errors.New("github_SECRET")
					}
					return []byte(`{"image":"ubuntu:24.04","postCreateCommand":"make deps"}`), nil
				},
				Build: func(ctx context.Context, src devcontainer.Source, open func() (io.ReadCloser, error)) (string, error) {
					builds++
					if src.Repo != "example/core" || src.Commit != commit || len(src.Config) == 0 {
						t.Errorf("unexpected source %s@%s", src.Repo, src.Commit)
					}
					switch mode {
					case "low disk":
						return "", devcontainer.ErrLowDiskSpace
					case "build failure":
						return "", errors.New("build_SECRET")
					case "project changed":
						project.Configuration.Repositories[0].URL = "https://github.com/another/core"
						if err := s.Store.UpdateProject(ctx, project.ID, project.Name, project.Configuration); err != nil {
							t.Error(err)
						}
					}
					return id, nil
				},
			}
			var choice storage.ImageChoice
			switch mode {
			case "default":
				choice = storage.ImageDefault
			case "build", "removed":
				choice = storage.ImageDevcontainer
			}
			create := func() (storage.Chat, error) {
				return s.CreateWithEnvironment(ctx, project.ID, "Demo", "create", "hello", nil, map[string]string{"example/core": "feature/override"}, nil, nil, choice)
			}
			c, err := create()
			if err != nil {
				t.Fatal(err)
			}
			c = waitStatus(t, s, c.ID, storage.Failed)
			if err := s.quiesce(ctx, c.ID); err != nil {
				t.Fatal(err)
			}
			if mode == "low disk" && c.StatusReason != devcontainer.ErrLowDiskSpace.Error() {
				t.Fatal("missing disk space diagnostic", c.StatusReason)
			}
			failed := mode == "low disk" || mode == "build failure" || mode == "read failure" || mode == "removed"
			built := mode == "build" || mode == "project changed"
			if strings.Contains(c.StatusReason, "SECRET") || c.ImagePending != failed || (p.starts.Load() == 0) != failed {
				t.Fatal(c.StatusReason, c.ImagePending, p.starts.Load())
			}
			if (c.PostCreateCommand != "") != built || built && !strings.Contains(c.PostCreateCommand, "make deps") {
				t.Fatal("wrong postCreateCommand", c.PostCreateCommand)
			}
			if (c.Configuration.Repositories[0].BuildCommit == commit) != built {
				t.Fatal("bad checkout commit")
			}
			want := testImage
			if built {
				want = provisioning.LocalImageDigest(id)
			}
			wantReads := 1
			if mode == "default" {
				wantReads = 0
			}
			retry, err := create()
			if err != nil || retry.ID != c.ID || retry.ImageDigest != want || reads != wantReads || (builds == 1) != (built || mode == "build failure" || mode == "low disk") {
				t.Fatal(err, retry.ImageDigest, reads, builds)
			}
			if choice != "" {
				choice = ""
				if _, err := create(); !errors.Is(err, storage.ErrConflict) {
					t.Fatal("changed image choice on retry", err)
				}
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

func TestBackgroundPreparation(t *testing.T) {
	for _, mode := range []string{"retry", "default", "stop", "restart"} {
		t.Run(mode, func(t *testing.T) {
			ctx := t.Context()
			f := newFixture(t)
			s, prov, project := testService(t, f)
			project.Configuration.Repositories[0].URL = "https://github.com/example/core.git"
			project.Configuration.Repositories[0].Name = "example/core"
			if err := s.Store.UpdateProject(ctx, project.ID, project.Name, project.Configuration); err != nil {
				t.Fatal(err)
			}
			started, release := make(chan struct{}), make(chan struct{})
			builds := 0
			s.Devcontainers = &devcontainer.Resolver{
				Trusted: map[string]bool{"example/core@main": true},
				Head:    func(context.Context, string, string) (string, error) { return strings.Repeat("a", 40), nil },
				Read:    func(context.Context, string, string) ([]byte, error) { return []byte(`{"image":"ubuntu"}`), nil },
				Build: func(ctx context.Context, src devcontainer.Source, open func() (io.ReadCloser, error)) (string, error) {
					builds++
					if builds == 1 {
						preparation.Report(ctx, "Building devcontainer", "step 4 provider_SECRET https://example.com/log?token=SECRET")
						close(started)
						select {
						case <-ctx.Done():
							return "", ctx.Err()
						case <-release:
							return "", errors.New("private build log")
						case <-time.After(5 * time.Second):
							return "", errors.New("creation blocked")
						}
					}
					return "sha256:" + strings.Repeat("d", 64), nil
				},
			}
			createCtx, cancel := context.WithCancel(ctx)
			c, err := s.Create(createCtx, project.ID, "New", "request", "hello")
			cancel()
			if err != nil || c.Status != storage.Working {
				t.Fatal(err, c.Status)
			}
			select {
			case <-started:
			case <-time.After(3 * time.Second):
				t.Fatal("build did not start")
			}
			p, err := s.Store.Preparation(ctx, c.ID)
			if err != nil || p == nil || p.Outcome != "running" || len(p.Steps) < 2 || prov.starts.Load() != 0 {
				t.Fatal(p, err)
			}
			log := p.Steps[len(p.Steps)-1].Output
			if strings.Contains(log, "SECRET") || !strings.Contains(log, "step 4") {
				t.Fatal(log)
			}
			if err := s.RetryPreparation(ctx, c.ID, p.Attempt, true); !errors.Is(err, storage.ErrStale) {
				t.Fatal(err)
			}
			switch mode {
			case "stop":
				if err = s.Stop(ctx, c.ID); err != nil {
					t.Fatal(err)
				}
				waitStatus(t, s, c.ID, storage.Stopped)
			case "restart":
				if err = s.quiesce(ctx, c.ID); err != nil {
					t.Fatal(err)
				}
				s = New(ctx, s.Store, prov)
				if err = s.Reconcile(ctx); err != nil {
					t.Fatal(err)
				}
				waitStatus(t, s, c.ID, storage.Failed)
				if prov.starts.Load() != 0 {
					t.Fatal("replayed on restart")
				}
				return
			default:
				close(release)
				waitStatus(t, s, c.ID, storage.Failed)
			}
			if err = s.RetryPreparation(ctx, c.ID, p.Attempt, mode == "default"); err != nil {
				t.Fatal(err)
			}
			select {
			case <-f.started:
			case <-time.After(5 * time.Second):
				saved, _ := s.Store.Chat(ctx, c.ID)
				t.Fatal("no prompt", saved.StatusReason)
			}
			f.release <- false
			saved := waitStatus(t, s, c.ID, storage.Idle)
			if err = s.quiesce(ctx, c.ID); err != nil {
				t.Fatal(err)
			}
			if (saved.ImageDigest == testImage) != (mode == "default") || (builds == 1) != (mode == "default") || f.prompts.Load() != 1 {
				t.Fatal(saved.ImageDigest, builds, f.prompts.Load())
			}
			if err = s.RetryPreparation(ctx, c.ID, p.Attempt, false); !errors.Is(err, storage.ErrStale) {
				t.Fatal(err)
			}
			messages, err := s.Store.Messages(ctx, c.ID)
			if err != nil || len(messages) == 0 || messages[0].ID != p.MessageID {
				t.Fatal(err)
			}
		})
	}
}
