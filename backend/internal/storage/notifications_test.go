package storage

import (
	"encoding/json"
	"fmt"
	"testing"
)

func TestNotificationsRecordAttentionOnceAndSkipRetries(t *testing.T) {
	s := openTest(t, t.TempDir())
	_, c := fixture(t, s)
	_, cursor, err := s.Notifications(ctx, nil)
	must(t, err)
	a, err := s.AcceptMessage(ctx, c.ID, "question", "work")
	must(t, err)
	must(t, s.Transition(ctx, c.ID, a.Message.ID, Waiting, "Waiting for the model provider to retry"))
	events, _, err := s.Notifications(ctx, &cursor)
	must(t, err)
	if len(events) != 0 {
		t.Fatal("provider retry produced notification")
	}
	question := json.RawMessage(`{"properties":{"id":"question-1","sessionID":"session-1","questions":[{"question":"private question"}]}}`)
	must(t, s.AppendActivity(ctx, c.ID, "stream-1", "runtime.question.asked", question))
	must(t, s.AppendActivity(ctx, c.ID, "stream-2", "runtime.question.asked", question))
	must(t, s.AppendActivity(ctx, c.ID, "poll", "question.snapshot", json.RawMessage(`{"questions":[{"id":"question-1"},{"id":"question-2"}]}`)))
	must(t, s.AppendActivity(ctx, c.ID, "approval", "runtime.permission.asked", json.RawMessage(`{"properties":{"id":"approval-1"}}`)))
	must(t, s.Transition(ctx, c.ID, a.Message.ID, Failed, "Runtime unavailable"))
	must(t, s.Transition(ctx, c.ID, "", Failed, "Still unavailable"))
	events, next, err := s.Notifications(ctx, &cursor)
	must(t, err)
	want := []string{"notification.question", "notification.question", "notification.approval", "turn.failed"}
	if len(events) != len(want) {
		t.Fatalf("got %d notifications, want %d", len(events), len(want))
	}
	for i, event := range events {
		if event.Kind != want[i] || string(event.Payload) != "{}" {
			t.Fatalf("unexpected notification: %+v", event)
		}
	}
	replay, repeated, err := s.Notifications(ctx, &cursor)
	must(t, err)
	if len(replay) != len(events) || repeated != next {
		t.Fatal("retry changed notification identities")
	}
	events, _, err = s.Notifications(ctx, &next)
	must(t, err)
	if len(events) != 0 {
		t.Fatal("cursor repeated notifications")
	}
	events, _, err = s.Notifications(ctx, nil)
	must(t, err)
	if len(events) != 0 {
		t.Fatal("fresh page replayed notifications")
	}
	completions, _, err := s.Completions(ctx, &cursor)
	must(t, err)
	if len(completions) != 0 {
		t.Fatal("attention event reported as successful completion")
	}
}

func TestNotificationFeedPagesMixedEvents(t *testing.T) {
	s := openTest(t, t.TempDir())
	_, c := fixture(t, s)
	_, cursor, err := s.Notifications(ctx, nil)
	must(t, err)
	for i := range 103 {
		payload := json.RawMessage(fmt.Sprintf(`{"properties":{"id":"question-%d"}}`, i))
		must(t, s.AppendActivity(ctx, c.ID, fmt.Sprint(i), "runtime.question.asked", payload))
	}
	first, cursor, err := s.Notifications(ctx, &cursor)
	must(t, err)
	second, _, err := s.Notifications(ctx, &cursor)
	must(t, err)
	if len(first) != 100 || len(second) != 3 || first[99].Sequence >= second[0].Sequence {
		t.Fatal("pagination skipped or repeated attention events")
	}
}
