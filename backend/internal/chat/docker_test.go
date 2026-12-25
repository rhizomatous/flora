package chat

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/distribution/reference"
	"github.com/gorilla/websocket"
	"github.com/rhizomatous/flora/backend/internal/devcontainer"
	"github.com/rhizomatous/flora/backend/internal/devcontainer/testrepo"
	"github.com/rhizomatous/flora/backend/internal/docker"
	"github.com/rhizomatous/flora/backend/internal/preparation"
	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type localCheckout struct {
	engine *docker.Client
	store  *storage.Store
}

func (a localCheckout) Revoke(context.Context, string) error { return nil }
func (a localCheckout) Checkout(ctx context.Context, chat storage.Chat, paths storage.Paths, id string) error {
	// No remote GitHub writes or real credentials. The ordinary container tools
	// still initialize a workspace and commit before releasing the setup barrier.
	var out strings.Builder
	info, err := os.Stat(paths.Workspace)
	if err != nil {
		return err
	}
	owner := info.Sys().(*syscall.Stat_t)
	gid := owner.Gid
	if gid == 0 {
		gid = owner.Uid
	}
	user := fmt.Sprintf("%d:%d", owner.Uid, gid)
	if exit, err := a.engine.Exec(ctx, id, user, []string{"sh", "-c", "test -d /workspace/.git"}, nil, io.Discard, io.Discard); err == nil && exit == 0 {
		_, err := a.engine.Exec(ctx, id, "0", []string{"sh", "-c", ": > /home/flora/.flora-github.env; touch /var/lib/flora-checkout.ready"}, nil, io.Discard, io.Discard)
		return err
	}
	exit, err := a.engine.Exec(ctx, id, user, []string{"sh", "-c", "git init -q /workspace && cd /workspace && git config user.email flora@example.test && git config user.name Flora && touch sample && printf 'module example.test/control\\n\\ngo 1.23.0\\n' > go.mod && printf 'package control\\n\\nconst Value = 1\\n' > sample.go && git add sample go.mod sample.go && git commit -qm initial && git rev-parse HEAD"}, nil, &out, io.Discard)
	if err != nil || exit != 0 {
		return fmt.Errorf("local checkout failed")
	}
	if err := a.store.RecordStartingCommit(ctx, chat.ID, chat.Configuration.Repositories[0].Name, strings.TrimSpace(out.String())); err != nil {
		return err
	}
	_, err = a.engine.Exec(ctx, id, "0", []string{"sh", "-c", ": > /home/flora/.flora-github.env; touch /var/lib/flora-checkout.ready"}, nil, io.Discard, io.Discard)
	return err
}

type providerEngine struct {
	*docker.Client
	providerURL string
}

func (p providerEngine) ContainerCreate(ctx context.Context, spec docker.ContainerSpec) (string, error) {
	for i, value := range spec.Env {
		if raw, ok := strings.CutPrefix(value, "OPENCODE_CONFIG_CONTENT="); ok {
			var config map[string]any
			if err := json.Unmarshal([]byte(raw), &config); err != nil {
				return "", err
			}
			config["provider"] = map[string]any{"anthropic": map[string]any{"options": map[string]string{"baseURL": p.providerURL}}}
			b, _ := json.Marshal(config)
			spec.Env[i] = "OPENCODE_CONFIG_CONTENT=" + string(b)
		}
	}
	spec.Env = append(spec.Env, "OPENCODE_DISABLE_MODELS_FETCH=true")
	return p.Client.ContainerCreate(ctx, spec)
}

