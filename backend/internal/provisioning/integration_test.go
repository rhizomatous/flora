package provisioning

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/docker"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

// observedEngine records state transitions without logging container environments
// or endpoint credentials. It forwards each request without retries or delays.
type observedEngine struct {
	Engine
	t *testing.T
}

func (e observedEngine) ContainerList(ctx context.Context, running bool, labels map[string]string) ([]docker.ContainerSummary, error) {
	list, err := e.Engine.ContainerList(ctx, running, labels)
	for _, c := range list {
		e.t.Logf("list running=%t: id=%s state=%s", running, c.ID, c.State)
	}
	return list, err
}

func (e observedEngine) ContainerStop(ctx context.Context, id string, timeoutSeconds int) error {
	err := e.Engine.ContainerStop(ctx, id, timeoutSeconds)
	e.t.Logf("stop id=%s: %v", id, err)
	return err
}

func (e observedEngine) ContainerInspect(ctx context.Context, id string) (docker.ContainerInfo, error) {
	info, err := e.Engine.ContainerInspect(ctx, id)
	e.t.Logf("inspect id=%s: running=%t status=%s err=%v", id, info.State.Running, info.State.Status, err)
	return info, err
}

// This opt-in test runs the real pinned agent image against a real Docker
// daemon, entirely through the Engine API client. It never requests model
// generation. Build the image first:
//
//	docker build -t flora-agent-test:local agent/image
//	FLORA_PROVISIONING_TEST_IMAGE=flora-agent-test:local \
//	  go -C backend test -race -count=1 -v -run TestProvisioningDocker ./internal/provisioning
//
// The test removes only the containers it created, including after failure.
// On native Linux it also proves the agent runs as the backend's own uid, so
// backend-owned storage and checkout files stay writable by both sides.
func TestProvisioningDocker(t *testing.T) {
	image := os.Getenv("FLORA_PROVISIONING_TEST_IMAGE")
	if image == "" {
		t.Skip("set FLORA_PROVISIONING_TEST_IMAGE to a locally built agent image")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Minute)
	defer cancel()
	engine, err := docker.New("")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = engine.Close() })
	if err := engine.Ping(ctx); err != nil {
		t.Skipf("docker daemon unavailable: %v", err)
	}
	img, err := engine.ImageInspect(ctx, image)
	if err != nil {
		t.Fatalf("test image must be built locally first: %v", err)
	}
	var containers []string
	t.Cleanup(func() {
		cleanupCtx, stop := context.WithTimeout(context.Background(), 30*time.Second)
		defer stop()
		for _, id := range containers {
			_ = engine.ContainerRemove(cleanupCtx, id, true)
		}
	})

	store, err := storage.Open(ctx, filepath.Join(t.TempDir(), "data"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	// Prepare a real workspace before releasing the entrypoint to run setup.
	checkout := checkoutFunc(func(ctx context.Context, _ storage.Chat, paths storage.Paths, id string) error {
		file := filepath.Join(paths.Workspace, "checked-out.txt")
		if _, err := os.Stat(file); os.IsNotExist(err) {
			if err := os.WriteFile(file, []byte("checkout\n"), 0644); err != nil {
				return err
			}
		}
		_, err := engine.Exec(ctx, id, "0", []string{"sh", "-c", ": > /home/flora/.flora-github.env; touch /var/lib/flora-checkout.ready"}, nil, io.Discard, io.Discard)
		return err
	})
	network, err := engine.NetworkInspect(ctx, "bridge")
	if err != nil {
		t.Fatal(err)
	}
	cfg := Config{NetworkID: network.ID, BrokerGateway: network.Gateways[0], ImageRef: image, ImageDigest: testDigest, ImageID: img.ID, HarnessVersion: "2.5.1", MaxRunning: 2}
	m, err := New(observedEngine{Engine: engine, t: t}, store, cfg, checkout)
	if err != nil {
		t.Fatal(err)
	}
	// Use the real health check, not the unit-test stub.
	m.health = healthy

	newChatWithSetup := func(title, setup string, environment ...storage.EnvironmentChange) storage.Chat {
		t.Helper()
		project, err := store.CreateProject(ctx, title, storage.Configuration{
			Repositories: []storage.Repository{{Name: "core", URL: "https://github.com/example/core", BaseBranch: "main", Role: "core"}},
			SetupCommand: setup,
		})
		if err != nil {
			t.Fatal(err)
		}
		if len(environment) > 0 {
			if err := store.SaveEnvironment(ctx, "project", project.ID, environment); err != nil {
				t.Fatal(err)
			}
		}
		chat, err := store.CreateChat(ctx, project.ID, title, testDigest, "2.5.1")
		if err != nil {
			t.Fatal(err)
		}
		return chat
	}
	get := func(endpoint Endpoint, auth bool) (int, string) {
		t.Helper()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.URL+"/api/info", nil)
		if err != nil {
			t.Fatal(err)
		}
		if auth {
			req.SetBasicAuth(endpoint.Username, endpoint.Password)
		}
		client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		return resp.StatusCode, string(raw)
	}
	setupRuns := func(chatID string) string {
		t.Helper()
		paths, err := store.Paths(ctx, chatID)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := os.ReadFile(filepath.Join(paths.RuntimeState, "setup", "runs"))
		if err != nil {
			t.Fatal(err)
		}
		return strings.TrimSpace(string(raw))
	}

	t.Run("lifecycle isolation and limits", func(t *testing.T) {
		setup := "printf 'agent-edit\\n' >> /workspace/checked-out.txt && id -u > /home/flora/setup/agent-uid && sudo -n apk add --no-cache jq && git init /workspace && printf 'setup\\n' >> /home/flora/setup/runs && printf marker > /workspace/marker.txt"
		chat := newChatWithSetup("lifecycle", setup)
		endpoint, err := m.Start(ctx, chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		containers = append(containers, endpoint.ContainerID)
		t.Logf("container %s ready at %s", endpoint.ContainerID, endpoint.URL)

		code, body := get(endpoint, false)
		if code != http.StatusUnauthorized {
			t.Fatalf("unauthenticated health: %d %s", code, body)
		}
		code, body = get(endpoint, true)
		if code != http.StatusOK || !strings.Contains(body, `"version":"2.5.1"`) {
			t.Fatalf("authenticated health: %d %s", code, body)
		}

		info, err := engine.ContainerInspect(ctx, endpoint.ContainerID)
		if err != nil {
			t.Fatal(err)
		}
		if info.HostConfig.Privileged {
			t.Fatal("container must not be privileged")
		}
		if info.HostConfig.NanoCPUs != 2e9 || info.HostConfig.Memory != 8<<30 || info.HostConfig.PidsLimit != 512 {
			t.Fatalf("docker-enforced limits: cpus=%d memory=%d pids=%d", info.HostConfig.NanoCPUs, info.HostConfig.Memory, info.HostConfig.PidsLimit)
		}
		paths, err := store.Paths(ctx, chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		if len(info.HostConfig.Binds) != 2 {
			t.Fatalf("binds: %v", info.HostConfig.Binds)
		}
		for _, bind := range info.HostConfig.Binds {
			host, _, _ := strings.Cut(bind, ":")
			if host != paths.Workspace && host != paths.RuntimeState {
				t.Fatalf("unexpected mount %q; only the chat's own directories are allowed", bind)
			}
		}
		if setupRuns(chat.ID) != "setup" {
			t.Fatal("setup must have run once before the runtime started")
		}
		if raw, err := os.ReadFile(filepath.Join(paths.Workspace, "marker.txt")); err != nil || string(raw) != "marker" {
			t.Fatalf("setup workspace output missing: %v %q", err, raw)
		}

		// The agent runs as the backend's uid: it edited the checkout's file,
		// and everything it wrote stays owned by the service account.
		raw, err := os.ReadFile(filepath.Join(paths.Workspace, "checked-out.txt"))
		if err != nil || string(raw) != "checkout\nagent-edit\n" {
			t.Fatalf("agent must edit checkout files in place: %v %q", err, raw)
		}
		agentUID, err := os.ReadFile(filepath.Join(paths.RuntimeState, "setup", "agent-uid"))
		if err != nil {
			t.Fatal(err)
		}
		if strings.TrimSpace(string(agentUID)) != strconv.Itoa(os.Getuid()) {
			t.Fatalf("agent uid %q must equal the backend uid %d", agentUID, os.Getuid())
		}

		// Stop/start the same container: setup runs once per container.
		if err := m.Stop(ctx, chat.ID); err != nil {
			t.Fatal(err)
		}
		endpoint2, err := m.Start(ctx, chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		if endpoint2.ContainerID != endpoint.ContainerID || endpoint2.Password != endpoint.Password {
			t.Fatalf("restart must reuse the container and endpoint: %+v", endpoint2)
		}
		if setupRuns(chat.ID) != "setup" {
			t.Fatal("setup must not rerun on stop/start of the same container")
		}
	})

	t.Run("orphan adoption", func(t *testing.T) {
		// A container created but never bound (process death in the window)
		// is adopted by name after ownership validation on the next start.
		chat := newChatWithSetup("adoption", "git init /workspace")
		paths, err := store.Paths(ctx, chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		orphanID, err := engine.ContainerCreate(ctx, docker.ContainerSpec{
			NetworkID: cfg.NetworkID, ExtraHosts: []string{"flora-github.internal:" + cfg.BrokerGateway, "flora.internal:" + cfg.BrokerGateway},
			Name:  containerName(chat.ID),
			Image: image,
			Env: []string{
				"FLORA_CHECKOUT_REQUIRED=1",
				"OPENCODE_SERVER_PASSWORD=orphan-secret",
				"FLORA_UID=" + strconv.Itoa(os.Getuid()),
				"FLORA_GID=" + strconv.Itoa(os.Getgid()),
				"SETUP_TIMEOUT_SECONDS=600",
			},
			Labels: map[string]string{labelManaged: "true", labelChatID: chat.ID},
			Binds: []string{
				paths.Workspace + ":/workspace",
				paths.RuntimeState + ":/home/flora",
			},
			LoopbackPort: 4096,
		})
		if err != nil {
			t.Fatal(err)
		}
		containers = append(containers, orphanID)
		endpoint, err := m.Start(ctx, chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		if endpoint.ContainerID != orphanID || endpoint.Password != "orphan-secret" {
			t.Fatalf("must adopt the orphan, not replace it: %+v", endpoint)
		}
		if code, _ := get(endpoint, true); code != http.StatusOK {
			t.Fatal("adopted container must become ready")
		}
		if err := m.Stop(ctx, chat.ID); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("postCreate retries only the failed step", func(t *testing.T) {
		project, err := store.CreateProject(ctx, "devcontainer", storage.Configuration{
			Repositories: []storage.Repository{
				{Name: "example/lib", URL: "https://github.com/example/lib.git", BaseBranch: "main", Role: "extra"},
				{Name: "example/app", URL: "https://github.com/example/app.git", BaseBranch: "main", Role: "core"},
			},
			SetupCommand: `test -f repos/example/app/created || exit 41
echo setup >> /home/flora/setup/runs
exit 23`,
		})
		if err != nil {
			t.Fatal(err)
		}
		defaults := storage.ChatImage{Digest: testDigest, HarnessVersion: "2.5.1", Prepare: true, Discover: true}
		chat, err := store.CreateChatRequestWithImage(ctx, project.ID, "test", defaults, "req", "hello", nil, nil, nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = store.AcceptMessage(ctx, chat.ID, "req", "hello"); err != nil {
			t.Fatal(err)
		}
		prep, err := store.Preparation(ctx, chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		hook := `test -f /workspace/checked-out.txt && test "$PWD" = /workspace/repos/example/app || exit 42
echo hook >> /home/flora/setup/runs
if [ ! -f tried ]; then touch tried; exit 17; fi
touch created`
		if err = store.PinPreparedImage(ctx, chat.ID, prep.Attempt, LocalImageDigest(img.ID), strings.Repeat("a", 40), hook); err != nil {
			t.Fatal(err)
		}
		paths, err := store.Paths(ctx, chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.MkdirAll(filepath.Join(paths.Workspace, "repos/example/app"), 0755); err != nil {
			t.Fatal(err)
		}
		containers = append(containers, containerName(chat.ID))
		for _, want := range []int{17, 23} {
			_, err = m.Start(ctx, chat.ID)
			var setupErr *SetupError
			if !errors.As(err, &setupErr) || setupErr.ExitCode != want {
				t.Fatalf("want exit %d, got %v", want, err)
			}
		}
		project.Configuration.SetupCommand = "echo fixed >> /home/flora/setup/runs"
		if err = store.UpdateProject(ctx, project.ID, project.Name, project.Configuration); err != nil {
			t.Fatal(err)
		}
		if _, err = m.Start(ctx, chat.ID); err != nil {
			t.Fatal(err)
		}
		if got := setupRuns(chat.ID); got != "hook\nhook\nsetup\nfixed" {
			t.Fatalf("unexpected runs %q", got)
		}
		if err = m.Stop(ctx, chat.ID); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("clear during checkout and edit after success", func(t *testing.T) {
		chat := newChatWithSetup("clear setup", "echo original >> /home/flora/setup/runs; exit 23")
		containers = append(containers, containerName(chat.ID))
		update := func(command string) error {
			config := storage.Configuration{Repositories: chat.Configuration.Repositories}
			config.SetupCommand = command
			return store.UpdateProject(ctx, chat.ProjectID, "clear setup", config)
		}
		duringCheckout := checkoutFunc(func(ctx context.Context, c storage.Chat, paths storage.Paths, id string) error {
			if err := update(""); err != nil {
				return err
			}
			return checkout(ctx, c, paths, id)
		})
		first, err := New(engine, store, cfg, duringCheckout)
		if err != nil {
			t.Fatal(err)
		}
		_, err = first.Start(ctx, chat.ID)
		var failure *SetupError
		if !errors.As(err, &failure) || failure.ExitCode != 23 {
			t.Fatalf("edit changed in-flight setup: %v", err)
		}
		ready, err := m.Start(ctx, chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		if err := m.Stop(ctx, chat.ID); err != nil {
			t.Fatal(err)
		}
		if err := update("exit 42"); err != nil {
			t.Fatal(err)
		}
		restarted, err := m.Start(ctx, chat.ID)
		if err != nil || restarted.ContainerID != ready.ContainerID || setupRuns(chat.ID) != "original" {
			t.Fatalf("completed setup did not survive restart: %v", err)
		}
		if err := m.Stop(ctx, chat.ID); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("setup failure timeout and explicit retry", func(t *testing.T) {
		isolatedConfig := cfg
		isolatedConfig.MaxRunning = 1000
		isolated, err := New(engine, store, isolatedConfig, checkout)
		if err != nil {
			t.Fatal(err)
		}
		isolated.health = healthy
		m := isolated
		setup := `test "$TASK_REGION" = fixture-region && test "$SERVICE_TOKEN" = fixture_service_secret_124 || exit 42; printf "%s" "$SERVICE_TOKEN"; printf 'setup attempt running\n'; printf 'attempt\n' >> /home/flora/setup/attempts; if [ ! -f /home/flora/setup/retry ]; then touch /home/flora/setup/retry; exit 23; fi`
		chat := newChatWithSetup("setup-failure", setup, storage.EnvironmentChange{Name: "TASK_REGION", Action: "set", Value: "fixture-region"}, storage.EnvironmentChange{Name: "SERVICE_TOKEN", Action: "replace", Value: "fixture_service_secret_124", Secret: true})
		_, err = m.Start(ctx, chat.ID)
		saved, serr := store.Chat(ctx, chat.ID)
		if serr == nil && saved.ContainerID != "" {
			containers = append(containers, saved.ContainerID)
		}
		var setupErr *SetupError
		if !errors.As(err, &setupErr) {
			t.Fatalf("want setup failure, got %v", err)
		}
		if setupErr.ExitCode != 23 || !strings.Contains(setupErr.OutputTail, "setup attempt") {
			t.Fatalf("setup error must carry exit status and output: %+v", setupErr)
		}
		if strings.Contains(setupErr.OutputTail, "fixture_service_secret_124") || !strings.Contains(setupErr.OutputTail, "[redacted]") {
			t.Fatal("setup secret was not redacted")
		}
		if err := store.SaveEnvironment(ctx, "project", chat.ProjectID, []storage.EnvironmentChange{{Name: "SERVICE_TOKEN", Action: "replace", Value: "changed_fixture_secret", Secret: true}}); err != nil {
			t.Fatal(err)
		}
		// Explicit retry: the same failed setup now succeeds.
		endpoint, err := m.Start(ctx, chat.ID)
		if err != nil {
			t.Fatalf("explicit retry must succeed: %v", err)
		}
		if code, _ := get(endpoint, true); code != http.StatusOK {
			t.Fatal("runtime must become ready after retried setup")
		}
		exit, err := engine.Exec(ctx, endpoint.ContainerID, "flora", []string{"sh", "-c", `test "$TASK_REGION" = fixture-region && test "$SERVICE_TOKEN" = fixture_service_secret_124`}, nil, io.Discard, io.Discard)
		if err != nil || exit != 0 {
			t.Fatal("runtime container lost frozen environment")
		}
		requestRuntime := func(path string, body any) []byte {
			t.Helper()
			raw, _ := json.Marshal(body)
			method := "POST"
			if body == nil {
				method = "GET"
			}
			req, err := http.NewRequestWithContext(ctx, method, endpoint.URL+"/api"+path, strings.NewReader(string(raw)))
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Content-Type", "application/json")
			req.SetBasicAuth(endpoint.Username, endpoint.Password)
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			result, err := io.ReadAll(res.Body)
			if err != nil || res.StatusCode < 200 || res.StatusCode >= 300 {
				t.Fatal("runtime execution request failed")
			}
			return result
		}
		rawSession := requestRuntime("/session", map[string]any{})
		var session struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(rawSession, &struct{ Data any }{&session}) != nil || session.ID == "" {
			t.Fatal("runtime session unavailable")
		}
		requestRuntime("/session/"+session.ID+"/shell", map[string]any{"agent": "build", "command": `test "$TASK_REGION" = fixture-region && test "$SERVICE_TOKEN" = fixture_service_secret_124 && printf environment-delivered`})
		rawHistory := requestRuntime("/session/"+session.ID+"/message", nil)
		var history struct {
			Data []struct {
				Type, Status string
				Output       struct{ Output string }
			}
		}
		if json.Unmarshal(rawHistory, &history) != nil {
			t.Fatal("runtime history unavailable")
		}
		delivered := false
		for _, message := range history.Data {
			if message.Type == "shell" && message.Status == "exited" && message.Output.Output == "environment-delivered" {
				delivered = true
			}
		}
		if !delivered {
			t.Fatal("runtime shell did not receive frozen environment")
		}

		if err := m.Stop(ctx, chat.ID); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("setup timeout", func(t *testing.T) {
		short, err := New(engine, store, Config{NetworkID: network.ID, BrokerGateway: network.Gateways[0], ImageRef: image, ImageDigest: testDigest, ImageID: img.ID, HarnessVersion: "2.5.1", SetupTimeout: 3 * time.Second}, nil)
		if err != nil {
			t.Fatal(err)
		}
		short.health = healthy
		chat := newChatWithSetup("setup-timeout", "printf 'attempt\\n' >> /home/flora/setup/attempts; sleep 30")
		_, err = short.Start(ctx, chat.ID)
		saved, serr := store.Chat(ctx, chat.ID)
		if serr == nil && saved.ContainerID != "" {
			containers = append(containers, saved.ContainerID)
		}
		var setupErr *SetupError
		if !errors.As(err, &setupErr) || setupErr.ExitCode != 124 {
			t.Fatalf("want timeout exit 124, got %+v (%v)", setupErr, err)
		}
		// A retry runs setup again and times out again; both attempts persist.
		if _, err := short.Start(ctx, chat.ID); !errors.As(err, &setupErr) {
			t.Fatalf("retry must attempt setup again: %v", err)
		}
		paths, err := store.Paths(ctx, chat.ID)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := os.ReadFile(filepath.Join(paths.RuntimeState, "setup", "attempts"))
		if err != nil || strings.Count(string(raw), "attempt") != 2 {
			t.Fatalf("both attempts must persist: %v %q", err, raw)
		}
	})

	t.Run("setup ignoring SIGTERM is killed", func(t *testing.T) {
		bounded, err := New(engine, store, Config{NetworkID: network.ID, BrokerGateway: network.Gateways[0], ImageRef: image, ImageDigest: testDigest, ImageID: img.ID, HarnessVersion: "2.5.1", SetupTimeout: 2 * time.Second, SetupKillGrace: time.Second}, nil)
		if err != nil {
			t.Fatal(err)
		}
		bounded.health = healthy
		chat := newChatWithSetup("setup-stubborn", `trap '' TERM; printf 'attempt\n' >> /home/flora/setup/attempts; while true; do sleep 1; done`)
		start := time.Now()
		_, err = bounded.Start(ctx, chat.ID)
		saved, serr := store.Chat(ctx, chat.ID)
		if serr == nil && saved.ContainerID != "" {
			containers = append(containers, saved.ContainerID)
		}
		var setupErr *SetupError
		if !errors.As(err, &setupErr) {
			t.Fatalf("want setup failure, got %v", err)
		}
		// 124 is the plain timeout; 137 means the kill grace had to SIGKILL.
		if setupErr.ExitCode != 124 && setupErr.ExitCode != 137 {
			t.Fatalf("want timeout/kill exit, got %+v", setupErr)
		}
		if elapsed := time.Since(start); elapsed > 30*time.Second {
			t.Fatalf("a SIGTERM-ignoring setup must be killed in bounded time, took %s", elapsed)
		}
	})

	t.Run("capacity rejects excess starts", func(t *testing.T) {
		first := newChatWithSetup("capacity-1", "")
		second := newChatWithSetup("capacity-2", "")
		endpoint, err := m.Start(ctx, first.ID)
		if err != nil {
			t.Fatal(err)
		}
		containers = append(containers, endpoint.ContainerID)
		// The lifecycle chat is still running, so the limit of 2 is full.
		if _, err := m.Start(ctx, second.ID); err == nil || !strings.Contains(err.Error(), "capacity") {
			t.Fatalf("over-limit start must be rejected with an explanation: %v", err)
		}
		if err := m.Stop(ctx, first.ID); err != nil {
			t.Fatal(err)
		}
		endpoint2, err := m.Start(ctx, second.ID)
		if err != nil {
			t.Fatalf("start after freeing capacity: %v", err)
		}
		containers = append(containers, endpoint2.ContainerID)
		// Each chat gets its own endpoint password.
		if endpoint2.Password == endpoint.Password {
			t.Fatal("endpoint passwords must be per-container")
		}
		// Alternate the occupied slot without a delay between Stop and Start.
		// Every stopped container must leave capacity for the other chat.
		active, waiting := second, first
		for i := 0; i < 20; i++ {
			if err := m.Stop(ctx, active.ID); err != nil {
				t.Fatal(err)
			}
			if _, err := m.Start(ctx, waiting.ID); err != nil {
				t.Fatalf("slot handoff %d: %v", i, err)
			}
			active, waiting = waiting, active
		}
	})
}

// TestModelMetadataDocker reads the real runtime's provider metadata with a
// placeholder API key. No session is created and no inference is requested.
func TestModelMetadataDocker(t *testing.T) {
	image := os.Getenv("FLORA_PROVISIONING_TEST_IMAGE")
	if image == "" {
		t.Skip("set FLORA_PROVISIONING_TEST_IMAGE to a locally built agent image")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	engine, err := docker.New("")
	if err != nil {
		t.Fatal(err)
	}
	defer engine.Close()
	if err := engine.Ping(ctx); err != nil {
		t.Skipf("docker unavailable: %v", err)
	}
	img, err := engine.ImageInspect(ctx, image)
	if err != nil {
		t.Fatal(err)
	}
	network, err := engine.NetworkInspect(ctx, "bridge")
	if err != nil {
		t.Fatal(err)
	}
	store, err := storage.Open(ctx, filepath.Join(t.TempDir(), "data"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	observer := &metadataDockerEngine{Engine: engine}
	m, err := New(observer, store, Config{NetworkID: network.ID, BrokerGateway: network.Gateways[0], ImageRef: image, ImageDigest: testDigest, ImageID: img.ID, HarnessVersion: "2.5.1"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		for _, id := range observer.ids {
			_ = engine.ContainerRemove(context.Background(), id, true)
		}
	}()
	for _, provider := range []string{"anthropic", "openai", "google"} {
		raw, err := m.ModelMetadata(ctx, storage.Credentials{Provider: provider, ProviderKey: "metadata-only-placeholder"}, testDigest)
		if err != nil {
			t.Fatal(err)
		}
		var catalog struct {
			Connected []string `json:"connected"`
			All       []struct {
				ID     string `json:"id"`
				Models map[string]struct {
					Variants map[string]any `json:"variants"`
				} `json:"models"`
			} `json:"all"`
		}
		if json.Unmarshal(raw, &catalog) != nil || len(catalog.Connected) != 1 || catalog.Connected[0] != provider || strings.Contains(string(raw), "metadata-only-placeholder") {
			t.Fatal("missing connected provider metadata", catalog.Connected)
		}
		if provider != "anthropic" {
			continue
		}
		found := false
		for _, p := range catalog.All {
			if p.ID == "anthropic" {
				_, found = p.Models["claude-sonnet-4-6"].Variants["high"]
			}
		}
		if !found {
			t.Fatal("runtime did not report the model's reasoning variant")
		}
	}
	for _, id := range observer.ids {
		if _, err := engine.ContainerInspect(ctx, id); !docker.IsNotFound(err) {
			t.Fatal("metadata container was not removed")
		}
	}
	t.Log("Pinned OpenCode returned model-specific reasoning metadata and removed its disposable container without inference")
}

type metadataDockerEngine struct {
	Engine
	ids []string
}

func (e *metadataDockerEngine) ContainerCreate(ctx context.Context, spec docker.ContainerSpec) (string, error) {
	id, err := e.Engine.ContainerCreate(ctx, spec)
	if err == nil {
		e.ids = append(e.ids, id)
	}
	return id, err
}
