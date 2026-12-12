package devcontainer

import (
	"context"
	"errors"
	"time"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

type Resolver struct {
	Read  func(ctx context.Context, repo, branch string) ([]byte, error)
	Build func(ctx context.Context, base string) (string, error)
}

// Resolve returns a local image ID or an empty string to use Flora's default.
// A single core repository owns the environment. Extra repositories cannot
// select the image, and multiple core repositories have no implicit priority.
func (r *Resolver) Resolve(ctx context.Context, repos []storage.Repository, branches map[string]string) (string, error) {
	var core *storage.Repository
	for i := range repos {
		if repos[i].Role == "core" {
			if core != nil {
				return "", nil
			}
			core = &repos[i]
		}
	}
	if core == nil {
		return "", nil
	}
	branch := core.BaseBranch
	if override, ok := branches[core.Name]; ok {
		branch = override
	}
	data, err := r.Read(ctx, core.URL, branch)
	if err != nil {
		return "", errors.New("Could not check the repository for a devcontainer. Check GitHub access and try again.")
	}
	base := Base(data)
	if base == "" {
		return "", nil
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	id, err := r.Build(ctx, base)
	if err != nil || id == "" {
		return "", errors.New("Could not build the devcontainer agent. Check Docker BuildKit, registry access and available disk space.")
	}
	return id, nil
}
