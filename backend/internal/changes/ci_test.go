package changes

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestCIWatchResumesStoppedChatAndFollowsRepairToGreen(t *testing.T) {
	s, c, _ := fixture(t)
	ctx := t.Context()
	credentials(t, s, t.Name())
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	const link = "https://github.com/example/core/pull/7"
	const repo = "example/core"
	const branch = "fix"
	head := strings.Repeat("a", 40)
	turn, err := s.Store.AcceptMessage(ctx, c.ID, "start", "open a pull request")
	must(err)
	must(s.Store.RecordCIPush(ctx, c.ID, repo, branch, head))
	must(s.Store.WatchCreatedPull(ctx, c.ID, link))
	var cursor int64
	must(s.Store.CompleteTurn(ctx, c.ID, turn.Message.ID, "done"))
	must(s.Store.Transition(ctx, c.ID, "", storage.Stopped, "asleep"))
	outcome := "failure"
	client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/pulls/7"):
			return reply(200, fmt.Sprintf(`{"number":7,"state":"open","html_url":%q,"head":{"ref":"fix","repo":{"full_name":"example/core"},"sha":%q}}`, link, head)), nil
		case strings.HasSuffix(r.URL.Path, "/check-runs"):
			return reply(200, fmt.Sprintf(`{"total_count":1,"check_runs":[{"id":123,"name":"Build","head_sha":%q,"status":"completed","conclusion":%q}]}`, head, outcome)), nil
		case strings.HasSuffix(r.URL.Path, "/status"):
			return reply(200, fmt.Sprintf(`{"sha":%q,"total_count":0,"statuses":[]}`, head)), nil
		default:
			t.Fatalf("unexpected: %s", r.URL)
			return nil, nil
		}
	})}
	submissions := 0
	submit := func(ctx context.Context, id, key, text string, args ...string) (storage.Acceptance, error) {
		submissions++
		if !strings.Contains(text, head) || !strings.Contains(text, "Build") || !strings.Contains(text, link) {
			t.Fatal(text)
		}
		return s.Store.AcceptMessage(ctx, id, key, text)
	}
	s.SubmitRepair = submit
	scan := func(want string) {
		t.Helper()
		c, err = s.Store.Chat(ctx, c.ID)
		must(err)
		s.verifyPulls(ctx, c, client)
		p := s.ReadPulls(ctx, c.ID).Items[0]
		if p.Watch == nil || p.Watch.State != want {
			t.Fatalf("want %s, got %+v", want, p.Watch)
		}
		expirePulls(t, s, c)
	}
	scan("watching")
	// Replace the worker between observations. The settled result is durable.
	s = New(s.Store, nil)
	s.SubmitRepair = submit
	scan("repairing")
	scan("repairing")
	if submissions != 1 || c.ActiveMessageID == "" {
		t.Fatalf("submissions=%d chat=%+v", submissions, c)
	}
	head = strings.Repeat("b", 40)
	must(s.Store.RecordCIPush(ctx, c.ID, repo, branch, head))
	must(s.Store.CompleteTurn(ctx, c.ID, c.ActiveMessageID, "pushed"))
	events, next, err := s.Store.Notifications(ctx, &cursor)
	must(err)
	if len(events) != 0 {
		t.Fatalf("premature completion: %+v", events)
	}
	outcome = "success"
	scan("watching")
	scan("passed")
	scan("passed")
	events, _, err = s.Store.Notifications(ctx, &next)
	must(err)
	if submissions != 1 || len(events) != 1 || events[0].Kind != "notification.ci.passed" {
		t.Fatalf("submissions=%d events=%+v", submissions, events)
	}
}

