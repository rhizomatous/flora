package chat

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestV2CompactionBounds(t *testing.T) {
	for _, tc := range []struct{ context, input, window, threshold int64 }{
		{200000, 0, 200000, 170000},
		{200000, 90000, 90000, 74000},
		{32000, 40000, 32000, 16000},
		{0, 31999, 31999, 27200},
		{0, 0, 0, 0},
	} {
		got, w := v2Bounds(ModelOption{ContextLimit: tc.context, InputLimit: tc.input})
		if w != tc.window || (tc.threshold == 0 && (got.Maximum != nil || got.Default != nil || got.Reason == "")) ||
			(tc.threshold > 0 && (got.Maximum == nil || got.Default == nil || *got.Maximum != tc.threshold || *got.Default != tc.threshold)) {
			t.Errorf("limits %+v gave window %d, bounds %+v", tc, w, got)
		}
	}
}

func TestV2CompactionHistory(t *testing.T) {
	for _, row := range []string{
		`{"id":"checkpoint","type":"compaction","status":"running","summary":""}`,
		`{"id":"checkpoint","type":"compaction","status":"completed","summary":""}`,
		`{"id":"checkpoint","type":"compaction","status":"completed","summary":"Keep this"}`,
		`{"id":"checkpoint","type":"compaction","status":"failed","error":{"type":"compaction.failed","message":"Unavailable"}}`,
	} {
		history, err := historyV2("root", []json.RawMessage{json.RawMessage(row)})
		if err != nil || len(history) != 1 {
			t.Fatalf("unexpected history: %v, %v", history, err)
		}
		var input, got runtimeMessage
		raw, _ := json.Marshal(history[0])
		if json.Unmarshal([]byte(row), &input) != nil || json.Unmarshal(raw, &got) != nil || got.Type != "compaction" || got.Status != input.Status || got.Summary != input.Summary || string(got.Error) != string(input.Error) {
			t.Fatalf("lost compaction state: %v", history)
		}
	}
}

func TestV2HistoryAcrossPages(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/session/root/message" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		switch r.URL.Query().Get("cursor") {
		case "":
			if r.URL.Query().Get("order") != "asc" {
				t.Error("history must start with oldest messages")
			}
			io.WriteString(w, `{"data":[{"id":"first","type":"user","text":"hello"},{"id":"step","type":"assistant","content":[{"id":"call","type":"tool","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"child"}}}]}],"cursor":{"next":"b+c"}}`)
		case "b+c":
			io.WriteString(w, `{"data":[{"id":"report","type":"synthetic"},{"id":"summary","type":"compaction","summary":"done"},{"id":"final","type":"assistant","tokens":{"input":42},"finish":"stop"},{"id":"end","type":"idle","outcome":"succeeded"}],"cursor":{"next":"end"}}`)
		case "end":
			io.WriteString(w, `{"data":[]}`)
		default:
			http.Error(w, "invalid cursor", 400)
		}
	}))
	defer server.Close()
	rt := newRuntime(provisioning.Endpoint{URL: server.URL})
	defer rt.client.CloseIdleConnections()
	var history []json.RawMessage
	if err := rt.call(t.Context(), "GET", "/session/root/message", nil, &history); err != nil {
		t.Fatal(err)
	}
	if len(history) != 5 {
		t.Fatalf("wrong history: %s", history)
	}
	for _, raw := range history[1:] {
		var m runtimeMessage
		if err := json.Unmarshal(raw, &m); err != nil || m.ParentID != "first" || m.SessionID != "root" {
			t.Fatalf("lost turn identity: %s", raw)
		}
	}
	if !strings.Contains(string(history[1]), `"sessionID":"child"`) || strings.Contains(string(history[3]), `"type":"step-finish"`) || !strings.Contains(string(history[3]), `"input":42`) {
		t.Fatalf("missing usage: %s", history)
	}
}

func TestV2WaitFailureDoesNotRejectOrRepeatAcceptedPrompt(t *testing.T) {
	var prompts atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/session/s/model":
		case "/api/session/s/prompt":
			prompts.Add(1)
		case "/api/experimental/session/s/wait":
			http.Error(w, "unavailable", 404)
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	}))
	defer server.Close()
	rt := newRuntime(provisioning.Endpoint{URL: server.URL})
	defer rt.client.CloseIdleConnections()
	err := rt.submitV2(t.Context(), "s", storage.Execution{Provider: "anthropic", Model: "fixture"}, nil, []map[string]string{{"type": "text", "text": "hello"}})
	var rejected *responseError
	if err == nil || errors.As(err, &rejected) || prompts.Load() != 1 {
		t.Fatalf("prompts=%d error=%v", prompts.Load(), err)
	}
}

func TestV2QuestionForm(t *testing.T) {
	payload := []byte(`{"type":"form.created","data":{"form":{"id":"form","sessionID":"s","metadata":{"kind":"question"},"fields":[{"type":"multiselect","key":"q0","title":"Choose","description":"Which?","options":[{"label":"Rose"}]},{"type":"string","key":"q1","custom":true}]}}}`)
	var event runtimeEvent
	if err := json.Unmarshal(payload, &event); err != nil {
		t.Fatal(err)
	}
	if keep, err := event.capture(); err != nil || !keep {
		t.Fatal("question ignored", err)
	}
	q, err := event.Data.Form.question()
	if err != nil {
		t.Fatal(err)
	}
	if event.Type != "form.created" || q.SessionID != "s" || len(q.Questions) != 2 || !q.Questions[0].Multiple || q.Questions[1].Multiple || q.Questions[1].Custom == nil || !*q.Questions[1].Custom {
		t.Fatalf("incorrect question: %s", payload)
	}
}

