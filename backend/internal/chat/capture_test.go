package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
)

func TestCapturePreservesUsageAcrossUpdatesAndTerminalOutcomes(t *testing.T) {
	for _, outcome := range []struct {
		name, errorJSON string
	}{
		{"completed", "null"},
		{"failed", `{"type":"provider.error","message":"request failed"}`},
		{"interrupted", `{"type":"aborted","message":"aborted"}`},
	} {
		t.Run(outcome.name, func(t *testing.T) {
			f := newFixture(t)
			s, _, project := testService(t, f)
			c, accepted := savedRecoveryTurn(t, s, project)
			rt := newRuntime(provisioning.Endpoint{URL: f.server.URL, Username: "opencode", Password: "runtime_SECRET"})
			ctx := context.Background()
			user := json.RawMessage(`{"id":"user-1","type":"user","text":"original input"}`)
			snapshots := []json.RawMessage{
				json.RawMessage(`{"id":"assistant-1","sessionID":"ses_one","parentID":"user-1","type":"assistant","model":{"providerID":"fixture","id":"model"},"cost":0.0123,"tokens":{"input":123}}`),
				json.RawMessage(fmt.Sprintf(`{"id":"assistant-1","sessionID":"ses_one","parentID":"user-1","type":"assistant","model":{"providerID":"fixture","id":"model"},"cost":0.0456,"finish":"stop","time":{"completed":1},"error":%s,"tokens":{"input":456,"output":78,"reasoning":9,"cache":{"read":12,"write":34}}}`, outcome.errorJSON)),
			}
			known, seen := map[string]bool{}, map[string][32]byte{}
			runtimeID, savedID := "", ""
			completed := false
			for _, snapshot := range snapshots {
				f.mu.Lock()
				f.history = []json.RawMessage{user, snapshot}
				f.mu.Unlock()
				for range 2 {
					if _, err := s.captureHistory(ctx, rt, c, nil, accepted.ID, &runtimeID, &completed, known, seen); err != nil {
						t.Fatal(err)
					}
					messages, err := s.Store.Messages(ctx, c.ID)
					if err != nil || len(messages) != 2 {
						t.Fatalf("capture must update one assistant record: messages=%d err=%v", len(messages), err)
					}
					assistant := messages[1]
					if savedID != "" && assistant.ID != savedID {
						t.Fatal("updating usage changed the saved message identity")
					}
					savedID = assistant.ID
					var want, got any
					if err := json.Unmarshal(snapshot, &want); err != nil {
						t.Fatal(err)
					}
					if err := json.Unmarshal(assistant.Payload, &got); err != nil {
						t.Fatal(err)
					}
					if !reflect.DeepEqual(got, want) {
						t.Fatalf("capture lost or changed runtime metadata: got %s, want %s", assistant.Payload, snapshot)
					}
				}
			}
			rows, err := s.Store.Activities(ctx, c.ID, 0, 1000)
			if err != nil {
				t.Fatal(err)
			}
			snapshotsSaved := 0
			for _, row := range rows {
				if row.Kind == "message.runtime" {
					snapshotsSaved++
				}
			}
			if snapshotsSaved != len(snapshots) {
				t.Fatalf("unchanged history produced duplicate snapshots: got %d, want %d", snapshotsSaved, len(snapshots))
			}
		})
	}
}
