package storage

import (
	"strings"
	"testing"
)

func TestPromptIdentitySurvivesRestart(t *testing.T) {
	root := t.TempDir()
	s := openTest(t, root)
	p, _ := fixture(t, s)
	c, err := s.CreateChat(ctx, p.ID, "Prompt", image, "2.5.1")
	must(t, err)
	first, err := s.AcceptMessage(ctx, c.ID, "first", "same")
	must(t, err)
	id := first.Message.PromptID()
	if !strings.HasPrefix(id, "msg_") || len(id) != 30 || first.Message.RuntimeMessageID != "" {
		t.Fatal(first.Message)
	}
	must(t, s.Close())
	s = openTest(t, root)
	defer s.Close()
	retry, err := s.AcceptMessage(ctx, c.ID, "first", "same")
	must(t, err)
	if !retry.Duplicate || retry.Message.PromptID() != id {
		t.Fatal(retry)
	}
	must(t, s.CompleteTurn(ctx, c.ID, first.Message.ID, "Done"))
	second, err := s.AcceptMessage(ctx, c.ID, "second", "same")
	must(t, err)
	if second.Message.PromptID() == id || second.Message.PromptID() == "" {
		t.Fatal(second)
	}
}

func TestRetryPreparationAssignsMissingPromptID(t *testing.T) {
	s := openTest(t, t.TempDir())
	defer s.Close()
	project, _ := fixture(t, s)
	defaults := ChatImage{Digest: image, HarnessVersion: "2.5.1", Prepare: true}
	c, err := s.CreateChatRequestWithImage(ctx, project.ID, "Prepare", defaults, "req", "hello", nil, nil, nil, nil)
	must(t, err)
	a, err := s.AcceptMessage(ctx, c.ID, "req", "hello")
	must(t, err)
	p, err := s.Preparation(ctx, c.ID)
	must(t, err)
	must(t, s.Transition(ctx, c.ID, a.Message.ID, Failed, "Checkout failed"))
	_, err = s.db.ExecContext(ctx, "UPDATE messages SET payload=json_remove(payload,'$.promptID') WHERE id=?", a.Message.ID)
	must(t, err)
	m, err := s.RetryPreparation(ctx, c.ID, p.Attempt, false)
	must(t, err)
	retry, err := s.AcceptMessage(ctx, c.ID, "req", "hello")
	must(t, err)
	if m.PromptID() == "" || m.PromptID() != retry.Message.PromptID() {
		t.Fatal(m, retry)
	}
}
