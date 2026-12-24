package storage

import (
	"strings"
	"testing"
)

func TestPreparationPinsImageBeforeCheckoutRetry(t *testing.T) {
	root := t.TempDir()
	s := openTest(t, root)
	project, _ := fixture(t, s)
	defaults := ChatImage{Digest: image, HarnessVersion: "1.2.27", Prepare: true, Discover: true}
	c, err := s.CreateChatRequestWithImage(ctx, project.ID, "Prepare", defaults, "req", "hello", nil, nil, nil, nil)
	must(t, err)
	a, err := s.AcceptMessage(ctx, c.ID, "req", "hello")
	must(t, err)
	p, err := s.Preparation(ctx, c.ID)
	must(t, err)
	commit := strings.Repeat("a", 40)
	digest := "local.invalid/flora-agent@sha256:" + strings.Repeat("b", 64)
	must(t, s.PinPreparedImage(ctx, c.ID, p.Attempt, digest, commit, "make deps"))
	must(t, s.BindRuntime(ctx, c.ID, "existing-machine", ""))
	must(t, s.Transition(ctx, c.ID, a.Message.ID, Failed, "Checkout failed"))
	must(t, s.Close())
	s = openTest(t, root)
	_, err = s.RetryPreparation(ctx, c.ID, p.Attempt, true)
	wantError(t, err, ErrStale)
	m, err := s.RetryPreparation(ctx, c.ID, p.Attempt, false)
	must(t, err)
	if m.ID != a.Message.ID {
		t.Fatal("retry created a second message")
	}
	wantError(t, s.SavePreparation(ctx, c.ID, p), ErrStale)
	next, err := s.Preparation(ctx, c.ID)
	must(t, err)
	wantError(t, s.PinPreparedImage(ctx, c.ID, next.Attempt, image, "", ""), ErrStale)
	saved, err := s.Chat(ctx, c.ID)
	must(t, err)
	if saved.PostCreateCommand != "make deps" || saved.ImagePending || saved.ImageDigest != digest || saved.Configuration.Repositories[0].BuildCommit != commit || next.CanDefault {
		t.Fatal("retry changed image or checkout revision")
	}
}
