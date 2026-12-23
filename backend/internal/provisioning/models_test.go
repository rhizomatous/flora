package provisioning

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/docker"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type metadataEngine struct {
	*fakeEngine
	port            string
	failStart       bool
	cleanupCanceled bool
}

func (e *metadataEngine) ContainerCreate(ctx context.Context, spec docker.ContainerSpec) (string, error) {
	id, err := e.fakeEngine.ContainerCreate(ctx, spec)
	if err == nil {
		e.mu.Lock()
		e.containers[id].port = e.port
		e.mu.Unlock()
	}
	return id, err
}
func (e *metadataEngine) ContainerStart(ctx context.Context, id string) error {
	if e.failStart {
		return errors.New("start failed")
	}
	return e.fakeEngine.ContainerStart(ctx, id)
}
func (e *metadataEngine) ContainerRemove(ctx context.Context, id string, force bool) error {
	e.cleanupCanceled = ctx.Err() != nil
	return e.fakeEngine.ContainerRemove(ctx, id, force)
}

func TestMetadataContainerIsolationAndCleanup(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, password, ok := r.BasicAuth()
		if !ok || user != "opencode" || password == "" || (r.URL.Path != "/api/model" && r.URL.Path != "/api/command") || r.Method != "GET" {
			t.Error("unexpected metadata request")
			w.WriteHeader(400)
			return
		}
		if r.URL.Path == "/api/command" {
			w.Write([]byte(`{"data":[]}`))
			return
		}
		w.Write([]byte(`{"data":[{"providerID":"anthropic","enabled":true,"type":"chat","id":"model"}]}`))
	}))
	defer server.Close()
	_, port, _ := net.SplitHostPort(server.Listener.Addr().String())
	for _, mode := range []string{"success", "connection discovery", "commands", "start failure", "canceled readiness"} {
		t.Run(mode, func(t *testing.T) {
			base := newFakeEngine()
			m, store := newTestManager(t, base, Config{}, nil)
			engine := &metadataEngine{fakeEngine: base, port: port, failStart: mode == "start failure"}
			m.engine = engine
			ctx := context.Background()
			if mode == "canceled readiness" {
				var cancel context.CancelFunc
				ctx, cancel = context.WithTimeout(ctx, 10*time.Millisecond)
				defer cancel()
				m.health = func(context.Context, string, string) (bool, error) { return false, nil }
			}
			digest, wantID := testDigest, testImageID
			if mode == "success" || mode == "commands" {
				wantID = "sha256:" + strings.Repeat("c", 64)
				base.images[wantID] = wantID
				digest = LocalImageDigest(wantID)
			}
			discover := m.ModelMetadata
			if mode == "commands" {
				discover = m.CommandMetadata
			}
			model := "model"
			if mode == "connection discovery" {
				model = ""
			}
			raw, err := discover(ctx, storage.Credentials{Provider: "anthropic", Model: model, ProviderKey: "provider-key", GitHubToken: "github-must-not-appear"}, digest)
			if mode == "success" || mode == "commands" || mode == "connection discovery" {
				if err != nil || len(raw) == 0 {
					t.Fatal(err)
				}
			} else if err == nil {
				t.Fatal("expected discovery failure")
			}
			if len(base.containers) != 0 || engine.cleanupCanceled {
				t.Fatal("metadata container survived or cleanup inherited cancellation")
			}
			if len(base.created) != 1 {
				t.Fatal("missing metadata instance")
			}
			spec := base.created[0]
			if spec.Image != wantID || len(spec.Binds) != 0 || len(spec.ExtraHosts) != 0 || spec.User != "1000:1000" || spec.WorkingDir != "/tmp" || !spec.AutoRemove || spec.Labels[labelManaged] != "" || spec.LoopbackPort != 4096 {
				t.Fatal("metadata isolation changed")
			}
			if strings.Join(spec.Entrypoint, " ") != "timeout -k 5 45 opencode" || strings.Join(spec.Command, " ") != "serve --hostname 0.0.0.0 --port 4096" {
				t.Fatal("metadata ran a different process")
			}
			if mode == "connection discovery" {
				for _, env := range spec.Env {
					if strings.HasPrefix(env, "OPENCODE_CONFIG_CONTENT=") && strings.Contains(env, `"model"`) {
						t.Fatal("connection discovery forced a model before discovery")
					}
				}
			}
			for _, env := range spec.Env {
				if strings.Contains(env, "github-must-not-appear") || strings.HasPrefix(env, "SETUP_") || strings.HasPrefix(env, "FLORA_CHECKOUT") {
					t.Fatal("metadata received checkout or GitHub configuration")
				}
			}
			chats, err := store.Chats(context.Background())
			if err != nil || len(chats) != 0 {
				t.Fatal("discovery created a chat")
			}
		})
	}
}

func TestRejectIncompatibleRuntimeWithoutFallback(t *testing.T) {
	for _, response := range []string{`{"healthy":true}`, `{"version":"1.2.27"}`, `{"version":"2.5.2"}`, "<html>"} {
		t.Run(response, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				user, password, ok := r.BasicAuth()
				if r.URL.Path != "/api/info" || !ok || user != "opencode" || password != "fixture" {
					t.Error("unexpected health request", r.URL.Path)
				}
				w.Write([]byte(response))
			}))
			defer server.Close()
			if ready, err := healthy(t.Context(), server.URL, "fixture"); ready || !errors.Is(err, ErrRuntimeVersion) {
				t.Fatal(ready, err)
			}
		})
	}
}