func TestV2RegenerateTitle(t *testing.T) {
	for _, tc := range []struct {
		name, result, want string
	}{
		{"success", "  Improve\n navigation provider_SECRET  ", "Improve navigation [redacted]"},
		{"long", strings.Repeat("界", 90), strings.Repeat("界", 65) + "…"},
		{"unchanged", "Preview", ""},
		{"unavailable", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/api/session/root" {
					t.Errorf("unexpected path %s", r.URL.Path)
				}
				switch calls.Add(1) {
				case 1:
					body, _ := io.ReadAll(r.Body)
					if r.Method != "PATCH" || string(body) != `{"title":""}` {
						t.Errorf("unexpected regeneration request: %s %s", r.Method, body)
					}
					if tc.result == "" {
						w.WriteHeader(http.StatusServiceUnavailable)
						return
					}
					w.WriteHeader(http.StatusNoContent)
				case 2:
					if r.Method != "GET" || tc.result == "" {
						t.Errorf("unexpected title read: %s", r.Method)
					}
					json.NewEncoder(w).Encode(object{"data": object{"id": "root", "title": tc.result}})
				default:
					t.Error("repeated title request")
				}
			}))
			defer server.Close()
			rt := newRuntime(provisioning.Endpoint{URL: server.URL})
			defer rt.client.CloseIdleConnections()
			got := rt.generatedTitle(t.Context(), "root", "Preview", []string{"provider_SECRET"})
			if got != tc.want || calls.Load() == 0 {
				t.Fatalf("got %q after %d calls, want %q", got, calls.Load(), tc.want)
			}
		})
	}
}

type titleProvisioner struct{ *testProvisioner }

func (p titleProvisioner) Endpoint(ctx context.Context, id string) (provisioning.Endpoint, error) {
	ep, err := p.testProvisioner.Endpoint(ctx, id)
	return ep, err
}

func titleChat(t *testing.T, handler http.HandlerFunc) (*Service, storage.Chat) {
	t.Helper()
	ctx := t.Context()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	s, p, project := testService(t, &runtimeFixture{server: server})
	s.provisioner = titleProvisioner{p}
	c, err := s.Store.CreateChatRequest(ctx, project.ID, "", testImage, "2.5.1", "initial", "Preview")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Store.AcceptMessage(ctx, c.ID, "initial", "Preview"); err != nil {
		t.Fatal(err)
	}
	if err := s.Store.BindRuntime(ctx, c.ID, "container", "root"); err != nil {
		t.Fatal(err)
	}
	c, err = s.Store.Chat(ctx, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	return s, c
}

func TestLateTitleAfterFastReply(t *testing.T) {
	var reads atomic.Int32
	s, c := titleChat(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/api/session/root" {
			t.Errorf("unexpected call %s %s", r.Method, r.URL)
		}
		title := "New session - 2026-01-01T00:00:00.000Z"
		if reads.Add(1) > 1 {
			title = "Fix provider_SECRET"
		}
		json.NewEncoder(w).Encode(object{"data": object{"id": "root", "title": title}})
	})
	ctx := t.Context()
	ep, err := s.provisioner.Endpoint(ctx, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.completeTurn(ctx, c, c.ActiveMessageID, "Done", ep, []string{"provider_SECRET"}); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
		got, err := s.Store.Chat(ctx, c.ID)
		if err != nil || got.Status != storage.Idle {
			t.Fatalf("completion blocked: %v, %s", err, got.Status)
		}
		if got.Title != c.Title {
			if got.Title != "Fix [redacted]" || reads.Load() != 2 {
				t.Fatalf("saved %q after %d reads", got.Title, reads.Load())
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("late title was lost")
}

func TestRegenerateTitlePreservesConcurrentRename(t *testing.T) {
	ctx := t.Context()
	var s *Service
	var c storage.Chat
	s, c = titleChat(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			json.NewEncoder(w).Encode(object{"data": object{"id": "root", "title": "Generated"}})
			return
		}
		body, _ := io.ReadAll(r.Body)
		if string(body) == `{"title":""}` {
			name := "Mine"
			if _, err := s.Store.OrganizeChat(ctx, c.ID, storage.ChatOrganization{Revision: &c.OrganizationRevision, Title: &name}); err != nil {
				t.Error(err)
			}
		}
		w.WriteHeader(http.StatusNoContent)
	})
	if _, err := s.RegenerateTitle(ctx, c.PublicID, c.OrganizationRevision); !errors.Is(err, storage.ErrStale) {
		t.Fatalf("expected a stale revision, got %v", err)
	}
	got, err := s.Store.Chat(ctx, c.ID)
	if err != nil || got.Title != "Mine" {
		t.Fatalf("concurrent rename lost: %q, %v", got.Title, err)
	}
}

func TestMissingActiveSessionsCannotConfirmIdle(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/session/active" {
			t.Error("unexpected request", r.URL.Path)
		}
		io.WriteString(w, `{"data":null}`)
	}))
	defer server.Close()
	rt := newRuntime(provisioning.Endpoint{URL: server.URL})
	defer rt.client.CloseIdleConnections()
	if err := rt.abort(t.Context(), "s"); err == nil {
		t.Fatal("interrupted without execution state")
	}
}
