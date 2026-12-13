package docker

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"regexp"

	"github.com/moby/buildkit/session"
	"github.com/moby/moby/api/types/build"
	"github.com/moby/moby/client"
	"github.com/rhizomatous/flora/agent"
	"github.com/rhizomatous/flora/backend/internal/preparation"
)

var imageIDPattern = regexp.MustCompile(`^sha256:[0-9a-f]{64}$`)

// BuildError keeps Docker's diagnostic available to integration tests.
// Daemon messages may contain private details and must stay out of chat errors.
type BuildError struct {
	Detail string
}

func (*BuildError) Error() string { return "agent image build failed" }

type imageKey struct {
	inputs   string
	tag      string
	revision string
}

type agentImage struct {
	slot     chan struct{}
	id       string
	baseID   string
	revision string
}

// Cache only immutable Docker IDs. For a mutable input, a failed inspection
// limits reuse to the original revision instead of failing a normal build.
func (c *Client) localImageID(ctx context.Context, ref string) string {
	img, err := c.ImageInspect(ctx, ref)
	if err != nil || !imageIDPattern.MatchString(img.ID) {
		return ""
	}
	return img.ID
}

// Serialize builds for matching inputs. Check both the local base tag and
// the finished image under the lock, since either can change while waiting.
func (c *Client) cachedImage(ctx context.Context, key imageKey, build func() (string, error)) (string, error) {
	entry, _ := c.agentImages.LoadOrStore(key.inputs, &agentImage{slot: make(chan struct{}, 1)})
	image := entry.(*agentImage)
	if err := ctx.Err(); err != nil {
		return "", err
	}
	select {
	case image.slot <- struct{}{}:
	default:
		preparation.Report(ctx, "Waiting for build", "")
		select {
		case image.slot <- struct{}{}:
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}
	defer func() { <-image.slot }()
	var baseID string
	reusable := true
	if key.tag != "" {
		baseID = c.localImageID(ctx, key.tag)
		if baseID == "" {
			reusable = image.revision == key.revision
		} else {
			reusable = image.baseID == baseID
		}
	}
	if image.id != "" && reusable {
		img, err := c.ImageInspect(ctx, image.id)
		if err == nil && img.ID == image.id {
			if key.revision != "" {
				preparation.Report(ctx, "Reusing devcontainer", "")
			}
			return image.id, nil
		}
		if err != nil && !IsNotFound(err) {
			return "", err
		}
	}
	id, err := build()
	if err != nil {
		return "", err
	}
	// A tag that moved during the build cannot identify the base used.
	if baseID != "" && c.localImageID(ctx, key.tag) != baseID {
		baseID = ""
	}
	image.id, image.baseID, image.revision = id, baseID, key.revision
	return id, nil
}

// BuildKit can ask for registry credentials even when pulling a public base.
// Open the session before submitting the build and leave its credential,
// filesystem and secret providers unregistered so pulls stay anonymous.
func (c *Client) buildSession(ctx context.Context) (*session.Session, error) {
	s, err := session.NewSession(ctx, "")
	if err != nil {
		return nil, err
	}
	ready := make(chan error, 1)
	go func() {
		err := s.Run(ctx, func(ctx context.Context, proto string, meta map[string][]string) (net.Conn, error) {
			conn, err := c.sdk.DialHijack(ctx, "/session", proto, meta)
			if err == nil {
				ready <- nil
			}
			return conn, err
		})
		if err != nil {
			ready <- err
		}
	}()
	if err := <-ready; err != nil {
		s.Close()
		return nil, fmt.Errorf("open BuildKit session: %w", err)
	}
	return s, nil
}

func (c *Client) buildAgent(ctx context.Context, base, key string) (string, error) {
	input, err := agent.BuildContext()
	if err != nil {
		return "", err
	}
	tag := fmt.Sprintf("flora-devcontainer:%x", sha256.Sum256([]byte(key)))
	return c.buildImage(ctx, input, tag, map[string]*string{"BASE_IMAGE": &base})
}

// Read the entire stream because build errors can follow a successful HTTP
// response. Only the builder's image ID can identify this particular result.
func (c *Client) buildImage(ctx context.Context, input io.Reader, tag string, args map[string]*string) (string, error) {
	s, err := c.buildSession(ctx)
	if err != nil {
		return "", err
	}
	defer s.Close()
	result, err := c.sdk.ImageBuild(ctx, input, client.ImageBuildOptions{
		SessionID: s.ID(),
		Version:   build.BuilderBuildKit,
		Remove:    true,
		// Keep the image out of Docker's dangling-image cleanup. Chat identity
		// always comes from the build result, never from this mutable tag.
		Tags:      []string{tag},
		BuildArgs: args,
	})
	if err != nil {
		return "", err
	}
	defer result.Body.Close()
	output := buildTail{ctx: ctx, stage: "Installing Flora"}
	if args == nil {
		output.stage = "Preparing builder"
	}
	defer output.flush()
	dec := json.NewDecoder(result.Body)
	var id string
	for {
		var event struct {
			Stream      string
			Error       string
			ErrorDetail json.RawMessage
			Aux         json.RawMessage
		}
		if err := dec.Decode(&event); err == io.EOF {
			break
		} else if err != nil {
			return "", err
		}
		if event.Stream != "" {
			_, _ = io.WriteString(&output, event.Stream)
		}
		if event.Error != "" || event.ErrorDetail != nil {
			var detail struct{ Message string }
			if json.Unmarshal(event.ErrorDetail, &detail) != nil || detail.Message == "" {
				detail.Message = event.Error
			}
			return "", &BuildError{Detail: detail.Message}
		}
		// BuildKit also sends progress records with opaque aux data.
		var image struct{ ID string }
		if json.Unmarshal(event.Aux, &image) == nil && image.ID != "" {
			id = image.ID
		}
	}
	if !imageIDPattern.MatchString(id) {
		return "", errors.New("agent image build returned no ID")
	}
	img, err := c.ImageInspect(ctx, id)
	if err != nil {
		return "", err
	}
	if !imageIDPattern.MatchString(img.ID) {
		return "", errors.New("invalid built agent ID")
	}
	return img.ID, nil
}
