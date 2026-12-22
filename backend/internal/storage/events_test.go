package storage

import (
	"errors"
	"testing"
	"time"
)

func TestEventAdmissionRevisionAndLimit(t *testing.T) {
	s := openTest(t, t.TempDir())
	p, _ := fixture(t, s)
	at := time.Now()
	config := automationConfig()
	config.Mode = "new"
	config.GitHub = []GitHubTrigger{{Kind: "issue.labeled", Repository: "rhizomatous/flora", Actor: "alice", Filter: "flora"}}
	config.DailyLimit = 1
	a, err := s.SaveAutomation(ctx, Automation{ProjectID: p.ID, Enabled: true, AutomationConfig: config}, at)
	must(t, err)
	if a.NextRun == "" {
		t.Fatal("lost schedule")
	}
	events := []GitHubEvent{{ID: 1, At: at, Kind: "issue.labeled"}, {ID: 2, At: at, Kind: "issue.labeled"}}
	must(t, s.SaveEventScan(ctx, a, at, events, ""))
	pending, err := s.PendingEvents(ctx, a)
	must(t, err)
	if len(pending) != 2 {
		t.Fatal(pending)
	}
	run, ok, err := s.ClaimEvent(ctx, a, pending[0], "", "", at)
	must(t, err)
	if !ok {
		t.Fatal(run)
	}
	if _, _, err = s.ClaimEvent(ctx, a, pending[0], "", "", at); !errors.Is(err, ErrStale) {
		t.Fatal(err)
	}
	limited, ok, err := s.ClaimEvent(ctx, a, pending[1], "", "", at)
	must(t, err)
	if ok || limited.Status != "skipped" {
		t.Fatal(limited)
	}
	c, err := s.CreateChatRequest(ctx, p.ID, a.Name, image, "1", run.ID, a.Instructions)
	must(t, err)
	a.Enabled = false
	_, err = s.SaveAutomation(ctx, a, at.Add(time.Second))
	must(t, err)
	if _, err = s.AcceptMessage(ctx, c.ID, run.ID, a.Instructions); !errors.Is(err, ErrStale) {
		t.Fatal(err)
	}
	if err = s.SaveEventScan(ctx, a, at, events, ""); !errors.Is(err, ErrStale) {
		t.Fatal(err)
	}
	must(t, s.RecoverAutomationRuns(ctx))
	runs, err := s.AutomationRuns(ctx, a.ID)
	must(t, err)
	if len(runs) != 2 || runs[1].Status != "failed" {
		t.Fatal(runs)
	}
}

func TestGitHubRuleRequiresProjectAndCompatibleDestination(t *testing.T) {
	s := openTest(t, t.TempDir())
	p, _ := fixture(t, s)
	config := automationConfig()
	config.GitHub = []GitHubTrigger{{Kind: "pr.review", Repository: "rhizomatous/flora", Actor: "pat", Filter: "APPROVED"}}
	config.Mode = "origin"
	config.DailyLimit = 2
	if config.Validate() == nil {
		t.Fatal("schedule cannot resolve an opening chat")
	}
	config.EventsOnly = true
	must(t, config.Validate())
	config.GitHub[0].Actor = ""
	if config.Validate() == nil {
		t.Fatal("missing actor")
	}
	config.GitHub[0].Actor = "pat"
	config.GitHub[0].Repository = "unrelated/repo"
	if _, err := s.SaveAutomation(ctx, Automation{AutomationConfig: config, Enabled: true, ProjectID: p.ID}, time.Now()); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
	config.GitHub[0] = GitHubTrigger{Kind: "issue.opened", Repository: "rhizomatous/flora", Actor: "pat"}
	if config.Validate() == nil {
		t.Fatal("issue cannot resolve an opening chat")
	}
}

func TestStandingEventWaitsForScheduledCreation(t *testing.T) {
	s := openTest(t, t.TempDir())
	p, _ := fixture(t, s)
	at := time.Now()
	config := automationConfig()
	config.GitHub = []GitHubTrigger{{Kind: "issue.opened", Repository: "rhizomatous/flora", Actor: "pat"}}
	config.DailyLimit = 5
	a, err := s.SaveAutomation(ctx, Automation{ProjectID: p.ID, Enabled: true, AutomationConfig: config}, at)
	must(t, err)
	due, err := time.Parse(time.RFC3339, a.NextRun)
	must(t, err)
	must(t, s.SaveEventScan(ctx, a, due, []GitHubEvent{{Kind: "issue.opened", ID: 12, At: due}}, ""))
	events, err := s.PendingEvents(ctx, a)
	must(t, err)
	_, _, claimed, err := s.ClaimAutomation(ctx, a.ID, "", due, true)
	must(t, err)
	if !claimed {
		t.Fatal("schedule not claimed")
	}
	if _, claimed, err = s.ClaimEvent(ctx, a, events[0], "", "", due); err != nil || claimed {
		t.Fatal(claimed, err)
	}
	events, err = s.PendingEvents(ctx, a)
	must(t, err)
	if len(events) != 1 {
		t.Fatal(events)
	}
}
