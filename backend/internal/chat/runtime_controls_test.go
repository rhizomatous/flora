package chat

import (
	"context"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type runtimeProvisioner struct{ *controlledProvisioner }

func (p *runtimeProvisioner) Runtime(context.Context, string) (provisioning.RuntimeState, error) {
	return provisioning.RuntimeState{State: "running"}, nil
}
func (p *runtimeProvisioner) Wake(ctx context.Context, id string) (provisioning.Endpoint, error) {
	return p.Start(ctx, id)
}
func idleRuntimeChat(t *testing.T) (*Service, *runtimeProvisioner, storage.Chat) {
	t.Helper()
	f := newFixture(t)
	s, base, project := testService(t, f)
	p := &runtimeProvisioner{&controlledProvisioner{testProvisioner: base}}
	s.provisioner = p
	image, harness := p.Identity()
	c, err := s.Store.CreateChat(context.Background(), project.ID, "Runtime", image, harness)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Store.Transition(context.Background(), c.ID, "", storage.Idle, "Ready"); err != nil {
		t.Fatal(err)
	}
	return s, p, c
}
func TestIdleRuntimeRemainsRunning(t *testing.T) {
	ctx := context.Background()
	s, p, _ := idleRuntimeChat(t)
	for _, service := range []*Service{s, New(ctx, s.Store, p)} {
		if err := service.EnforceTimeouts(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if p.stops.Load() != 0 {
		t.Fatal("idle runtime stopped")
	}
}

func TestWakeWithoutModelTurnAndCancelWake(t *testing.T) {
	ctx := context.Background()
	s, p, c := idleRuntimeChat(t)
	before, err := s.Store.Messages(ctx, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Wake(ctx, c.ID); err != nil {
		t.Fatal(err)
	}
	after, err := s.Store.Messages(ctx, c.ID)
	if err != nil || len(before) != len(after) {
		t.Fatal("wake submitted a message")
	}
	p.starting = make(chan struct{})
	p.canceled = make(chan struct{})
	done := make(chan error, 1)
	go func() { done <- s.Wake(ctx, c.ID) }()
	select {
	case <-p.starting:
	case <-time.After(time.Second):
		t.Fatal("wake did not start")
	}
	if err := s.Stop(ctx, c.ID); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err == nil {
		t.Fatal("wake not canceled")
	}
	if p.stops.Load() != 1 {
		t.Fatal("stop not confirmed")
	}
}
