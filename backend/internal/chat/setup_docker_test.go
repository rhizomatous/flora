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
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/docker"
	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type staleSetupEngine struct{ providerEngine }

func (e staleSetupEngine) ContainerCreate(ctx context.Context, spec docker.ContainerSpec) (string, error) {
	spec.Env = append(spec.Env, "SETUP_COMMAND=exit 99")
	return e.providerEngine.ContainerCreate(ctx, spec)
}

func TestProjectSetupRetryDocker(t *testing.T) {
	image := os.Getenv("FLORA_CHAT_TEST_IMAGE")
	if image == "" {
		t.Skip("set FLORA_CHAT_TEST_IMAGE to a local agent image")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	engine, err := docker.New(os.Getenv("FLORA_CHAT_DOCKER_SOCKET"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { engine.Close() })
	network, err := engine.NetworkInspect(ctx, "bridge")
	if err != nil {
		t.Fatal(err)
	}
	prompts := []string{"first original prompt", "second original prompt"}
	var delivered [2]atomic.Int32
	provider := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		// Title requests can also include the original prompt.
		if !strings.Contains(string(body), "claude-haiku-") {
			for i, prompt := range prompts {
				delivered[i].Add(int32(strings.Count(string(body), prompt)))
			}
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, data := range []string{
			`{"type":"message_start","message":{"id":"msg_fixture","type":"message","role":"assistant","content":[],"model":"claude-sonnet-4-6","stop_reason":null,"usage":{"input_tokens":10,"output_tokens":0}}}`,
			`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`,
			`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Done"}}`,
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
	store, err := storage.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	img, err := engine.ImageInspect(ctx, image)
	if err != nil {
		t.Fatal(err)
	}
	cfg := provisioning.Config{
		NetworkID: network.ID, BrokerGateway: network.Gateways[0],
		ImageRef: image, ImageID: img.ID, ImageDigest: provisioning.LocalImageDigest(img.ID), HarnessVersion: "2.5.1",
	}
	manager, err := provisioning.New(staleSetupEngine{providerEngine{engine, url}}, store, cfg, localCheckout{engine, store})
	if err != nil {
		t.Fatal(err)
	}
	svc := New(ctx, store, manager)
	if err := store.SaveCredentials(ctx, storage.Credentials{Provider: "anthropic", Model: "claude-sonnet-4-6", ProviderKey: "offline-test-key", GitHubToken: "github_pat_offline"}); err != nil {
		t.Fatal(err)
	}
	project, err := store.CreateProject(ctx, "Setup", storage.Configuration{SetupCommand: "echo broken; echo work > local-edit; exit 23", Repositories: []storage.Repository{{Name: "example/core", URL: "https://github.com/example/core", BaseBranch: "main", Role: "core"}}})
	if err != nil {
		t.Fatal(err)
	}
	wait := func(id string, status storage.Status) storage.Chat {
		t.Helper()
		for {
			c, err := store.Chat(ctx, id)
			if err != nil {
				t.Fatal(err)
			}
			if c.Status == status {
				return c
			}
			if c.Status == storage.Failed {
				t.Fatal(c.StatusReason)
			}
			time.Sleep(100 * time.Millisecond)
		}
	}
	var failed []storage.Chat
	for i, prompt := range prompts {
		key := fmt.Sprintf("chat-%d", i)
		chat, err := svc.Create(ctx, project.ID, key, key, prompt)
		if err != nil {
			t.Fatal(err)
		}
		defer engine.ContainerRemove(context.Background(), "flora-chat-"+chat.ID, true)
		c := wait(chat.ID, storage.Failed)
		if c.ContainerID == "" || !strings.Contains(c.StatusReason, "23") {
			t.Fatal(c.StatusReason)
		}
		failed = append(failed, c)
	}
	project.Configuration.SetupCommand = `test "$(cat local-edit)" = work && test -d .git && echo corrected`
	project.Configuration.Repositories[0].BaseBranch = "other"
	if err := store.UpdateProject(ctx, project.ID, project.Name, project.Configuration); err != nil {
		t.Fatal(err)
	}
	for i, c := range failed {
		prep, err := store.Preparation(ctx, c.ID)
		if err != nil || prep == nil || prep.Outcome != "failed" || delivered[i].Load() != 0 {
			t.Fatal("unexpected execution before Retry", prep, err)
		}
		if err := svc.RetryPreparation(ctx, c.ID, prep.Attempt, false); err != nil {
			t.Fatal(err)
		}
		ready := wait(c.ID, storage.Idle)
		if ready.ContainerID != c.ContainerID || !reflect.DeepEqual(ready.StartingCommits, c.StartingCommits) || !reflect.DeepEqual(ready.Configuration, c.Configuration) {
			t.Fatal("retry changed machine, checkout or chat settings")
		}
		paths, err := store.Paths(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		log, err := os.ReadFile(filepath.Join(paths.Logs, "setup.log"))
		if err != nil || string(log) != "broken\ncorrected\n" {
			t.Fatalf("setup history %q: %v", log, err)
		}
	}
	for i := range delivered {
		if n := delivered[i].Load(); n != 1 {
			t.Fatalf("prompt %d delivered %d times", i, n)
		}
	}
}
