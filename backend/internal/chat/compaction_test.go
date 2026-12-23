package chat

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestApplyCompactionValidatesRuntimeAndResetsOnModelChange(t *testing.T) {
	ctx := context.Background()
	store, err := storage.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	// Use the same installed identity and project setup as service fixtures.
	if err = store.SaveCredentials(ctx, storage.Credentials{Provider: "anthropic", Model: "fixture", ProviderKey: "offline-fixture", GitHubToken: "offline-fixture"}); err != nil {
		t.Fatal(err)
	}
	project, err := store.CreateProject(ctx, "fixture", storage.Configuration{Repositories: []storage.Repository{{Name: "octo/demo", URL: "https://github.com/octo/demo.git", BaseBranch: "main", Role: "core"}}})
	if err != nil {
		t.Fatal(err)
	}
	c, err := store.CreateChat(ctx, project.ID, "fixture", "flora@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "2.5.1")
	if err != nil {
		t.Fatal(err)
	}
	e := storage.Execution{Provider: "anthropic", Model: "fixture"}
	threshold := int64(25000)
	if err = store.SetCompactionThreshold(ctx, c.ID, e, &threshold); err != nil {
		t.Fatal(err)
	}
	var reserved *int64
	input := int64(90000)
	paths, _ := store.Paths(ctx, c.ID)
	reloads := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/config":
			json.NewEncoder(w).Encode([]object{{"info": object{"compaction": object{"buffer": reserved}}}})
		case "/api/model":
			json.NewEncoder(w).Encode(object{"data": []object{{"providerID": "anthropic", "type": "chat", "enabled": true, "id": "fixture", "limit": object{"context": 100000, "input": input}}, {"providerID": "anthropic", "type": "chat", "enabled": true, "id": "other", "limit": object{"context": 200000}}}})
		case "/api/location/reload":
			reloads++
			raw, err := os.ReadFile(filepath.Join(paths.RuntimeState, storage.MCPRuntimeFile))
			var config struct{ Compaction struct{ Buffer *int64 } }
			if err != nil || json.Unmarshal(raw, &config) != nil {
				t.Error("invalid buffer config", err)
			}
			reserved = config.Compaction.Buffer
		default:
			t.Errorf("unexpected runtime request: %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	rt := newRuntime(provisioning.Endpoint{URL: server.URL})
	defer rt.client.CloseIdleConnections()
	service := &Service{Store: store}
	if err = service.applyCompaction(ctx, rt, c, e, &threshold); err != nil {
		t.Fatal(err)
	}
	if reserved == nil || *reserved != 65000 || reloads != 1 {
		t.Fatal("setting not applied")
	}
	if err = service.applyCompaction(ctx, rt, c, e, &threshold); err != nil || reloads != 1 {
		t.Fatal("unchanged setting rewrote config", err)
	}
	input = 20000
	if err = service.applyCompaction(ctx, rt, c, e, &threshold); err == nil {
		t.Fatal("saved setting accepted after input window shrank")
	}
	other := e
	other.Model = "other"
	if err = service.applyCompaction(ctx, rt, c, other, nil); err != nil {
		t.Fatal(err)
	}
	if reserved != nil {
		t.Fatal("previous model reserve leaked")
	}
}

func TestAcceptedTurnKeepsCompactionChoice(t *testing.T) {
	f := newFixture(t)
	service, _, project := testService(t, f)
	c, err := service.Store.CreateChat(service.ctx, project.ID, "fixture", testImage, "2.5.1")
	if err != nil {
		t.Fatal(err)
	}
	e := storage.Execution{Provider: "anthropic", Model: "model"}
	threshold := int64(25000)
	if err = service.Store.SetCompactionThreshold(service.ctx, c.ID, e, &threshold); err != nil {
		t.Fatal(err)
	}
	if _, err = service.Submit(service.ctx, c.ID, "first", "Remember the garden"); err != nil {
		t.Fatal(err)
	}
	threshold = 30000
	if err = service.Store.SetCompactionThreshold(service.ctx, c.ID, e, &threshold); err != nil {
		t.Fatal(err)
	}
	service.turnMu.Lock()
	job := service.jobs[c.ID]
	service.turnMu.Unlock()
	if job == nil || job.compactionThreshold == nil || *job.compactionThreshold != 25000 {
		t.Fatal("later preference changed accepted turn")
	}
}
