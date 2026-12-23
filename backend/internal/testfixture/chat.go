package testfixture

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/rhizomatous/flora/backend/internal/auth"
	"github.com/rhizomatous/flora/backend/internal/chat"
	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

// Fixture owns an isolated store and a deterministic runtime used by API and browser tests.
type Fixture struct {
	Store   *storage.Store
	Service *chat.Service
	Auth    *auth.Service
	Token   string
	Project storage.Project
	Close   func()
}

type Provisioner struct {
	store *storage.Store
	url   string
}

func (*Provisioner) Identity() (string, string) {
	return "flora@sha256:" + strings.Repeat("a", 64), "2.5.1"
}
func (p *Provisioner) Start(ctx context.Context, id string) (provisioning.Endpoint, error) {
	if err := p.store.BindRuntime(ctx, id, "browser-container", ""); err != nil {
		return provisioning.Endpoint{}, err
	}
	return p.Endpoint(ctx, id)
}
func (p *Provisioner) Endpoint(ctx context.Context, id string) (provisioning.Endpoint, error) {
	c, err := p.store.Chat(ctx, id)
	if err != nil {
		return provisioning.Endpoint{}, err
	}
	if c.ContainerID == "missing-browser-container" {
		return provisioning.Endpoint{}, &provisioning.ExecutionEndedError{Reason: "The saved container is missing", Missing: true}
	}
	return provisioning.Endpoint{URL: p.url, Username: "opencode", Password: "test-runtime-password", ContainerID: "browser-container"}, nil
}

// Runtime reports deterministic fixture machine states without starting work.
func (p *Provisioner) Runtime(ctx context.Context, id string) (provisioning.RuntimeState, error) {
	c, err := p.store.Chat(ctx, id)
	state := "unknown"
	if c.ContainerID == "missing-browser-container" {
		state = "missing"
	}
	if c.ContainerID == "workspace-stopped" {
		state = "stopped"
	}
	return provisioning.RuntimeState{State: state, ObservedAt: time.Now().UTC(), CollectionError: "Fixture runtime; Docker is not connected."}, err
}
func (*Provisioner) BeginActivity(string)                           {}
func (*Provisioner) EndActivity(string)                             {}
func (*Provisioner) Stop(context.Context, string) error             { return nil }
func (*Provisioner) ConfirmInterrupt(context.Context, string) error { return nil }

