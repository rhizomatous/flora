package storage

import (
	"errors"
	"testing"
	"time"
)

func TestFollowUpLifecycle(t *testing.T) {
	ctx := t.Context()
	s := openTest(t, t.TempDir())
	_, c := fixture(t, s)
	now := instant(t, "2027-01-12T15:00:00Z")
	input := FollowUpRequest{Delay: "2h", Instructions: "Check PR #123"}
	msg, err := s.AcceptMessage(WithBrowserZone(ctx, "America/New_York"), c.ID, "user", "Check later")
	must(t, err)
	a, err := s.ScheduleFollowUp(ctx, c.ID, input, now)
	must(t, err)
	due := instant(t, a.NextRun)
	if !due.Equal(now.Add(2*time.Hour)) || a.SourceMessageID != msg.Message.ID {
		t.Fatal(a)
	}
	if _, _, _, err := s.ClaimAutomation(ctx, a.ID, "manual", now, false); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
	claim := func(at time.Time, want bool) AutomationRun {
		t.Helper()
		_, r, ok, err := s.ClaimAutomation(ctx, a.ID, "", at, true)
		must(t, err)
		if ok != want {
			t.Fatalf("claimed %t, run %+v", ok, r)
		}
		return r
	}
	claim(due, false)
	must(t, s.Transition(ctx, c.ID, msg.Message.ID, Waiting, "question"))
	claim(due, false)
	must(t, s.Transition(ctx, c.ID, msg.Message.ID, Idle, "done"))
	claim(due.Add(-time.Second), false)
	r := claim(due.Add(time.Minute), true)
	claim(due.Add(time.Minute), false)
	if _, err := s.EditFollowUp(ctx, a.ID, a.Revision, true, "", "", now); !errors.Is(err, ErrStale) {
		t.Fatal(err)
	}
	accepted, err := s.AcceptMessage(ctx, c.ID, r.ID, a.Instructions)
	must(t, err)
	if _, err := s.ScheduleFollowUp(ctx, c.ID, input, now); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	must(t, s.RecoverAutomationRuns(ctx))
	history, err := s.ChatAutomationRuns(ctx, c.ID)
	must(t, err)
	if len(history) != 1 || history[0].MessageID != accepted.Message.ID || history[0].StartedAt == "" {
		t.Fatal(history)
	}
}

func TestFollowUpMissAndEdit(t *testing.T) {
	ctx := t.Context()
	s := openTest(t, t.TempDir())
	_, c := fixture(t, s)
	now := instant(t, "2027-01-12T15:00:00Z")
	_, err := s.AcceptMessage(WithBrowserZone(ctx, "America/New_York"), c.ID, "user", "Check later")
	must(t, err)
	in := FollowUpRequest{At: "2027-01-12T12:00", Instructions: "Check PR #123"}
	a, err := s.ScheduleFollowUp(ctx, c.ID, in, now)
	must(t, err)
	if a.NextRun != "2027-01-12T17:00:00Z" {
		t.Fatal(a)
	}
	later := now.Add(4 * time.Hour)
	_, r, ok, err := s.ClaimAutomation(ctx, a.ID, "", later, true)
	must(t, err)
	if ok || r.Status != "missed" || r.ChatID != c.ID {
		t.Fatal(r)
	}
	edited, err := s.EditFollowUp(ctx, a.ID, 2, false, "2027-01-12T16:00", "America/New_York", later)
	must(t, err)
	if !edited.Enabled || edited.NextRun != "2027-01-12T21:00:00Z" {
		t.Fatal(edited)
	}
	_, err = s.EditFollowUp(ctx, a.ID, edited.Revision, true, "", "", later)
	must(t, err)
	if _, err = s.ScheduleFollowUp(ctx, c.ID, in, later); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	if _, _, ok, err = s.ClaimAutomation(ctx, a.ID, "", later.Add(2*time.Hour), true); err != nil || ok {
		t.Fatal(ok, err)
	}
}

func TestFollowUpClock(t *testing.T) {
	now := instant(t, "2026-01-01T00:00:00Z")
	for _, at := range []string{"2026-03-08T02:30", "2026-11-01T01:30", "2026-11-01T01:30:00-06:00", "2025-12-01T12:00"} {
		if _, err := (FollowUpRequest{At: at, TimeZone: "America/New_York"}).due(now); err == nil {
			t.Fatal(at)
		}
	}
	for _, offset := range []string{"-04:00", "-05:00"} {
		_, err := (FollowUpRequest{At: "2026-11-01T01:30:00" + offset, TimeZone: "America/New_York"}).due(now)
		must(t, err)
	}
}

func TestFollowUpClaimCompetesWithEditsAndRecovers(t *testing.T) {
	ctx := t.Context()
	s := openTest(t, t.TempDir())
	_, c := fixture(t, s)
	now := instant(t, "2027-01-12T15:00:00Z")
	msg, err := s.AcceptMessage(WithBrowserZone(ctx, "UTC"), c.ID, "user", "Check later")
	must(t, err)
	var items []Automation
	for _, task := range []string{"Check CI", "Check reviews", "Check deployment"} {
		a, err := s.ScheduleFollowUp(ctx, c.ID, FollowUpRequest{Delay: "1h", Instructions: task}, now)
		must(t, err)
		items = append(items, a)
	}
	must(t, s.Transition(ctx, c.ID, msg.Message.ID, Idle, "done"))
	due := now.Add(time.Hour)
	for i, a := range items {
		edited := make(chan error, 1)
		if i < 2 {
			go func() {
				_, err := s.EditFollowUp(ctx, a.ID, a.Revision, i == 0, "2027-01-12T18:00", "UTC", due)
				edited <- err
			}()
		}
		_, _, claimed, err := s.ClaimAutomation(ctx, a.ID, "", due, true)
		must(t, err)
		if i < 2 {
			editErr := <-edited
			if claimed && !errors.Is(editErr, ErrStale) || !claimed && editErr != nil {
				t.Fatalf("claimed=%v edit=%v", claimed, editErr)
			}
		} else if !claimed {
			t.Fatal("missing claim")
		}
		must(t, s.RecoverAutomationRuns(ctx))
		if _, _, replayed, err := s.ClaimAutomation(ctx, a.ID, "", due, true); err != nil || replayed {
			t.Fatal(err, replayed)
		}
		runs, err := s.AutomationRuns(ctx, a.ID)
		must(t, err)
		if claimed && (len(runs) != 1 || runs[0].Status != "failed" || runs[0].ChatID != c.ID) || !claimed && len(runs) != 0 {
			t.Fatal(runs)
		}
	}
}
