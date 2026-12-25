package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func (s *Service) captureUsage(ctx context.Context, rt *runtime, c storage.Chat, history []json.RawMessage, secrets []string) {
	saved, err := s.Store.Subagents(ctx, c.ID)
	if err != nil {
		return
	}
	s.captureTreeUsage(ctx, rt, c, history, secrets, readSubagents(ctx, rt, c.SessionID, saved, secrets))
}

type subagentProvisioner struct{ *testProvisioner }

func (p subagentProvisioner) Endpoint(ctx context.Context, id string) (provisioning.Endpoint, error) {
	e, err := p.testProvisioner.Endpoint(ctx, id)
	e.V2 = true
	return e, err
}

func TestNativeSubagentsAcrossReconnect(t *testing.T) {
	ctx := t.Context()
	svc, base, project := testService(t, newFixture(t))
	c, err := svc.Store.CreateChat(ctx, project.ID, "Nested", testImage, "2.5.1")
	if err != nil {
		t.Fatal(err)
	}
	accepted, err := svc.Store.AcceptMessage(ctx, c.ID, "accepted", "inspect")
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.Store.BindRuntime(ctx, c.ID, "container", "root"); err != nil {
		t.Fatal(err)
	}
	if err := svc.Store.Transition(ctx, c.ID, accepted.Message.ID, storage.Idle, "Finished"); err != nil {
		t.Fatal(err)
	}

	var reads, checks atomic.Int32
	var finished, offline, missing, unreadable atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			t.Errorf("unexpected mutation %s", r.Method)
		}
		if strings.HasSuffix(r.URL.Path, "/message") {
			reads.Add(1)
		}
		switch r.URL.Path {
		case "/api/session/active":
			checks.Add(1)
			if offline.Load() {
				w.WriteHeader(503)
				return
			}
			if finished.Load() {
				fmt.Fprint(w, `{"data":{}}`)
				return
			}
			fmt.Fprint(w, `{"data":{"nested":{},"foreign":{}}}`)
		case "/api/session":
			switch r.URL.Query().Get("parentID") {
			case "root":
				fmt.Fprint(w, `{"data":[{"id":"child","parentID":"root","outcome":"succeeded","title":"inspect runtime_SECRET","time":{"created":1,"idle":5}},{"id":"child","parentID":"root"},{"id":"early","parentID":"root","outcome":"failed","time":{"created":3,"idle":6}}]}`)
			case "child":
				if missing.Load() {
					fmt.Fprint(w, `{"data":[{"id":"foreign","parentID":"other"},{"id":"root","parentID":"child"}]}`)
					return
				}
				if finished.Load() {
					fmt.Fprint(w, `{"data":[{"id":"nested","parentID":"child","outcome":"interrupted","time":{"created":2,"busy":6,"idle":8}}]}`)
					return
				}
				fmt.Fprint(w, `{"data":[{"id":"nested","parentID":"child","outcome":"succeeded","time":{"created":2,"busy":6,"idle":4}}]}`)
			case "nested", "early":
				fmt.Fprint(w, `{"data":[]}`)
			default:
				t.Errorf("foreign lookup %s", r.URL)
			}
		case "/api/session/root/message", "/api/session/early/message":
			fmt.Fprint(w, `{"data":[]}`)
		case "/api/session/child/message":
			if unreadable.Load() {
				w.WriteHeader(503)
				return
			}
			fmt.Fprint(w, `{"data":[{"id":"step","type":"assistant","content":[{"id":"invoke","type":"tool","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"nested"}}},{"id":"resume","type":"tool","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"nested"}}}]}]}`)
		case "/api/session/nested/message":
			fmt.Fprint(w, `{"data":[{"id":"prompt","type":"user","text":"check runtime_SECRET"}]}`)
		default:
			t.Errorf("unexpected request %s", r.URL)
		}
	}))
	defer server.Close()
	base.url = server.URL
	refresh := func(want string) {
		t.Helper()
		// Start with only the saved chat and a new runtime connection.
		recovered := New(ctx, svc.Store, subagentProvisioner{base})
		recovered.usageRetryInterval = 0
		if err := recovered.ReconcileUsage(ctx); err != nil {
			t.Fatal(err)
		}
		agents, err := svc.Store.Subagents(ctx, c.ID)
		if err != nil || len(agents) != 3 || agents[1].ID != "nested" || agents[1].ParentID != "child" || agents[1].Status != want || agents[1].Number != 2 || strings.Contains(agents[0].Title, "runtime_SECRET") {
			t.Fatalf("tree: %+v %v", agents, err)
		}
		if !offline.Load() && (agents[0].Status != "idle" || agents[2].Status != "failed") {
			t.Fatalf("lost outcomes: %+v", agents)
		}
		msgs, err := svc.Store.SubagentMessages(ctx, c.ID, "nested")
		if err != nil || len(msgs) != 1 || !strings.Contains(msgs[0].Text, "check") || strings.Contains(msgs[0].Text, "runtime_SECRET") {
			t.Fatalf("saved detail: %+v %v", msgs, err)
		}
	}
	refresh("working")
	refresh("working")
	if reads.Load() != 4 || checks.Load() != 2 {
		t.Fatalf("metadata refresh made %d transcript reads, %d status checks", reads.Load(), checks.Load())
	}
	offline.Store(true)
	refresh("unknown")
	offline.Store(false)
	missing.Store(true)
	refresh("unknown")
	missing.Store(false)
	unreadable.Store(true)
	finished.Store(true)
	refresh("stopped")
	msgs, err := svc.Store.SubagentMessages(ctx, c.ID, "child")
	if err != nil || len(msgs) != 1 || !strings.Contains(string(msgs[0].Payload), `"callID":"invoke"`) || !strings.Contains(string(msgs[0].Payload), `"callID":"resume"`) || strings.Count(string(msgs[0].Payload), `"sessionId":"nested"`) != 2 {
		t.Fatalf("lost parent calls: %+v %v", msgs, err)
	}
	unreadable.Store(false)
	refresh("stopped")
}

func TestUnknownInvocationCannotDisambiguateTurn(t *testing.T) {
	if invocationTurn(12, []usageInvocation{{10, 20, ""}, {11, 15, "known"}}) != "" {
		t.Fatal("assigned overlapping call to known turn")
	}
}

func TestResumedChildWithoutCurrentOutcome(t *testing.T) {
	child := childSession{ID: "child", Outcome: "succeeded"}
	child.Time.Idle, child.Time.Busy = 10, 20
	if got := child.status(map[string]json.RawMessage{}); got != "unknown" {
		t.Fatalf("stale success on resume: %s", got)
	}
}

func TestChildHistoryRejectsForeignSession(t *testing.T) {
	rows := []json.RawMessage{json.RawMessage(`{"id":"prompt","type":"user","sessionID":"foreign","text":"unrelated"}`)}
	if _, err := historyV2("child", rows); err == nil {
		t.Fatal("accepted another session's message as child detail")
	}
}
