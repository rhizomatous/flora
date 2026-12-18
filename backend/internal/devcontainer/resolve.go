package devcontainer

import (
	"context"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/distribution/reference"
	"github.com/rhizomatous/flora/backend/internal/preparation"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

const buildTimeout = 10 * time.Minute

var ErrLowDiskSpace = errors.New("Devcontainer builds need at least 2 GiB free. Free up space on the Docker host and retry.")

type Resolver struct {
	HoldImages func() func()
	Trusted    map[string]bool
	Head       func(ctx context.Context, repo, branch string) (string, error)
	Read       func(ctx context.Context, repo, commit string) ([]byte, error)
	Archive    func(ctx context.Context, repo, commit string) (io.ReadCloser, error)
	Build      func(ctx context.Context, src Source, archive func() (io.ReadCloser, error)) (string, error)
}

type Image struct {
	ID, Commit, PostCreateCommand string
}

// Source describes the trusted revision to build. Base is set only when
// the image and config fully describe the repository's build inputs.
type Source struct {
	Repo, Commit string
	Config       []byte
	Base         reference.Named
}

// Available checks for a file without downloading the archive or starting a build.
// A malformed file still offers the user a choice to skip the build.
func (r *Resolver) Available(ctx context.Context, repos []storage.Repository, branches map[string]string) (bool, error) {
	src, err := r.discover(ctx, repos, branches)
	return src != nil, err
}

// Only the installation can trust a branch, and only a single core repository
// can supply a devcontainer. Extra repositories cannot select the image.
func (r *Resolver) discover(ctx context.Context, repos []storage.Repository, branches map[string]string) (*Source, error) {
	var core *storage.Repository
	for i := range repos {
		if repos[i].Role == "core" {
			if core != nil {
				return nil, nil
			}
			core = &repos[i]
		}
	}
	if core == nil || core.URL != "https://github.com/"+core.Name+".git" {
		return nil, nil
	}
	branch := core.BaseBranch
	if override, ok := branches[core.Name]; ok {
		branch = override
	}
	if !r.Trusted[core.Name+"@"+branch] {
		return nil, nil
	}
	preparation.Report(ctx, "Checking devcontainer", "")
	sha, err := r.Head(ctx, core.Name, branch)
	if err != nil {
		return nil, errors.New("Could not resolve the devcontainer branch. Check GitHub access and try again.")
	}
	data, err := r.Read(ctx, core.Name, sha)
	if err != nil {
		return nil, errors.New("Could not check the repository for a devcontainer. Check GitHub access and try again.")
	}
	if data == nil {
		return nil, nil
	}
	return &Source{Repo: core.Name, Commit: sha, Config: data}, nil
}

// Resolve checks trust and resolves the current commit again at build time.
// The picker result never authorizes a build or supplies its source.
func (r *Resolver) Resolve(ctx context.Context, repos []storage.Repository, branches map[string]string) (Image, error) {
	src, err := r.discover(ctx, repos, branches)
	if err != nil || src == nil {
		return Image{}, err
	}
	var command string
	src.Base, command, err = checkConfig(src.Config)
	if err != nil {
		return Image{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, buildTimeout)
	defer cancel()
	id, err := r.Build(ctx, *src, func() (io.ReadCloser, error) {
		preparation.Report(ctx, "Downloading repository", "")
		return r.Archive(ctx, src.Repo, src.Commit)
	})
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return Image{}, fmt.Errorf("The devcontainer build timed out after %d minutes.", buildTimeout/time.Minute)
	}
	if errors.Is(err, ErrLowDiskSpace) {
		return Image{}, ErrLowDiskSpace
	}
	if err != nil || id == "" {
		return Image{}, errors.New("Could not build the devcontainer agent. Check the repository configuration, GitHub access, Docker and registry access.")
	}
	return Image{ID: id, Commit: src.Commit, PostCreateCommand: command}, nil
}
