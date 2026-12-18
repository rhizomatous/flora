package chat

import (
	"context"
	"errors"
	"regexp"
	"strings"

	"github.com/rhizomatous/flora/backend/internal/preparation"
	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/redaction"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

// Strip terminal styling and signed URL parameters before saving CLI output.
var terminalEscape = regexp.MustCompile("\x1b\\[[0-9;?]*[ -/]*[@-~]")
var urlQuery = regexp.MustCompile(`(https?://[^\s?]+)\?\S+`)

// The CLI repeats the full command (including build arguments) and appends
// a Node stack after Docker has printed the failing line and exit status.
var buildInvocation = regexp.MustCompile(`(?m)^(\[[^\n]*?\] )?Start: Run: docker build(x build)? [^\n]*\n?`)

func (s *Service) progressContext(ctx context.Context, chatID string, p *storage.Preparation) context.Context {
	var secrets []string
	return preparation.WithReporter(ctx, func(stage, output string) {
		n := len(p.Steps)
		if n == 0 || p.Steps[n-1].Label != stage {
			p.Steps = append(p.Steps, storage.PreparationStep{Label: stage})
		}
		if output != "" {
			if secrets == nil {
				secrets = redaction.Values(ctx, s.Store, chatID)
			}
			if stage == "Building devcontainer" {
				output, _, _ = strings.Cut(output, "\nError: Command failed: docker build")
				output = buildInvocation.ReplaceAllString(output, "")
			}
			output = terminalEscape.ReplaceAllString(output, "")
			output = redaction.Tail(output, 8192, secrets...)
			p.Steps[len(p.Steps)-1].Output = urlQuery.ReplaceAllString(output, "$1?[redacted]")
		}
		_ = s.Store.SavePreparation(ctx, chatID, p)
	})
}

func (s *Service) selectImage(ctx context.Context, c storage.Chat, p *storage.Preparation) error {
	digest, commit, command := c.ImageDigest, "", ""
	if s.Devcontainers != nil {
		// Protect the gap between a cache hit and the durable chat pin.
		if s.Devcontainers.HoldImages != nil {
			release := s.Devcontainers.HoldImages()
			defer release()
		}
		built, err := s.Devcontainers.Resolve(ctx, c.Configuration.Repositories, nil)
		if err != nil {
			return err
		}
		if built.ID != "" {
			digest, commit, command = provisioning.LocalImageDigest(built.ID), built.Commit, built.PostCreateCommand
		}
	}
	if c.Configuration.RequestedImage == storage.ImageDevcontainer && commit == "" {
		return errors.New("The devcontainer is no longer available on this branch.")
	}
	if err := s.Store.PinPreparedImage(ctx, c.ID, p.Attempt, digest, commit, command); err != nil {
		return errors.New("Could not save the environment image.")
	}
	return nil
}

func (s *Service) RetryPreparation(ctx context.Context, chatID, attempt string, useDefault bool) error {
	c, err := s.Store.Chat(ctx, chatID)
	if err != nil {
		return err
	}
	unlock := s.lockOperation(c.ID)
	defer unlock()
	c, err = s.Store.Chat(ctx, c.ID)
	if err != nil {
		return err
	}
	if c.ActiveMessageID != "" || c.SessionID != "" || s.provisioner == nil {
		return storage.ErrStale
	}
	if err = s.requireConnections(ctx); err != nil {
		return err
	}
	if err = s.quiesce(ctx, c.ID); err != nil {
		return err
	}
	threshold, err := s.Store.CompactionThreshold(ctx, c.ID, c.Execution)
	if err != nil {
		return err
	}
	m, err := s.Store.RetryPreparation(ctx, c.ID, attempt, useDefault)
	if err != nil {
		return err
	}
	s.launch(c.ID, m, true, threshold)
	return nil
}
