package storage

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestReferenceSubmissionUsesExistingMessageIdentity(t *testing.T) {
	ctx := context.Background()
	s, err := Open(ctx, t.TempDir())
	must(t, err)
	defer s.Close()
	p, err := s.CreateProject(ctx, "Project", Configuration{Repositories: []Repository{{Name: "owner/repo", URL: "https://github.com/owner/repo", BaseBranch: "main", Role: "core"}}})
	must(t, err)
	source, err := s.CreateChat(ctx, p.ID, "Source", image, "1")
	must(t, err)
	text := "See @" + source.ID + " twice @" + source.ID
	refs := []ContextReference{{Kind: "chat", Label: source.Title, ChatID: source.ID, Offsets: []int{4, strings.LastIndex(text, "@")}}, {Kind: "pr", Label: "#42", Repository: "owner/repo", Number: 42}}
	c, err := s.CreateChatRequestWithContext(ctx, p.ID, "References", image, "1", "create", text, nil, nil, refs)
	must(t, err)
	a, err := s.AcceptMessageWithContext(ctx, c.ID, "create", text, nil, refs)
	must(t, err)
	if !strings.Contains(string(a.Message.Payload), source.ID) || strings.Contains(string(a.Message.Payload), "content") {
		t.Fatal(string(a.Message.Payload))
	}
	again, err := s.AcceptMessageWithContext(ctx, c.ID, "create", text, nil, refs)
	must(t, err)
	if !again.Duplicate || again.Message.ID != a.Message.ID {
		t.Fatal("duplicate message")
	}
	changed := append([]ContextReference{}, refs...)
	changed[0].Offsets = []int{4}
	_, err = s.AcceptMessageWithContext(ctx, c.ID, "create", text, nil, changed)
	if !errors.Is(err, ErrConflict) {
		t.Fatalf("changed mention positions on retry: %v", err)
	}
	changed[0] = refs[0]
	changed[0].ChatID = "missing"
	_, err = s.AcceptMessageWithContext(ctx, c.ID, "create", text, nil, changed)
	if !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	retry, err := s.CreateChatRequestWithContext(ctx, p.ID, "References", image, "1", "create", text, nil, nil, refs)
	must(t, err)
	if retry.ID != c.ID {
		t.Fatal("duplicate chat")
	}
	_, err = s.CreateChatRequestWithContext(ctx, p.ID, "References", image, "1", "create", text, nil, nil, changed)
	if !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	_, err = s.CreateChatRequestWithContext(ctx, p.ID, "Files", image, "1", "new-file", "Review", nil, nil, []ContextReference{{Kind: "file", Label: "task", Repository: "owner/repo", Path: "task.txt"}})
	if err == nil {
		t.Fatal("new chat accepted unavailable file")
	}
	for _, offsets := range [][]int{{-1}, {len(text)}, {4, 4}, {10, 4}} {
		invalid := refs[0]
		invalid.Offsets = offsets
		_, err = s.CreateChatRequestWithContext(ctx, p.ID, "Invalid", image, "1", "invalid", text, nil, nil, []ContextReference{invalid})
		if !errors.Is(err, ErrInvalid) {
			t.Fatalf("offsets %v: %v", offsets, err)
		}
	}
	var payload map[string]any
	must(t, json.Unmarshal(a.Message.Payload, &payload))
	if _, ok := payload["references"]; !ok {
		t.Fatal("missing reference metadata")
	}
}
