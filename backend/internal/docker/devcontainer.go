package docker

import (
	"compress/gzip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/distribution/reference"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/api/types/mount"
	"github.com/moby/moby/client"
	"github.com/rhizomatous/flora/agent"
	"github.com/rhizomatous/flora/backend/internal/devcontainer"
	"github.com/rhizomatous/flora/backend/internal/preparation"
)

// Tag each build separately so a changed base or agent never displaces
// the tag keeping an older chat's image alive.
func devcontainerKey(src devcontainer.Source) imageKey {
	key := imageKey{inputs: "repo:" + src.Repo + "@" + src.Commit, revision: src.Commit, outputTag: "flora-devcontainer:" + rand.Text()}
	if src.Base != nil {
		key.inputs = fmt.Sprintf("image:%s@%x", src.Repo, sha256.Sum256(src.Config))
		if _, pinned := src.Base.(reference.Digested); !pinned {
			key.tag = reference.FamiliarString(src.Base)
		}
	}
	return key
}

// BuildDevcontainer accepts only administrator-trusted revisions. The helper
// controls the Docker daemon. It receives an archive, never GitHub access,
// chat credentials, a host checkout, or the service process's environment.
func (c *Client) BuildDevcontainer(ctx context.Context, src devcontainer.Source, archive func() (io.ReadCloser, error)) (string, error) {
	key := devcontainerKey(src)
	return c.cachedImage(ctx, key, func() (string, error) {
		helper, err := c.cachedImage(ctx, imageKey{inputs: "builder"}, func() (string, error) {
			preparation.Report(ctx, "Preparing builder", "")
			input, err := agent.BuilderContext()
			if err != nil {
				return "", err
			}
			return c.buildImage(ctx, input, "flora-devcontainer-builder:local", nil)
		})
		if err != nil {
			return "", err
		}
		// Each build owns its intermediate tag, including during cancellation.
		base := "localhost/flora-build:" + rand.Text()
		defer func() {
			cleanup, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			_, _ = c.sdk.ImageRemove(cleanup, base, client.ImageRemoveOptions{})
		}()
		if err := c.runBuilder(ctx, helper, base, src.Config, archive); err != nil {
			return "", err
		}
		preparation.Report(ctx, "Installing Flora", "")
		return c.buildAgent(ctx, base, key.outputTag)
	})
}

const builderScript = `set -eu
file=.devcontainer/devcontainer.json
if [ ! -f "$file" ]; then file=.devcontainer.json; fi
printf '%s  %s\n' "$1" "$file" | sha256sum -c -
exec env -i HOME=/root PATH=/usr/local/bin:/usr/bin:/bin DOCKER_BUILDKIT=1 \
  node /opt/devcontainer/devcontainer.js build --workspace-folder /workspace \
  --config "/workspace/$file" --oci-auth-hardening --image-name "$2"`

// The CLI runs in a disposable container, separate from both the Dockerfile
// build and the chat. Bound its lifetime even if the Flora process exits.
func (c *Client) runBuilder(ctx context.Context, helper, base string, config []byte, archive func() (io.ReadCloser, error)) error {
	pids := int64(256)
	result, err := c.sdk.ContainerCreate(ctx, client.ContainerCreateOptions{
		Config: &container.Config{
			Image: helper, Entrypoint: []string{"sleep", "660"}, WorkingDir: "/workspace",
			Labels: map[string]string{"flora.devcontainer-builder": "true"},
		},
		HostConfig: &container.HostConfig{
			AutoRemove: true,
			Mounts:     []mount.Mount{{Type: mount.TypeBind, Source: c.socketPath, Target: DefaultSocket}},
			Resources:  container.Resources{Memory: 1 << 30, PidsLimit: &pids},
		},
	})
	if err != nil {
		return err
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = c.ContainerRemove(cleanup, result.ID, true)
	}()
	if err := c.ContainerStart(ctx, result.ID); err != nil {
		return err
	}
	if err := c.unpack(ctx, result.ID, archive); err != nil {
		return err
	}
	// An archive can omit files via export-ignore or expand placeholders.
	// Require the CLI to read the exact configuration checked by Flora.
	diagnostic := buildTail{ctx: ctx, stage: "Building devcontainer"}
	preparation.Report(ctx, diagnostic.stage, "")
	exit, err := c.Exec(ctx, result.ID, "0", []string{"sh", "-c", builderScript, "sh", fmt.Sprintf("%x", sha256.Sum256(config)), base}, nil, io.Discard, &diagnostic)
	if err != nil {
		return err
	}
	diagnostic.flush()
	if exit != 0 {
		return &BuildError{Detail: fmt.Sprintf("devcontainer build exited with status %d: %s", exit, diagnostic.data)}
	}
	return nil
}

// Publish bounded snapshots at most once a second, plus the final output.
// The caller redacts the tail before it reaches storage.
type buildTail struct {
	ctx   context.Context
	stage string
	data  []byte
	last  time.Time
}

func (b *buildTail) Write(p []byte) (int, error) {
	tail := append(b.data, p...)
	b.data = tail[max(0, len(tail)-16384):]
	if time.Since(b.last) >= time.Second {
		b.flush()
	}
	return len(p), nil
}
func (b *buildTail) flush() {
	if len(b.data) > 0 {
		preparation.Report(b.ctx, b.stage, string(b.data))
		b.last = time.Now()
	}
}

// Stream GitHub's tarball directly into the helper. No archive entries are
// extracted by the host, and the decompressed snapshot is limited to 512 MiB.
func (c *Client) unpack(ctx context.Context, id string, open func() (io.ReadCloser, error)) error {
	body, err := open()
	if err != nil {
		return err
	}
	defer body.Close()
	gz, err := gzip.NewReader(body)
	if err != nil {
		return err
	}
	defer gz.Close()
	src := &io.LimitedReader{R: gz, N: (512 << 20) + 1}
	exit, err := c.Exec(ctx, id, "0", []string{"tar", "-x", "--ignore-zeros", "--no-same-owner", "--no-same-permissions", "--strip-components=1", "-f", "-"}, src, io.Discard, io.Discard)
	if err != nil {
		return err
	}
	if exit != 0 || src.N == 0 {
		return errors.New("invalid or oversized repository archive")
	}
	return nil
}
