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
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type promptProvisioner struct{ *testProvisioner }

func (p promptProvisioner) Endpoint(ctx context.Context, id string) (provisioning.Endpoint, error) {
	e, err := p.testProvisioner.Endpoint(ctx, id)
	e.V2 = true
	return e, err
}

func TestPromptResponseLossAndRestart(t *testing.T) {
	ctx := t.Context()
	original, p, project := testService(t, newFixture(t))
	store := original.Store
	source, err := store.CreateChat(ctx, project.ID, "Source", testImage, "2.5.1")
	if err != nil {
		t.Fatal(err)
	}
	c, err := store.CreateChat(ctx, project.ID, "Destination", testImage, "2.5.1")
	if err != nil {
		t.Fatal(err)
	}
	file, err := store.PutAttachment(ctx, project.ID, "text-attachment-00001", "notes.md", []byte("attachment contents"))
	if err != nil {
		t.Fatal(err)
	}
	refs := []storage.ContextReference{{Kind: "chat", ChatID: source.ID, Label: source.Title}}
	a, err := store.AcceptMessageWithContext(ctx, c.ID, "request", "same", nil, refs, file.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.BindRuntime(ctx, c.ID, "container", "s"); err != nil {
		t.Fatal(err)
	}
	id := a.Message.PromptID()
	var posts atomic.Int32
	var delivered, queued atomic.Bool
	queued.Store(true)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/session/active":
			fmt.Fprint(w, `{"data":{}}`)
		case "/api/config":
			fmt.Fprint(w, `[{"info":{"model":{"providerID":"anthropic","model":"model"}}}]`)
		case "/api/model":
			fmt.Fprint(w, `{"data":[{"id":"model","providerID":"anthropic","name":"Model","type":"chat","enabled":true,"capabilities":{"tools":true}}]}`)
		case "/api/mcp", "/api/form":
			fmt.Fprint(w, `{"data":[]}`)
		case "/api/event":
			w.Header().Set("Content-Type", "text/event-stream")
			w.(http.Flusher).Flush()
			<-r.Context().Done()
		case "/api/session/s/model":
		case "/api/session/s/prompt":
			posts.Add(1)
			var body struct{ ID, Text string }
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.ID != id || !strings.Contains(body.Text, source.ID) || !strings.Contains(body.Text, "attachment contents") {
				t.Errorf("prompt: %+v %v", body, err)
			}
			panic(http.ErrAbortHandler)
		case "/api/session/s/inbox":
			if queued.Load() {
				fmt.Fprintf(w, `{"data":[{"type":"user","id":%q}]}`, id)
			} else {
				fmt.Fprint(w, `{"data":[{"type":"user","id":"other"}]}`)
			}
		case "/api/session/s/message":
			rows := []object{{"type": "user", "id": "unrelated", "text": "same"}, {"type": "idle", "id": "previous", "outcome": "succeeded"}}
			if delivered.Load() {
				rows = append(rows, object{"type": "user", "id": id, "text": "normalized"}, object{"type": "idle", "id": "done", "outcome": "succeeded"})
			}
			json.NewEncoder(w).Encode(object{"data": rows})
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	p.url = server.URL
	live := New(ctx, store, promptProvisioner{p})
	live.launch(c.ID, a.Message, false, nil)
	defer live.quiesce(context.Background(), c.ID)
	deadline := time.Now().Add(5 * time.Second)
	for {
		current, err := store.Chat(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		if current.StatusReason == queuedPrompt {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal(current.StatusReason)
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err := live.quiesce(ctx, c.ID); err != nil {
		t.Fatal(err)
	}
	messages, err := store.Messages(ctx, c.ID)
	if err != nil || len(messages) != 1 || messages[0].RuntimeMessageID != "" {
		t.Fatal(messages, err)
	}
	queued.Store(false)
	restarted := New(ctx, store, promptProvisioner{p})
	defer restarted.quiesce(context.Background(), c.ID)
	if err := restarted.Reconcile(ctx); err != nil {
		t.Fatal(err)
	}
	if current := waitStatus(t, restarted, c.ID, storage.Waiting); current.StatusReason != uncertainRecovery {
		t.Fatal(current.StatusReason)
	}
	queued.Store(true)
	if current := waitStatus(t, restarted, c.ID, storage.Working); current.StatusReason != queuedPrompt {
		t.Fatal(current.StatusReason)
	}
	queued.Store(false)
	delivered.Store(true)
	waitStatus(t, restarted, c.ID, storage.Idle)
	messages, err = store.Messages(ctx, c.ID)
	if err != nil || len(messages) != 1 || messages[0].RuntimeMessageID != id || posts.Load() != 1 {
		t.Fatal(messages, err, posts.Load())
	}
}

func TestV2CommandOmitsPromptID(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/session/s/model", "/api/experimental/session/s/wait":
		case "/api/session/s/command":
			var body object
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body["name"] != "review" || body["id"] != nil || body["messageID"] != nil {
				t.Errorf("command: %v %v", body, err)
			}
		case "/api/session/active":
			fmt.Fprint(w, `{"data":{}}`)
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	}))
	defer server.Close()
	rt := newRuntime(provisioning.Endpoint{URL: server.URL, V2: true})
	defer rt.client.CloseIdleConnections()
	message := storage.Message{Payload: json.RawMessage(`{"command":{"name":"review","messageID":"msg_legacy"}}`)}
	if err := rt.submitV2(t.Context(), "s", storage.Execution{}, message, nil); err != nil {
		t.Fatal(err)
	}
}
