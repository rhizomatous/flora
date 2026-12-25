package chat

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"regexp"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type fixtureMachine struct{ *testProvisioner }

func (p fixtureMachine) Start(ctx context.Context, id string) (provisioning.Endpoint, error) {
	ep, err := p.testProvisioner.Start(ctx, id)
	ep.V2 = true
	return ep, err
}

func (p fixtureMachine) Endpoint(ctx context.Context, id string) (provisioning.Endpoint, error) {
	ep, err := p.testProvisioner.Endpoint(ctx, id)
	ep.V2 = true
	return ep, err
}

// OPENCODE_BIN points at the pinned executable. Restart it with the same
// workspace, config and session database, using only a loopback provider.
func TestPinnedCompactionWindow(t *testing.T) {
	binary := os.Getenv("OPENCODE_BIN")
	if binary == "" {
		t.Skip("set OPENCODE_BIN to OpenCode 2.5.1")
	}
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	svc, p, project := testService(t, newFixture(t))
	svc.provisioner = fixtureMachine{p}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	c, err := svc.Store.CreateChat(ctx, project.ID, "fixture", testImage, "2.5.1")
	check(err)
	paths, err := svc.Store.Paths(ctx, c.ID)
	check(err)
	large := storage.Execution{Provider: "anthropic", Model: "claude-sonnet-4-6"}
	small := storage.Execution{Provider: "anthropic", Model: "claude-haiku-4-5"}
	started, release := make(chan struct{}, 1), make(chan struct{})
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Model string }
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
			return
		}
		if body.Model == small.Model {
			select {
			case started <- struct{}{}:
			default:
			}
			select {
			case <-release:
			case <-ctx.Done():
				return
			}
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, data := range []string{
			fmt.Sprintf(`{"type":"message_start","message":{"id":"msg_fixture","type":"message","role":"assistant","content":[],"model":%q,"stop_reason":null,"usage":{"input_tokens":100,"output_tokens":0}}}`, body.Model),
			`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`,
			`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Done"}}`,
			`{"type":"content_block_stop","index":0}`,
			`{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}`,
			`{"type":"message_stop"}`,
		} {
			var event struct{ Type string }
			json.Unmarshal([]byte(data), &event)
			fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event.Type, data)
		}
	}))
	t.Cleanup(provider.Close)
	config, err := json.Marshal(object{
		"model": "anthropic/" + large.Model, "enabled_providers": []string{"anthropic"},
		"autoupdate": false, "share": "disabled",
		"provider": object{"anthropic": object{
			"options": object{"baseURL": provider.URL + "/v1", "apiKey": "offline-fixture"},
			"models": object{
				large.Model: object{"limit": object{"context": 100000, "input": 90000, "output": 8000}},
				small.Model: object{"limit": object{"context": 16001, "output": 4000}},
			},
		}},
	})
	check(err)
	var rt *runtime
	start := func() func() {
		cmd := exec.CommandContext(ctx, binary, "serve", "--hostname", "127.0.0.1", "--port", "0")
		cmd.Dir = paths.Workspace
		cmd.Env = []string{
			"PATH=" + os.Getenv("PATH"), "HOME=" + paths.RuntimeState,
			"OPENCODE_CONFIG_CONTENT=" + string(config), "OPENCODE_SERVER_PASSWORD=runtime_SECRET",
			"OPENCODE_DISABLE_PROJECT_CONFIG=true", "OPENCODE_DISABLE_MODELS_FETCH=true",
		}
		p.url = ""
		stdout, err := cmd.StdoutPipe()
		check(err)
		cmd.Stderr = os.Stderr
		check(cmd.Start())
		lines := bufio.NewScanner(stdout)
		for lines.Scan() {
			p.url = regexp.MustCompile(`http://127\.0\.0\.1:\d+`).FindString(lines.Text())
			if p.url != "" {
				break
			}
		}
		if p.url == "" {
			t.Fatal("missing server address")
		}
		endpoint, err := p.Endpoint(ctx, c.ID)
		check(err)
		endpoint.V2 = true
		rt = newRuntime(endpoint)
		var info struct{ Version string }
		check(rt.raw(ctx, "GET", "/api/info", nil, &info))
		if info.Version != "2.5.1" {
			t.Fatal(info.Version)
		}
		check(validateRuntimeExecution(ctx, rt, large))
		return func() {
			rt.client.CloseIdleConnections()
			cmd.Process.Kill()
			cmd.Wait()
		}
	}
	stop := start()
	defer func() { stop() }()

	selectModel := func(e storage.Execution) {
		t.Helper()
		saved, err := svc.Store.SetChatExecution(ctx, c.ID, e, c.ExecutionRevision)
		check(err)
		c = saved
	}
	set := func(e storage.Execution, n *int64) {
		t.Helper()
		opts, err := svc.SetCompaction(ctx, c.ID, e, n)
		check(err)
		if opts.Default == nil || (n == nil) != (opts.Threshold == nil) || n != nil && (*opts.Default == *n || *opts.Threshold != *n) {
			t.Fatalf("unexpected preference: %+v", opts)
		}
	}
	verify := func(e storage.Execution, limit, trigger int64) {
		t.Helper()
		w, err := rt.window(ctx, c.SessionID)
		check(err)
		if !w.matches(e.Provider, e.Model) || !w.valid() || w.Limit != limit || *w.CompactionTrigger != trigger || *w.Reserve != limit-trigger {
			t.Fatalf("unexpected window for %s: %+v, want %d/%d", e.Model, w, trigger, limit)
		}
	}

	submit := func(id string) {
		t.Helper()
		_, err := svc.Submit(ctx, c.ID, id, "Hello")
		check(err)
	}
	wait := func() {
		t.Helper()
		c = waitStatus(t, svc, c.ID, storage.Idle)
	}
	selectModel(large)
	submit("initial")
	wait()
	preview, _ := v2Bounds(ModelOption{ContextLimit: 100000, InputLimit: 90000})
	verify(large, 90000, *preview.Default)
	custom := int64(25000)
	set(large, &custom)
	submit("custom")
	wait()
	verify(large, 90000, custom)
	opts, err := svc.Compaction(ctx, c.ID)
	check(err)
	if opts.Default == nil || *opts.Default != 74000 || opts.Threshold == nil || *opts.Threshold != custom {
		t.Fatalf("custom trigger replaced the default: %+v", opts)
	}
	selectModel(small)
	submit("switch")
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		c, _ = svc.Store.Chat(ctx, c.ID)
		t.Fatal(c.StatusReason)
	}
	other := int64(11000)
	set(small, &other)
	close(release)
	wait()
	preview, _ = v2Bounds(ModelOption{ContextLimit: 16001})
	verify(small, 16001, *preview.Default)
	submit("small-custom")
	wait()
	verify(small, 16001, other)
	check(svc.Stop(ctx, c.ID))
	stop()
	stop = start()
	submit("restart")
	wait()
	verify(small, 16001, other)
	selectModel(large)
	submit("switch-back")
	wait()
	verify(large, 90000, custom)
	set(large, nil)
	submit("reset")
	wait()
	verify(large, 90000, 74000)
	selectModel(small)
	submit("small-again")
	wait()
	verify(small, 16001, other)
	set(small, nil)
	submit("reset-small")
	wait()
	verify(small, 16001, 13601)
}
