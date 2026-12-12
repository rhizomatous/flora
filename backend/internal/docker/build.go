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
)

var imageIDPattern = regexp.MustCompile(`^sha256:[0-9a-f]{64}$`)

// BuildError keeps Docker's diagnostic available to integration tests.
// Daemon messages may contain private details and must stay out of chat errors.
type BuildError struct {
	Detail string
}

func (*BuildError) Error() string { return "agent image build failed" }

type agentImage struct {
	slot chan struct{}
	id   string
}

// BuildAgent shares a build across chats using the same trusted base. The
// embedded context is fixed for this process. Check the cached ID against
// Docker in case the operator pruned the image between chats.
func (c *Client) BuildAgent(ctx context.Context, base string) (string, error) {
	entry, _ := c.agentImages.LoadOrStore(base, &agentImage{slot: make(chan struct{}, 1)})
	image := entry.(*agentImage)
	select {
	case image.slot <- struct{}{}:
		defer func() { <-image.slot }()
	case <-ctx.Done():
		return "", ctx.Err()
	}
	if image.id != "" {
		img, err := c.ImageInspect(ctx, image.id)
		if err == nil && img.ID == image.id {
			return image.id, nil
		}
		if err != nil && !IsNotFound(err) {
			return "", err
		}
	}
	id, err := c.buildAgent(ctx, base)
	if err != nil {
		return "", err
	}
	image.id = id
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

// Read the entire stream because build errors can follow a successful HTTP
// response. Only the builder's image ID can identify this particular result.
func (c *Client) buildAgent(ctx context.Context, base string) (string, error) {
	input, err := agent.BuildContext()
	if err != nil {
		return "", err
	}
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
		Tags:      []string{fmt.Sprintf("flora-devcontainer:%x", sha256.Sum256([]byte(base)))},
		BuildArgs: map[string]*string{"BASE_IMAGE": &base},
	})
	if err != nil {
		return "", err
	}
	defer result.Body.Close()
	dec := json.NewDecoder(result.Body)
	var id string
	for {
		var event struct {
			Error       string
			ErrorDetail json.RawMessage
			Aux         json.RawMessage
		}
		if err := dec.Decode(&event); err == io.EOF {
			break
		} else if err != nil {
			return "", err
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
