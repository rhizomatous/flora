package devcontainer

import (
	"context"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/rhizomatous/flora/backend/internal/preparation"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

const buildTimeout = 10 * time.Minute

type Resolver struct {
	Trusted map[string]bool
	Head    func(ctx context.Context, repo, branch string) (string, error)
	Read    func(ctx context.Context, repo, commit string) ([]byte, error)
	Archive func(ctx context.Context, repo, commit string) (io.ReadCloser, error)
	Build   func(ctx context.Context, key string, config []byte, archive func() (io.ReadCloser, error)) (string, error)
}

type Image struct {
	ID, Commit string
}

// Resolve checks the effective branch before reading any repository files.
// Trust is local to the installation and never comes from a chat request.
// A single core repository owns the image. Extra repositories cannot select it.
func (r *Resolver) Resolve(ctx context.Context, repos []storage.Repository, branches map[string]string) (Image, error) {
	var core *storage.Repository
	for i := range repos {
		if repos[i].Role == "core" {
			if core != nil {
				return Image{}, nil
			}
			core = &repos[i]
		}
	}
	if core == nil || core.URL != "https://github.com/"+core.Name+".git" {
		return Image{}, nil
	}
	branch := core.BaseBranch
	if override, ok := branches[core.Name]; ok {
		branch = override
	}
	if !r.Trusted[core.Name+"@"+branch] {
		return Image{}, nil
	}
	preparation.Report(ctx, "Checking devcontainer", "")
	sha, err := r.Head(ctx, core.Name, branch)
	if err != nil {
		return Image{}, errors.New("Could not resolve the devcontainer branch. Check GitHub access and try again.")
	}
	data, err := r.Read(ctx, core.Name, sha)
	if err != nil {
		return Image{}, errors.New("Could not check the repository for a devcontainer. Check GitHub access and try again.")
	}
	if data == nil {
		return Image{}, nil
	}
	if err := checkConfig(data); err != nil {
		return Image{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, buildTimeout)
	defer cancel()
	id, err := r.Build(ctx, core.Name+"@"+sha, data, func() (io.ReadCloser, error) {
		preparation.Report(ctx, "Downloading repository", "")
		return r.Archive(ctx, core.Name, sha)
	})
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return Image{}, fmt.Errorf("The devcontainer build timed out after %d minutes.", buildTimeout/time.Minute)
	}
	if err != nil || id == "" {
		return Image{}, errors.New("Could not build the devcontainer agent. Check the repository configuration, GitHub access, Docker and registry access.")
	}
	return Image{ID: id, Commit: sha}, nil
}