// New seeds credentials and a project in directory and starts a fake runtime.
// Call Close before removing directory. Interactive fixtures ask a question on the first turn.
func New(ctx context.Context, directory string, interactive bool, compaction ...bool) (*Fixture, error) {
	ctx, cancel := context.WithCancel(ctx)
	success := false
	defer func() {
		if !success {
			cancel()
		}
	}()
	store, err := storage.OpenWithKeyFile(ctx, filepath.Join(directory, "data"), filepath.Join(directory, "credentials.key"))
	if err != nil {
		return nil, err
	}
	defer func() {
		if !success {
			store.Close()
		}
	}()
	authentication := auth.New(store)
	token, _, err := Bootstrap(ctx, authentication, "browser test password")
	if err != nil {
		return nil, err
	}
	if err := store.SaveCredentials(ctx, storage.Credentials{Provider: "anthropic", Model: "model", ProviderKey: "provider-test-secret", GitHubToken: "github_pat_test-secret"}); err != nil {
		return nil, err
	}
	project, err := store.CreateProject(ctx, "Browser project", storage.Configuration{Repositories: []storage.Repository{{Name: "core", URL: "https://github.com/example/core", BaseBranch: "main", Role: "core"}}})
	if err != nil {
		return nil, err
	}
	if err := store.SaveOnboarding(ctx, storage.Onboarding{Step: "finish", Completed: true, ProjectID: project.ID}); err != nil {
		return nil, err
	}
	var mu sync.Mutex
	history := []json.RawMessage{}
	var model struct{ ID string }
	const form = `{"id":"que_browser","sessionID":"ses_browser","metadata":{"kind":"question"},"fields":[{"type":"string","key":"q0","description":"Continue workspace inspection?","title":"Continue","options":[{"label":"Yes","description":"Continue"}],"custom":false}]}`
	turn := 0
	pending := false
	answer := make(chan struct{})
	events := make(chan string, 10)
	runtime := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, _ := r.BasicAuth()
		if user != "opencode" || pass != "test-runtime-password" {
			w.WriteHeader(401)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/command":
			fmt.Fprint(w, `{"data":[{"name":"review","description":"Review changes","source":"command"},{"name":"init","description":"Create or update AGENTS.md","source":"command"},{"name":"audit","description":"Custom runtime command","source":"command"}]}`)
		case "/api/model":
			type obj = map[string]any
			models := []obj{}
			for _, item := range []struct {
				id, name               string
				input, context, output int
				costIn, costOut        float64
			}{
				{"model", "Installation default", 0, 200000, 64000, 0, 0}, {"claude-sonnet-4-6", "Claude Sonnet 4.6", 0, 0, 0, 3, 15}, {"claude-haiku-4-5", "Claude Haiku 4.5", 0, 0, 0, 1, 5}, {"compaction-fixture", "Compaction fixture", 90000, 100000, 8000, 0, 0}} {
				if item.id == "compaction-fixture" && (len(compaction) == 0 || !compaction[0]) {
					continue
				}
				m := obj{"id": item.id, "name": item.name, "enabled": true, "type": "chat", "providerID": "anthropic", "capabilities": obj{"tools": true, "input": []string{"image", "pdf"}}, "limit": obj{"context": item.context, "input": item.input, "output": item.output}}
				if item.costIn > 0 {
					m["cost"] = []obj{{"input": item.costIn, "output": item.costOut}}
				}
				if item.id == "claude-sonnet-4-6" {
					m["variants"] = []obj{{"id": "low"}, {"id": "medium"}, {"id": "high"}, {"id": "max"}}
				}
				models = append(models, m)
			}
			json.NewEncoder(w).Encode(obj{"data": models})
		case "/api/config":
			docs := []json.RawMessage{json.RawMessage(`{"info":{"model":{"providerID":"anthropic","model":"model"}}}`)}
			if len(compaction) > 0 && compaction[0] {
				chats, _ := store.Chats(r.Context())
				for _, c := range chats {
					if c.SessionID != "ses_browser" {
						continue
					}
					paths, _ := store.Paths(r.Context(), c.ID)
					if raw, err := os.ReadFile(filepath.Join(paths.RuntimeState, storage.MCPRuntimeFile)); err == nil {
						docs = append(docs, json.RawMessage(fmt.Sprintf(`{"info":%s}`, raw)))
					}
				}
			}
			json.NewEncoder(w).Encode(docs)
		case "/api/session":
			if r.Method == "GET" {
				fmt.Fprint(w, `{"data":[]}`)
				return
			}
			fmt.Fprint(w, `{"data":{"id":"ses_browser"}}`)
		case "/api/session/ses_browser/model":
			mu.Lock()
			defer mu.Unlock()
			if json.NewDecoder(r.Body).Decode(&struct{ Model any }{&model}) != nil {
				w.WriteHeader(400)
			}
		case "/api/session/active":
			fmt.Fprint(w, `{"data":{}}`)
		case "/api/experimental/session/ses_browser/wait", "/api/location/reload":
			w.WriteHeader(204)
		case "/api/session/ses_browser/interrupt":
			mu.Lock()
			pending = false
			mu.Unlock()
			fmt.Fprint(w, `true`)
		case "/api/form":
			mu.Lock()
			defer mu.Unlock()
			if pending {
				fmt.Fprint(w, `{"data":[`+form+`]}`)
			} else {
				fmt.Fprint(w, `{"data":[]}`)
			}
		case "/api/session/ses_browser/form/que_browser/reply":
			mu.Lock()
			pending = false
			mu.Unlock()
			close(answer)
			fmt.Fprint(w, `true`)
		case "/api/event":
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprint(w, ": connected\n\n")
			w.(http.Flusher).Flush()
			for {
				select {
				case <-r.Context().Done():
					return
				case event := <-events:
					fmt.Fprintf(w, "data: %s\n\n", event)
					w.(http.Flusher).Flush()
				}
			}
		case "/api/session/ses_browser/message":
			mu.Lock()
			defer mu.Unlock()
			json.NewEncoder(w).Encode(map[string]any{"data": history})
		case "/api/session/ses_browser/prompt", "/api/session/ses_browser/command":
			var input struct {
				Name, Text string
				Files      []struct{ Name, URI string }
			}
			if json.NewDecoder(r.Body).Decode(&input) != nil {
				w.WriteHeader(400)
				return
			}
			if input.Name != "" {
				input.Text = "Runtime expanded " + input.Name + ": " + input.Text
			}
			files := []map[string]string{}
			for _, f := range input.Files {
				mime, data, _ := strings.Cut(strings.TrimPrefix(f.URI, "data:"), ";base64,")
				files = append(files, map[string]string{"name": f.Name, "mime": mime, "data": data})
			}
			mu.Lock()
			turn++
			n := turn
			selected := model.ID
			user, _ := json.Marshal(map[string]any{"id": fmt.Sprintf("user_%d", n), "type": "user", "text": input.Text, "files": files})
			history = append(history, user)
			ask := interactive && n == 1
			if ask {
				pending = true
			}
			mu.Unlock()
			if strings.Contains(input.Text, "control work") {
				<-r.Context().Done()
				return
			}
			if ask {
				events <- `{"type":"form.created","data":{"form":` + form + `}}`
				select {
				case <-r.Context().Done():
					return
				case <-answer:
				}
			}
			select {
			case <-r.Context().Done():
				return
			case <-time.After(750 * time.Millisecond):
			}
			response := json.RawMessage(fmt.Sprintf(`{"id":"assistant_%d","type":"assistant","model":{"providerID":"anthropic","id":%q},"time":{"completed":1},"finish":"stop","content":[{"type":"text","text":"Saved response %d"},{"type":"tool","name":"shell","state":{"status":"completed","input":{"command":"pwd"},"content":[{"type":"text","text":"/workspace\nprovider-test-secret"}]}}]}`, n, selected, n))
			mu.Lock()
			history = append(history, response)
			mu.Unlock()
			w.Write(response)
		default:
			w.WriteHeader(404)
		}
	}))
	svc := chat.New(ctx, store, &Provisioner{store, runtime.URL})

	success = true
	return &Fixture{Store: store, Service: svc, Auth: authentication, Token: token, Project: project, Close: func() { cancel(); runtime.Close(); store.Close() }}, nil
}

