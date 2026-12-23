package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/docker"
	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

// Run with both images present to check a stopped chat across a change of
// installation defaults. No data or runtime session is copied between images.
func TestSavedImageUpgradeDocker(t *testing.T) {
	old, image := os.Getenv("FLORA_CHAT_PREVIOUS_IMAGE"), os.Getenv("FLORA_CHAT_TEST_IMAGE")
	if old == "" || image == "" {
		t.Skip("set FLORA_CHAT_PREVIOUS_IMAGE and FLORA_CHAT_TEST_IMAGE to the two local Flora images")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	t.Cleanup(cancel)
	engine, err := docker.New(os.Getenv("FLORA_CHAT_DOCKER_SOCKET"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { engine.Close() })
	network, err := engine.NetworkInspect(ctx, "bridge")
	if err != nil {
		t.Fatal(err)
	}
	var retained atomic.Bool
	var titles atomic.Int32
	reply := make(chan struct{})
	provider := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if strings.Contains(string(body), "original message") && strings.Contains(string(body), "second message") {
			retained.Store(true)
		}
		var request struct{ Model string }
		if err := json.Unmarshal(body, &request); err != nil {
			t.Error(err)
			return
		}
		answer := "Done"
		if strings.HasPrefix(request.Model, "claude-haiku-") {
			n := titles.Add(1)
			if !strings.Contains(string(body), "fresh message") || strings.Contains(string(body), "Assistant: Done") != (n == 2) {
				t.Errorf("unexpected conversation context in title request %d", n)
			}
			answer = fmt.Sprintf("Chat title %d", n)
		} else if strings.Contains(string(body), "fresh message") {
			select {
			case <-reply:
			case <-r.Context().Done():
				return
			case <-time.After(10 * time.Second):
				t.Error("timed out waiting for the automatic title")
			}
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, data := range []string{
			`{"type":"message_start","message":{"id":"msg_fixture","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4-6","stop_reason":null,"usage":{"input_tokens":10,"output_tokens":0}}}`,
			`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`,
			fmt.Sprintf(`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":%q}}`, answer),
			`{"type":"content_block_stop","index":0}`,
			`{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}`,
			`{"type":"message_stop"}`,
		} {
			var event struct{ Type string }
			if err := json.Unmarshal([]byte(data), &event); err != nil {
				t.Error(err)
				return
			}
			fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event.Type, data)
		}
	}))
	listener, err := net.Listen("tcp4", "0.0.0.0:0")
	if err != nil {
		t.Fatal(err)
	}
	provider.Listener.Close()
	provider.Listener = listener
	provider.Start()
	defer provider.Close()
	host := os.Getenv("FLORA_CHAT_PROVIDER_HOST")
	if host == "" {
		host = "host.docker.internal"
	}
	url := fmt.Sprintf("http://%s:%d/v1", host, listener.Addr().(*net.TCPAddr).Port)
	dir := t.TempDir()
	open := func(ref string) *Service {
		st, err := storage.Open(ctx, dir)
		if err != nil {
			t.Fatal(err)
		}
		img, err := engine.ImageInspect(ctx, ref)
		if err != nil {
			t.Fatal(err)
		}
		manager, err := provisioning.New(providerEngine{engine, url}, st, provisioning.Config{NetworkID: network.ID, BrokerGateway: network.Gateways[0], ImageRef: ref, ImageID: img.ID, ImageDigest: provisioning.LocalImageDigest(img.ID), HarnessVersion: provisioning.RuntimeVersion}, localCheckout{engine, st})
		if err != nil {
			t.Fatal(err)
		}
		return New(ctx, st, manager)
	}
	original := open(old)
	if err := original.Store.SaveCredentials(ctx, storage.Credentials{Provider: "anthropic", Model: "claude-sonnet-4-6", ProviderKey: "offline-test-key", GitHubToken: "github_pat_offline"}); err != nil {
		t.Fatal(err)
	}
	project, err := original.Store.CreateProject(ctx, "Upgrade", storage.Configuration{Repositories: []storage.Repository{{Name: "example/core", URL: "https://github.com/example/core", BaseBranch: "main", Role: "core"}}})
	if err != nil {
		t.Fatal(err)
	}
	create := func(s *Service, key, title string) storage.Chat {
		c, err := s.Create(ctx, project.ID, title, key, key+" message")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = engine.ContainerRemove(ctx, "flora-chat-"+c.ID, true) })
		return c
	}
	first := waitStatus(t, original, create(original, "original", "original").ID, storage.Idle)
	if err := original.Stop(ctx, first.ID); err != nil {
		t.Fatal(err)
	}
	if err := original.Store.Close(); err != nil {
		t.Fatal(err)
	}
	upgraded := open(image)
	defer upgraded.Store.Close()
	if got := upgraded.Models(ctx, first.ID); got.Error != "" {
		t.Fatal(got.Error)
	}
	if _, err := upgraded.Commands(ctx, first.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := upgraded.Submit(ctx, first.ID, "second", "second message"); err != nil {
		t.Fatal(err)
	}
	second := waitStatus(t, upgraded, first.ID, storage.Idle)
	if !retained.Load() || second.ImageDigest != first.ImageDigest || second.HarnessVersion != "2.5.1" || second.SessionID != first.SessionID || second.ContainerID != first.ContainerID {
		t.Fatal("lost original context or changed saved machine")
	}
	fresh := create(upgraded, "fresh", "")
	if fresh.ImageDigest == first.ImageDigest || fresh.HarnessVersion != "2.5.1" {
		t.Fatal("new chat used previous image")
	}
	for deadline := time.Now().Add(5 * time.Second); fresh.Title == "fresh message" && time.Now().Before(deadline); {
		time.Sleep(20 * time.Millisecond)
		fresh, err = upgraded.Store.Chat(ctx, fresh.ID)
		if err != nil {
			t.Fatal(err)
		}
	}
	close(reply)
	if fresh.Title != "Chat title 1" || fresh.Status != storage.Working || titles.Load() != 1 {
		t.Fatalf("early title %q while %s after %d Haiku requests", fresh.Title, fresh.Status, titles.Load())
	}
	fresh = waitStatus(t, upgraded, fresh.ID, storage.Idle)
	fresh, err = upgraded.RegenerateTitle(ctx, fresh.ID, fresh.OrganizationRevision)
	if err != nil {
		t.Fatal(err)
	}
	if fresh.Title != "Chat title 2" || titles.Load() != 2 {
		t.Fatalf("title %q after %d Haiku requests", fresh.Title, titles.Load())
	}
}
