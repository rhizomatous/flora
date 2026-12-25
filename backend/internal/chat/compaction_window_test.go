package chat

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestVerifyCompactionWindow(t *testing.T) {
	e := storage.Execution{Provider: "anthropic", Model: "fixture"}
	for _, tc := range []struct {
		name                     string
		trigger, reserve, buffer any
		cached, custom, ok       bool
	}{
		{"native default differs from preview", 70000, 20000, nil, false, false, true},
		{"missing trigger", nil, 20000, nil, false, false, false},
		{"missing reserve", 70000, nil, nil, false, false, false},
		{"zero trigger", 0, 90000, nil, false, false, false},
		{"inconsistent reserve", 70000, 19000, nil, false, false, false},
		{"unchanged buffer", 25000, 65000, 65000, true, true, true},
		{"cleared config with stale window", 25000, 65000, nil, true, false, false},
		{"only config matches", 70000, 20000, 65000, true, true, false},
		{"missing custom trigger", nil, 65000, 65000, true, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/api/experimental/session/main/context/usage":
					if r.URL.Query().Get("includeText") != "false" {
						t.Error("requested prompt text")
					}
					json.NewEncoder(w).Encode(object{"data": object{"window": object{
						"model": object{"providerID": e.Provider, "id": e.Model}, "limit": 90000, "compactionTrigger": tc.trigger, "reserve": tc.reserve,
					}}})
				case "/api/config":
					json.NewEncoder(w).Encode([]object{{"info": object{"compaction": object{"buffer": tc.buffer}}}})
				default:
					t.Errorf("unexpected request %s", r.URL)
					http.NotFound(w, r)
				}
			}))
			defer server.Close()
			rt := newRuntime(provisioning.Endpoint{URL: server.URL, V2: true})
			defer rt.client.CloseIdleConnections()
			svc := &Service{}
			c := storage.Chat{ID: "chat", HarnessVersion: "2.5.1", SessionID: "main"}
			var threshold *int64
			if tc.cached {
				svc.compactionDefaults.Store(compactionKey{c.ID, e.Provider, e.Model, 90000}, int64(70000))
			}
			if tc.custom {
				n := int64(25000)
				threshold = &n
			}
			err := svc.applyCompaction(t.Context(), rt, c, e, threshold)
			if (err == nil) != tc.ok {
				t.Fatalf("applied=%v, err=%v", tc.ok, err)
			}
			if tc.ok {
				m := ModelOption{Provider: e.Provider, ID: e.Model, ContextLimit: 100000, InputLimit: 90000}
				got := svc.previewBounds(c.ID, m)
				if got.Default == nil || *got.Default != 70000 || *got.Maximum != 70000 {
					t.Fatalf("lost native default: %+v", got)
				}
				if other := svc.previewBounds("other", m); *other.Default != 74000 {
					t.Fatal("default leaked across chats")
				}
			}
		})
	}
}

func TestRejectStaleWindowAfterReload(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"data":{"window":{"model":{"providerID":"anthropic","id":"fixture"},"limit":90000,"compactionTrigger":25000,"reserve":65000}}}`))
	}))
	defer server.Close()
	rt := newRuntime(provisioning.Endpoint{URL: server.URL, V2: true})
	defer rt.client.CloseIdleConnections()
	ctx, cancel := context.WithTimeout(t.Context(), 250*time.Millisecond)
	defer cancel()
	expected := int64(74000)
	if _, err := rt.waitWindow(ctx, "main", compactionKey{"chat", "anthropic", "fixture", 90000}, &expected); err == nil {
		t.Fatal("accepted previous custom threshold after reset")
	}
}
