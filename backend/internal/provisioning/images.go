package provisioning

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/distribution/reference"
	"github.com/rhizomatous/flora/backend/internal/docker"
)

func pinnedImage(digest string) bool {
	name, hash, pinned := strings.Cut(digest, "@sha256:")
	if !pinned || name == "" || !hexHash(hash) {
		return false
	}
	_, err := reference.ParseNormalizedNamed(digest)
	return err == nil
}

// Local builds have a Docker content ID but may have no registry manifest.
// Reserve a non-routable name so the saved identity survives tag changes and
// never causes a registry pull, even after the installation default changes.
const localImagePrefix = "local.invalid/flora-agent@"

// LocalImageDigest encodes the ID returned by Docker ImageInspect for storage
// in the same immutable name@sha256 field as a registry image.
func LocalImageDigest(id string) string {
	return localImagePrefix + id
}

// resolveImage returns an immutable Docker ID for creation and ownership checks.
// Only the installation default can use its configured local tag and ID.
// Endpoint and usage lookups must never cause a registry pull.
func (m *Manager) resolveImage(ctx context.Context, digest string, allowPull bool) (string, error) {
	if !pinnedImage(digest) {
		return "", errors.New("provisioning: missing or invalid pinned agent image")
	}
	ref, expected := digest, ""
	if digest == m.cfg.ImageDigest {
		ref, expected = m.cfg.ImageRef, m.cfg.ImageID
	}
	if id, local := strings.CutPrefix(digest, localImagePrefix); local {
		if expected != "" && expected != id {
			return "", errors.New("provisioning: local agent image conflicts with configured image ID")
		}
		ref, expected = id, id
	}
	img, err := m.engine.ImageInspect(ctx, ref)
	if docker.IsNotFound(err) && allowPull {
		if ref != digest {
			return "", fmt.Errorf("provisioning: image %q is not present locally; refusing to pull a mutable tag or local ID", ref)
		}
		if err := m.engine.ImagePull(ctx, digest); err != nil {
			return "", &DependencyError{"Agent image pull failed. Check registry access, host networking, disk space and the pinned image reference."}
		}
		img, err = m.engine.ImageInspect(ctx, digest)
	}
	if err != nil {
		return "", &DependencyError{"Cannot inspect the agent image. Check Docker, socket permissions and the saved image reference."}
	}
	if expected != "" && img.ID != expected {
		return "", fmt.Errorf("provisioning: local image %q has ID %s, expected %s; rebuild or repin the image", ref, img.ID, expected)
	}
	return img.ID, nil
}