func TestCIWatchStopsAndRejectsRacingAdmission(t *testing.T) {
	s, c, _ := fixture(t)
	ctx := t.Context()
	credentials(t, s, t.Name())
	p := Pull{URL: "https://github.com/example/core/pull/7", State: "open", Repository: "example/core", HeadRepository: "example/core", HeadRef: "fix", HeadSHA: strings.Repeat("b", 40), HeadCheckedAt: "now"}
	if err := s.Store.StartCIWatch(ctx, c.ID, p.URL, p.HeadSHA, p.HeadRef, ""); err != nil {
		t.Fatal(err)
	}
	watch := func() storage.CIWatch {
		rows, err := s.Store.CIWatches(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		return rows[p.URL]
	}
	old := watch()
	w := old
	w.State = "stopped"
	if err := s.Store.SaveCIWatch(ctx, c.ID, w); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Store.AcceptMessage(ctx, c.ID, "ci-repair:"+old.Revision, "repair"); !errors.Is(err, storage.ErrStale) {
		t.Fatalf("stale repair accepted: %v", err)
	}
	if err := s.Store.StartCIWatch(ctx, c.ID, p.URL, p.HeadSHA, p.HeadRef, watch().Revision); err != nil {
		t.Fatal(err)
	}
	p.HeadSHA = strings.Repeat("c", 40)
	if err := s.advanceCI(ctx, c, watch(), p, "now"); err != nil {
		t.Fatal(err)
	}
	if got := watch(); got.State != "attention" || got.Attempts != 0 {
		t.Fatalf("%+v", got)
	}
	if err := s.Store.StartCIWatch(ctx, c.ID, p.URL, p.HeadSHA, p.HeadRef, watch().Revision); err != nil {
		t.Fatal(err)
	}
	w = watch()
	w.Deadline = time.Now().Add(-time.Minute).Unix()
	if err := s.advanceCI(ctx, c, w, Pull{}, "later"); err != nil || watch().State != "attention" {
		t.Fatalf("%+v %v", watch(), err)
	}
}

func TestCIOutcomes(t *testing.T) {
	for _, tc := range []struct {
		name  string
		items []PullCheck
		want  string
	}{
		{"empty", nil, "wait"},
		{"skipped", []PullCheck{{State: "neutral"}}, "wait"},
		{"pending", []PullCheck{{State: "failure"}, {State: "pending"}}, "wait"},
		{"cancelled", []PullCheck{{State: "failure", Conclusion: "cancelled"}}, "attention"},
		{"approval", []PullCheck{{State: "failure", Conclusion: "action_required"}}, "attention"},
		{"unknown", []PullCheck{{State: "unavailable"}}, "attention"},
		{"failed", []PullCheck{{State: "success"}, {State: "failure", Conclusion: "failure"}}, "repair"},
		{"passed", []PullCheck{{State: "success"}, {State: "neutral"}}, "passed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fingerprint, failed, blocked := settledChecks(tc.items)
			got := "passed"
			switch {
			case fingerprint == "":
				got = "wait"
			case blocked != "":
				got = "attention"
			case len(failed) > 0:
				got = "repair"
			}
			if got != tc.want {
				t.Fatalf("got %s", got)
			}
		})
	}
}

func TestCIRepairBudgetSurvivesNewHeadsAndBusyChat(t *testing.T) {
	s, c, _ := fixture(t)
	ctx := t.Context()
	credentials(t, s, t.Name())
	p := Pull{URL: "https://github.com/example/core/pull/7", State: "open", Repository: "example/core", HeadRepository: "example/core", HeadRef: "fix", HeadSHA: strings.Repeat("a", 40), HeadCheckedAt: "now"}
	p.Checks = &PullChecks{SHA: p.HeadSHA, CheckedAt: "now", Items: []PullCheck{{Name: "Build", State: "failure"}}}
	if err := s.Store.StartCIWatch(ctx, c.ID, p.URL, p.HeadSHA, p.HeadRef, ""); err != nil {
		t.Fatal(err)
	}
	s.SubmitRepair = s.Store.AcceptMessage
	watch := func() storage.CIWatch {
		rows, err := s.Store.CIWatches(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		return rows[p.URL]
	}
	scan := func() {
		t.Helper()
		latest, err := s.Store.Chat(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		if err := s.advanceCI(ctx, latest, watch(), p, "now"); err != nil {
			t.Fatal(err)
		}
	}
	busy, err := s.Store.AcceptMessage(ctx, c.ID, "busy", "user follow-up")
	if err != nil {
		t.Fatal(err)
	}
	scan()
	scan()
	if watch().Attempts != 0 {
		t.Fatal("consumed an attempt during the follow-up")
	}
	if err := s.Store.CompleteTurn(ctx, c.ID, busy.Message.ID, "finished"); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 3; i++ {
		scan()
		scan()
		w := watch()
		if w.Attempts != i || w.State != "repairing" {
			t.Fatalf("%+v", w)
		}
		p.HeadSHA = fmt.Sprintf("%040x", i)
		p.Checks.SHA = p.HeadSHA
		if err := s.Store.RecordCIPush(ctx, c.ID, p.Repository, p.HeadRef, p.HeadSHA); err != nil {
			t.Fatal(err)
		}
		if err := s.Store.CompleteTurn(ctx, c.ID, w.MessageID, "pushed"); err != nil {
			t.Fatal(err)
		}
	}
	scan()
	scan()
	if w := watch(); w.State != "attention" || w.Attempts != 3 {
		t.Fatalf("%+v", w)
	}
}
