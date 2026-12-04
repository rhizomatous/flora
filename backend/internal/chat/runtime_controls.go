package chat

import (
	"context"
	"errors"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func (s *Service) Runtime(ctx context.Context, id string) (provisioning.RuntimeState, error) {
	if _, err := s.Store.Chat(ctx, id); err != nil {
		return provisioning.RuntimeState{}, err
	}
	r := provisioning.RuntimeState{State: "unknown", ObservedAt: time.Now().UTC(), CollectionError: "This server does not support chat container status checks."}
	if p, ok := s.provisioner.(interface {
		Runtime(context.Context, string) (provisioning.RuntimeState, error)
	}); ok {
		var err error
		r, err = p.Runtime(ctx, id)
		if err != nil {
			return r, err
		}
	}
	if _, ok := s.wakes.Load(id); ok && (r.State == "running" || r.State == "stopped" || r.State == "failed") {
		r.State = "starting"
	}
	return r, nil
}

// Wake starts only the saved container, without creating a message or session.
// Stop cancels readiness before waiting for the operation lock. Cancellation
// leaves any uncertain Docker start for Stop to inspect and confirm.
func (s *Service) Wake(ctx context.Context, id string) error {
	wakeCtx, cancel := context.WithCancel(ctx)
	if _, loaded := s.wakes.LoadOrStore(id, cancel); loaded {
		cancel()
		return storage.ErrActive
	}
	defer s.wakes.Delete(id)
	defer cancel()
	unlock := s.lockOperation(id)
	defer unlock()
	if err := wakeCtx.Err(); err != nil {
		return err
	}

	c, err := s.Store.Chat(ctx, id)
	if err != nil {
		return err
	}
	if c.ActiveMessageID != "" || c.Status == storage.Working || c.Status == storage.Waiting {
		return storage.ErrActive
	}
	if s.provisioner == nil {
		return errors.New("chat runtime is not configured")
	}
	r, err := s.Runtime(ctx, id)
	if err != nil {
		return err
	}
	if r.State == "missing" {
		return &ControlError{Reason: "The saved container is missing. Restore it before waking this workspace."}
	}
	if r.State == "unknown" {
		return &ControlError{Reason: "Container state could not be verified. Refresh before waking this workspace."}
	}
	p, ok := s.provisioner.(interface {
		Wake(context.Context, string) (provisioning.Endpoint, error)
	})
	if !ok {
		return &ControlError{Reason: "Waking an existing container is unavailable from this runtime."}
	}
	if _, err = p.Wake(wakeCtx, id); err != nil {
		return err
	}
	return s.Store.Transition(ctx, id, "", storage.Idle, "Container awake")
}