func (p *Provisioner) ModelMetadata(ctx context.Context, c storage.Credentials, _ string) (json.RawMessage, error) {
	if c.Provider == "openai" {
		return json.RawMessage(`{"connected":["openai"],"default":{"openai":"gpt-5"},"all":[{"id":"openai","models":{"gpt-5":{"name":"GPT-5","limit":{"context":400000,"output":128000},"cost":{"input":1.25,"output":10},"variants":{"low":{},"medium":{},"high":{}},"capabilities":{"toolcall":true,"input":{"image":true,"pdf":true}}}}}]}`), nil
	}
	if c.Provider == "google" {
		return json.RawMessage(`{"connected":["google"],"default":{"google":"gemini-2.5-pro"},"all":[{"id":"google","models":{"gemini-2.5-pro":{"name":"Gemini 2.5 Pro","limit":{"context":1048576,"output":65536},"cost":{"input":1.25,"output":10},"capabilities":{"toolcall":true,"input":{"image":true,"pdf":true}}}}}]}`), nil
	}

	req, err := http.NewRequestWithContext(ctx, "GET", p.url+"/api/model", nil)
	if err != nil {
		return nil, err
	}
	req.SetBasicAuth("opencode", "test-runtime-password")
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, err
	}
	return provisioning.MetadataV2("/api/model", "anthropic", raw)
}

func (p *Provisioner) CommandMetadata(ctx context.Context, _ storage.Credentials, _ string) (json.RawMessage, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", p.url+"/api/command", nil)
	if err != nil {
		return nil, err
	}
	req.SetBasicAuth("opencode", "test-runtime-password")
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, err
	}
	return provisioning.MetadataV2("/api/command", "anthropic", raw)
}

// Bootstrap exercises ownership exchange before creating a fixture account.
func Bootstrap(ctx context.Context, service *auth.Service, password string) (string, time.Time, error) {
	secret := auth.NewSetupToken()
	if err := service.Store.SaveSetupLink(ctx, auth.TokenHash(secret), service.Now().Add(auth.SetupLinkLifetime), false); err != nil {
		return "", time.Time{}, err
	}
	session, _, err := service.RedeemSetup(ctx, secret)
	if err != nil {
		return "", time.Time{}, err
	}
	return service.Bootstrap(ctx, password, session)
}