// TestChatDocker uses the pinned OpenCode server, a real setup/workspace and real
// bash execution. A local Anthropic-compatible fixture supplies deterministic
// responses without contacting a paid model or giving it remote write access.
func TestChatDocker(t *testing.T) {
	image := os.Getenv("FLORA_CHAT_TEST_IMAGE")
	if image == "" {
		t.Skip("set FLORA_CHAT_TEST_IMAGE to a locally built pinned agent image")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 13*time.Minute)
	defer cancel()
	engine, err := docker.New(os.Getenv("FLORA_CHAT_DOCKER_SOCKET"))
	if err != nil {
		t.Fatal(err)
	}
	defer engine.Close()
	img, err := engine.ImageInspect(ctx, image)
	if err != nil {
		t.Fatal("test image is not present")
	}
	store, err := storage.Open(ctx, filepath.Join(t.TempDir(), "data"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	testTypeScript := os.Getenv("FLORA_CHAT_TEST_TYPESCRIPT") == "1"
	var calls atomic.Int32
	var delegated atomic.Bool
	var followupContext atomic.Bool
	questionReplyCaptured := make(chan struct{})
	var releaseQuestion sync.Once
	provider := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			t.Errorf("unexpected provider path %s", r.URL.Path)
			w.WriteHeader(404)
			return
		}
		body, _ := io.ReadAll(r.Body)
		if strings.Contains(string(body), "error marker") {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(401)
			fmt.Fprint(w, `{"type":"error","error":{"type":"authentication_error","message":"offline provider denied"}}`)
			return
		}
		if strings.Contains(string(body), "followup marker") && strings.Contains(string(body), "initial marker") {
			followupContext.Store(true)
		}
		if strings.Contains(string(body), "native command marker") {
			var request struct {
				System json.RawMessage `json:"system"`
			}
			_ = json.Unmarshal(body, &request)
			if !strings.Contains(string(request.System), ".flora-repositories.json") {
				t.Error("native command lost Flora's configured instructions")
			}
		}
		n := calls.Add(1)
		if n == 3 {
			select {
			case <-questionReplyCaptured:
			case <-r.Context().Done():
				return
			}
		}
		w.Header().Set("Content-Type", "text/event-stream")
		send := func(kind string, value any) {
			b, _ := json.Marshal(value)
			fmt.Fprintf(w, "event: %s\ndata: %s\n\n", kind, b)
		}
		send("message_start", map[string]any{"type": "message_start", "message": map[string]any{"id": fmt.Sprintf("msg_test_%d", n), "type": "message", "role": "assistant", "content": []any{}, "model": "claude-sonnet-4-6", "stop_reason": nil, "stop_sequence": nil, "usage": map[string]int{"input_tokens": 10, "output_tokens": 0}}})
		stopReason := "end_turn"
		delegate := strings.Contains(string(body), "delegate marker") && delegated.CompareAndSwap(false, true)
		if delegate || n == 1 || n == 2 || n == 5 || n == 6 || n == 7 || n == 9 || n == 11 || n == 13 {
			stopReason = "tool_use"
			tool, input := "shell", `{"command":"pwd && git status --short","description":"Inspect workspace"}`
			if delegate {
				tool, input = "subagent", `{"agent":"explore","description":"Check garden","prompt":"Inspect the garden."}`
			}
			if n == 1 && testTypeScript {
				input = `{"command":"pwd && git status --short && node proof.js","description":"Run the compiled TypeScript program"}`
			}
			if n == 2 || n == 11 {
				tool, input = "question", `{"questions":[{"header":"Continue","question":"Confirm read-only inspection?","options":[{"label":"Yes","description":"Continue"}]}]}`
			}
			if n == 5 || n == 7 {
				tool, input = "read", `{"path":"/workspace/sample.go"}`
			}
			if n == 6 || n == 9 || n == 13 {
				input = `{"command":"touch /workspace/long-ready; sleep 90; touch /workspace/should-not-exist","description":"Run cancellable long command","timeout":120000}`
			}
			send("content_block_start", map[string]any{"type": "content_block_start", "index": 0, "content_block": map[string]any{"type": "tool_use", "id": fmt.Sprintf("toolu_test_%d", n), "name": tool, "input": map[string]any{}}})
			send("content_block_delta", map[string]any{"type": "content_block_delta", "index": 0, "delta": map[string]string{"type": "input_json_delta", "partial_json": input}})
		} else {
			send("content_block_start", map[string]any{"type": "content_block_start", "index": 0, "content_block": map[string]string{"type": "text", "text": ""}})
			send("content_block_delta", map[string]any{"type": "content_block_delta", "index": 0, "delta": map[string]string{"type": "text_delta", "text": "Workspace inspected. Context retained."}})
		}
		send("content_block_stop", map[string]any{"type": "content_block_stop", "index": 0})
		send("message_delta", map[string]any{"type": "message_delta", "delta": map[string]any{"stop_reason": stopReason, "stop_sequence": nil}, "usage": map[string]int{"output_tokens": 15}})
		send("message_stop", map[string]string{"type": "message_stop"})
	}))
	listener, err := net.Listen("tcp", "0.0.0.0:0")
	if err != nil {
		t.Fatal(err)
	}
	provider.Listener = listener
	provider.Start()
	defer provider.Close()
	port := listener.Addr().(*net.TCPAddr).Port
	providerHost := os.Getenv("FLORA_CHAT_PROVIDER_HOST")
	if providerHost == "" {
		providerHost = "host.docker.internal"
	}
	providerURL := fmt.Sprintf("http://%s:%d/v1", providerHost, port)
	if err := store.SaveCredentials(ctx, storage.Credentials{Provider: "anthropic", Model: "claude-sonnet-4-6", ProviderKey: "offline-test-key", GitHubToken: "github_pat_offline"}); err != nil {
		t.Fatal(err)
	}
	setupCommand := "printf 'setup complete\\n'; echo setup >> /workspace/setup-count; test -f /workspace/sample"
	if testTypeScript {
		setupCommand += ` && test -f post-created && test "$(id -un)" = flora && sudo -n true && test ! -S /var/run/docker.sock && test "$(repo-tool)" = repo-tool-ok &&
            printf '%s\n' 'const result: number = 6 * 7; console.log("typescript-result " + result)' > proof.ts &&
            tsc proof.ts`
	}
	project, err := store.CreateProject(ctx, "Offline integration", storage.Configuration{Repositories: []storage.Repository{{Name: "example/core", URL: "https://github.com/example/core.git", BaseBranch: "main", Role: "core"}}, SetupCommand: setupCommand})
	if err != nil {
		t.Fatal(err)
	}
	network, err := engine.NetworkInspect(ctx, "bridge")
	if err != nil {
		t.Fatal(err)
	}
	manager, err := provisioning.New(providerEngine{engine, providerURL}, store, provisioning.Config{NetworkID: network.ID, BrokerGateway: network.Gateways[0], ImageRef: image, ImageDigest: testImage, ImageID: img.ID, HarnessVersion: "2.5.1", ActivityTimeout: 300 * time.Millisecond}, localCheckout{engine, store})
	if err != nil {
		t.Fatal(err)
	}
	svc := New(ctx, store, manager)
	config := os.Getenv("FLORA_CHAT_TEST_DEVCONTAINER")
	if config != "" {
		if err := engine.UseDevcontainerCache(store); err != nil {
			t.Fatal(err)
		}
		svc.Devcontainers = &devcontainer.Resolver{
			Trusted: map[string]bool{"example/core@main": true},
			Head: func(_ context.Context, repo, branch string) (string, error) {
				if repo != "example/core" || branch != "main" {
					t.Fatal(repo, branch)
				}
				return strings.Repeat("a", 40), nil
			},
			Read:    func(context.Context, string, string) ([]byte, error) { return []byte(config), nil },
			Archive: func(context.Context, string, string) (io.ReadCloser, error) { return testrepo.Archive(config)() },
			Build: func(ctx context.Context, src devcontainer.Source, open func() (io.ReadCloser, error)) (string, error) {
				id, err := engine.BuildDevcontainer(ctx, src, open)
				if err != nil {
					message := err.Error()
					var buildErr *docker.BuildError
					if errors.As(err, &buildErr) {
						message = buildErr.Detail
					}
					t.Logf("Docker build for %s failed: %.1500q", src.Repo, message)
				}
				if _, pinned := src.Base.(reference.Digested); err == nil && pinned {
					// A fresh client has no in-memory results to reuse.
					fresh, err := docker.New(os.Getenv("FLORA_CHAT_DOCKER_SOCKET"))
					if err != nil {
						return "", err
					}
					defer fresh.Close()
					if err := fresh.UseDevcontainerCache(store); err != nil {
						return "", err
					}
					src.Commit = strings.Repeat("b", 40)
					var steps []string
					check := preparation.WithReporter(ctx, func(stage, _ string) { steps = append(steps, stage) })
					reused, reuseErr := fresh.BuildDevcontainer(check, src, func() (io.ReadCloser, error) {
						t.Error("unchanged image downloaded another archive")
						return nil, errors.New("unexpected archive")
					})
					if reuseErr != nil || reused != id || strings.Join(steps, ",") != "Reusing devcontainer" {
						t.Errorf("could not reuse %s: %s, %v, %v", id, reused, reuseErr, steps)
					}
				}
				return id, err
			},
		}
	}
	svc.promptAdmissionTimeout = time.Second
	c, err := svc.Create(ctx, project.ID, "Real runtime", "initial", "initial marker: inspect the workspace without editing")
	if err != nil {
		t.Fatal(err)
	}
	// The deterministic name permits cleanup even if startup fails before the
	// container is bound. It belongs only to this newly created test chat.
	defer func() {
		cleanup, stop := context.WithTimeout(context.Background(), 30*time.Second)
		defer stop()
		_ = engine.ContainerRemove(cleanup, "flora-chat-"+c.ID, true)
	}()
	wait := func() storage.Chat {
		deadline := time.Now().Add(90 * time.Second)
		if config != "" && c.ImagePending {
			deadline = deadline.Add(10 * time.Minute)
		}
		for time.Now().Before(deadline) {
			current, err := store.Chat(ctx, c.ID)
			if err != nil {
				t.Fatal(err)
			}
			if current.Status == storage.Idle {
				return current
			}
			if current.Status == storage.Waiting && current.StatusReason == "Flora needs your answer" {
				// The pinned server may buffer headers until the answer arrives.
				// Saved admission evidence must allow a longer question wait.
				time.Sleep(2 * svc.promptAdmissionTimeout)
				questions, err := svc.Questions(ctx, c.ID)
				if err != nil || len(questions) != 1 {
					t.Fatal("real question unavailable")
				}
				if err := svc.Reply(ctx, c.ID, questions[0].ID, [][]string{{"Yes"}}); err != nil {
					t.Fatal(err)
				}
				captured := false
				until := time.Now().Add(10 * time.Second)
				for time.Now().Before(until) && !captured {
					rows, err := store.Activities(ctx, c.ID, 0, 1000)
					if err != nil {
						t.Fatal(err)
					}
					for _, row := range rows {
						var event runtimeEvent
						_ = json.Unmarshal(row.Payload, &event)
						if row.Kind == "runtime.question.replied" && event.Properties.SessionID == current.SessionID && event.Properties.RequestID == questions[0].ID {
							captured = true
						}
					}
					if !captured {
						time.Sleep(20 * time.Millisecond)
					}
				}
				if !captured {
					t.Fatal("question reply event was not captured during the held turn")
				}
				releaseQuestion.Do(func() { close(questionReplyCaptured) })
				continue
			}
			if current.Status == storage.Failed || current.Status == storage.Waiting {
				messages, _ := store.Messages(ctx, c.ID)
				for _, message := range messages {
					var saved runtimeMessage
					if json.Unmarshal(message.Payload, &saved) == nil && len(saved.Info.Error) > 0 {
						t.Logf("Saved runtime error: %s", saved.Info.Error)
					}
				}
				t.Fatalf("runtime failed: %s", current.StatusReason)
			}
			time.Sleep(100 * time.Millisecond)
		}
		t.Fatal("runtime did not finish")
		return storage.Chat{}
	}
	first := wait()
	if config != "" && (first.ImageDigest == testImage || first.ImagePending) {
		t.Fatal("devcontainer chat used the installation default")
	}
	prep, err := store.Preparation(ctx, c.ID)
	if err != nil || prep == nil || prep.Outcome != "ready" {
		t.Fatal("missing preparation", prep, err)
	}
	if len(prep.Steps) == 0 || !strings.Contains(prep.Steps[len(prep.Steps)-1].Output, "setup complete") {
		t.Fatal("missing setup output")
	}
	if config != "" {
		var steps []string
		for _, step := range prep.Steps {
			steps = append(steps, step.Label)
		}
		if !strings.Contains(strings.Join(steps, ","), "Downloading repository,Building devcontainer,Installing Flora,Starting machine,Checking out repository,Running setup") {
			t.Fatal("unexpected progress", steps)
		}
	}
	c = first
	checkAgentShell(t, ctx, svc, c.ID, testTypeScript)
	if _, err := svc.Submit(ctx, c.ID, "followup", "followup marker: confirm prior context"); err != nil {
		t.Fatal(err)
	}
	second := wait()
	if first.SessionID == "" || first.SessionID != second.SessionID || first.ContainerID != second.ContainerID || len(second.StartingCommits) != 1 || !followupContext.Load() {
		t.Fatal("workspace/session/context not retained")
	}
	for i, action := range []string{"interrupt", "stop"} {
		if _, err := svc.Submit(ctx, c.ID, "long-"+action, "run long command "+action); err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(20 * time.Second)
		ready := false
		for time.Now().Before(deadline) {
			exit, err := engine.Exec(ctx, second.ContainerID, "0", []string{"sh", "-c", "test -f /workspace/long-ready"}, nil, io.Discard, io.Discard)
			if err == nil && exit == 0 {
				ready = true
				break
			}
			time.Sleep(100 * time.Millisecond)
		}
		if !ready {
			t.Fatal("long bash command never started")
		}

		if action == "interrupt" {
			err = svc.Interrupt(ctx, c.ID)
		} else {
			err = svc.Stop(ctx, c.ID)
		}
		if err != nil {
			var processes strings.Builder
			_, _ = engine.Exec(ctx, second.ContainerID, "0", []string{"ps", "-o", "pid,ppid,stat,comm"}, nil, &processes, io.Discard)
			t.Log(processes.String())
			t.Fatalf("%s real command: %v", action, err)
		}
		current, _ := store.Chat(ctx, c.ID)
		info, err := engine.ContainerInspect(ctx, second.ContainerID)
		if err != nil || info.State.Running != (i == 0) || current.ActiveMessageID != "" {
			t.Fatal("incorrect confirmed control state")
		}

		if action == "stop" {
			if err := svc.Stop(ctx, c.ID); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := svc.Submit(ctx, c.ID, "after-"+action, "followup marker: use saved context"); err != nil {
			t.Fatal(err)
		}
		resumed := wait()

		if resumed.ContainerID != second.ContainerID || resumed.SessionID != second.SessionID {
			t.Fatal("resume replaced context")
		}
		var setupCount strings.Builder
		exit, err := engine.Exec(ctx, resumed.ContainerID, "0", []string{"sh", "-c", "test ! -f /workspace/should-not-exist && wc -l < /workspace/setup-count && rm /workspace/long-ready"}, nil, &setupCount, io.Discard)
		if err != nil || exit != 0 || strings.TrimSpace(setupCount.String()) != "1" {
			t.Fatal("command survived control or setup reran")
		}
	}
	if _, err := svc.Submit(ctx, c.ID, "waiting-interrupt", "ask a question"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(20 * time.Second)
	foundQuestion := false
	for time.Now().Before(deadline) {
		questions, _ := svc.Questions(ctx, c.ID)
		if len(questions) == 1 {
			foundQuestion = true
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !foundQuestion {
		t.Fatal("question before interruption unavailable")
	}
	time.Sleep(500 * time.Millisecond)
	if err := svc.EnforceTimeouts(ctx); err != nil {
		t.Fatal(err)
	}
	questionWait, _ := store.Chat(ctx, c.ID)
	if questionWait.Status == storage.Stopped {
		t.Fatal("question wait counted as active execution")
	}
	if err := svc.Interrupt(ctx, c.ID); err != nil {
		t.Fatal("interrupt question: ", err)
	}
	if _, err := svc.Submit(ctx, c.ID, "after-question", "followup marker: new work after question"); err != nil {
		t.Fatal(err)
	}
	wait()
	if _, err := svc.Submit(ctx, c.ID, "timeout-command", "run long command until timeout"); err != nil {
		t.Fatal(err)
	}
	deadline = time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		exit, err := engine.Exec(ctx, second.ContainerID, "0", []string{"sh", "-c", "test -f /workspace/long-ready"}, nil, io.Discard, io.Discard)
		if err == nil && exit == 0 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	time.Sleep(500 * time.Millisecond)
	if err := svc.EnforceTimeouts(ctx); err != nil {
		t.Fatal(err)
	}
	timedOut, _ := store.Chat(ctx, c.ID)
	if timedOut.Status != storage.Stopped || !strings.Contains(timedOut.StatusReason, "limit") {
		t.Fatal("activity timeout did not stop container")
	}
	if _, err := svc.Submit(ctx, c.ID, "after-timeout", "followup marker: new work after timeout"); err != nil {
		t.Fatal(err)
	}
	wait()
	messages, _ := store.Messages(ctx, c.ID)
	foundTool, foundModel := false, false
	for _, m := range messages {
		if strings.Contains(string(m.Payload), "/workspace") && strings.Contains(string(m.Payload), `"tool":"bash"`) &&
			(!testTypeScript || strings.Contains(string(m.Payload), "typescript-result 42")) {
			foundTool = true
		}
		if m.Provider == "anthropic" && m.Model == "claude-sonnet-4-6" {
			foundModel = true
		}
	}
	if !foundTool || !foundModel {
		t.Fatal("real tool output/model metadata were not captured")
	}
	rows, _ := store.Activities(ctx, c.ID, 0, 1000)
	foundSetup := false
	for _, row := range rows {
		if row.Kind == "setup.output" && strings.Contains(string(row.Payload), "setup complete") {
			foundSetup = true
		}
	}
	if !foundSetup {
		t.Fatal("setup output not retained")
	}
	foundBusy, foundAsked, foundReplied := false, false, false
	for _, row := range rows {
		var event runtimeEvent
		_ = json.Unmarshal(row.Payload, &event)
		if event.Properties.SessionID != second.SessionID {
			continue
		}
		if event.Type == "session.status" && event.Properties.Status.Type == "busy" {
			foundBusy = true
		}
		if event.Type == "question.asked" && event.Properties.ID != "" {
			foundAsked = true
		}
		if event.Type == "question.replied" && event.Properties.RequestID != "" {
			foundReplied = true
		}
	}
	if !foundBusy || !foundAsked || !foundReplied {
		t.Fatal("pinned runtime status/question event shapes were not captured")
	}
	exit, err := engine.Exec(ctx, second.ContainerID, "0", []string{"sh", "-c", "sleep 90 >/dev/null 2>&1 &"}, nil, io.Discard, io.Discard)
	if err != nil || exit != 0 {
		t.Fatal("could not create isolated background process")
	}
	verifyCtx, stopVerify := context.WithTimeout(ctx, 300*time.Millisecond)
	err = manager.ConfirmInterrupt(verifyCtx, c.ID)
	stopVerify()
	if err == nil {
		t.Fatal("lingering process incorrectly confirmed quiescent")
	}
	if err := svc.Stop(ctx, c.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Submit(ctx, c.ID, "after-background", "followup marker: new work"); err != nil {
		t.Fatal(err)
	}
	wait()
	commands, err := svc.Commands(ctx, c.ID)
	if err != nil || len(commands) < 2 {
		t.Fatal("native command discovery failed", commands, err)
	}
	for i, input := range []string{"/init native command marker", "/review native command marker"} {
		file, err := store.PutAttachment(ctx, project.ID, fmt.Sprintf("native-attachment-%d", i), "context.txt", []byte("native document marker"))
		if err != nil {
			t.Fatal(err)
		}
		accepted, err := svc.Submit(ctx, c.ID, fmt.Sprintf("native-command-%d", i), input, file.ID)
		if err != nil {
			t.Fatal(err)
		}
		wait()
		saved, err := store.MessageRequest(ctx, c.ID, accepted.Message.RequestID)
		if err != nil {
			t.Fatal(err)
		}
		command := storage.MessageCommand(saved)
		if command == nil || saved.RuntimeMessageID == "" {
			t.Fatal("native command was not linked to expanded history", saved)
		}
		commandEndpoint, err := manager.Endpoint(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		commandRuntime := newRuntime(commandEndpoint)
		defer commandRuntime.client.CloseIdleConnections()
		var history []json.RawMessage
		if err := commandRuntime.call(ctx, "GET", sessionPath(second.SessionID)+"/message", nil, &history); err != nil {
			t.Fatal(err)
		}
		for _, raw := range history {
			var message runtimeMessage
			_ = json.Unmarshal(raw, &message)
			if message.Info.ID == saved.RuntimeMessageID && !strings.Contains(string(raw), "native document marker") {
				t.Fatal("attachment handling differs from the native command path")
			}
		}
		duplicate, err := svc.Submit(ctx, c.ID, saved.RequestID, input, file.ID)
		if err != nil || !duplicate.Duplicate {
			t.Fatal("native command retry failed", err)
		}
	}
	execution := storage.Execution{Provider: "anthropic", Model: "claude-sonnet-4-6"}
	threshold := int64(75000)
	if _, err := svc.SetCompaction(ctx, c.ID, execution, &threshold); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Submit(ctx, c.ID, "delegate", "delegate marker"); err != nil {
		t.Fatal(err)
	}
	wait()
	// Reconnect without any of the live execution events in memory.
	if err := New(ctx, store, manager).ReconcileUsage(ctx); err != nil {
		t.Fatal(err)
	}
	children, err := store.Subagents(ctx, c.ID)
	if err != nil || len(children) != 1 || children[0].ParentID != second.SessionID || children[0].Status != "idle" {
		t.Fatal("missing child session", children, err)
	}
	parentMessages, err := store.Messages(ctx, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	linked := false
	for _, message := range parentMessages {
		var body struct {
			Parts []struct {
				Tool, CallID string
				State        struct{ Metadata struct{ SessionID string } }
			}
		}
		if json.Unmarshal(message.Payload, &body) != nil {
			continue
		}
		for _, part := range body.Parts {
			if part.Tool == "task" && part.CallID != "" && part.State.Metadata.SessionID == children[0].ID {
				linked = true
			}
		}
	}
	if !linked {
		t.Fatal("missing parent tool call for saved child")
	}
	usage, err := store.ChatUsage(ctx, c.ID)
	if err != nil || usage.Collection != "complete" || usage.Input != 10*usage.Steps || usage.Output != 15*usage.Steps || usage.Steps < 1 {
		t.Fatal("incomplete runtime usage", usage, err)
	}
	if _, err := svc.SetCompaction(ctx, c.ID, execution, nil); err != nil {
		t.Fatal(err)
	}
	// Observe the live error schema independently of the prompt worker's terminal
	// snapshot. Its final HTTP response can race the asynchronous SSE notification.
	endpoint, err := manager.Endpoint(ctx, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	errorRuntime := newRuntime(endpoint)
	defer errorRuntime.client.CloseIdleConnections()
	errorCtx, cancelErrors := context.WithCancel(ctx)
	errorReady, errorDone := make(chan error, 1), make(chan error, 1)
	observedError := make(chan json.RawMessage, 1)
	go func() {
		errorDone <- errorRuntime.stream(errorCtx, second.SessionID, errorReady, func(kind string, payload json.RawMessage) error {
			if kind == "session.error" {
				select {
				case observedError <- payload:
				default:
				}
			}
			return nil
		})
	}()
	defer func() { cancelErrors(); <-errorDone }()
	if err := <-errorReady; err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Submit(ctx, c.ID, "provider-failure", "error marker: read-only provider failure"); err != nil {
		t.Fatal(err)
	}
	deadline = time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		current, _ := store.Chat(ctx, c.ID)
		if current.Status == storage.Failed {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	current, _ := store.Chat(ctx, c.ID)
	if current.Status != storage.Failed {
		t.Fatal("real runtime provider rejection was not visible")
	}
	select {
	case raw := <-observedError:
		var event runtimeEvent
		if json.Unmarshal(raw, &event) != nil || event.Properties.SessionID != second.SessionID || !strings.Contains(string(event.Properties.Error), `"type":"provider.`) {
			t.Fatal("pinned session.error schema did not match", string(raw))
		}
	case <-time.After(10 * time.Second):
		t.Fatal("pinned session.error was not observed")
	}
	rows, _ = store.Activities(ctx, c.ID, 0, 1000)
	t.Logf("Pinned OpenCode: %d provider fixture calls, %d saved messages, %d saved events; same session/workspace on follow-up", calls.Load(), len(messages), len(rows))
}

// Check the interactive PTY separately from the agent's non-interactive bash tool.
// The expected output must differ from the command echoed by the terminal.
func checkAgentShell(t *testing.T, ctx context.Context, svc *Service, chatID string, testTypeScript bool) {
	t.Helper()
	shell, err := svc.CreateShell(ctx, chatID)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := svc.CloseShell(ctx, chatID, shell.ID); err != nil {
			t.Error(err)
		}
	}()
	_, ep, err := svc.ShellEndpoint(ctx, chatID, shell.ID)
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(ep.URL)
	if err != nil {
		t.Fatal(err)
	}
	u.Scheme = "ws"
	u.Path = "/api/pty/" + shell.RuntimeID + "/connect"
	u.RawQuery = "directory=%2Fworkspace"
	header := http.Header{}
	header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(ep.Username+":"+ep.Password)))
	conn, _, err := websocket.DefaultDialer.DialContext(ctx, u.String(), header)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	command, want := `printf 'shell=%s:%s' "$(id -un)" "$PWD"`, "shell=flora:/workspace"
	if testTypeScript {
		command, want = "tsc --version && node proof.js", "typescript-result 42"
	}
	// A plain Bash prompt can still run the command if the editor failed to load.
	command = `[[ $BLE_ATTACHED == 1 ]] && ` + command + "; exit"
	if err := conn.WriteMessage(websocket.TextMessage, []byte(command+"\r")); err != nil {
		t.Fatal(err)
	}
	var output strings.Builder
	for !strings.Contains(output.String(), want) {
		_, data, err := conn.ReadMessage()
		if err != nil {
			t.Fatalf("agent terminal: %v, output %q", err, output.String())
		}
		output.Write(data)
	}
	// Let Bash finish before deleting the PTY. Deleting it during command
	// output can leave the interactive shell alive after its tab is gone.
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); {
		shells, err := svc.Shells(ctx, chatID)
		if err != nil {
			t.Fatal(err)
		}
		for _, s := range shells {
			if s.ID == shell.ID && s.State == "ended" {
				return
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("agent terminal did not exit")
}
