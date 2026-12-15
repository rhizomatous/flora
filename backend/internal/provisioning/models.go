package provisioning

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/rhizomatous/flora/backend/internal/docker"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

// The bundled OpenCode catalog predates these models. Register a title-only
// alias so a fresh machine can use them before its first catalog refresh.
// Disabling tool calls keeps the alias out of Flora's coding model choices.
func configureTitleModel(config map[string]any, provider string) {
	model := map[string]any{"tool_call": false, "temperature": false}
	switch provider {
	case "anthropic":
		model["id"] = "claude-haiku-5-5"
	case "openai":
		model["id"] = "gpt-6-luna"
		model["options"] = map[string]string{"reasoningEffort": "none"}
	case "google":
		model["id"] = "gemini-3.5-flash-lite"
	default:
		return
	}
	config["provider"] = map[string]any{
		provider: map[string]any{"models": map[string]any{"flora-title": model}},
	}
	config["agent"] = map[string]any{"title": map[string]string{"model": provider + "/flora-title"}}
}

// ModelMetadata boots only OpenCode's server from the specified pinned image. It has no
// host mounts, checkout, setup command, GitHub credentials, or saved sessions.
// The process deadline and AutoRemove also bound its lifetime if Flora exits.
func (m *Manager) ModelMetadata(ctx context.Context, credentials storage.Credentials, imageDigest string) (json.RawMessage, error) {
	return m.runtimeMetadata(ctx, credentials, imageDigest, "/provider")
}

// CommandMetadata reads the selected runtime's command registry without starting a chat.
func (m *Manager) CommandMetadata(ctx context.Context, credentials storage.Credentials, imageDigest string) (json.RawMessage, error) {
	return m.runtimeMetadata(ctx, credentials, imageDigest, "/command")
}

func (m *Manager) runtimeMetadata(ctx context.Context, credentials storage.Credentials, imageDigest, requested string) (result json.RawMessage, err error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	keyName := map[string]string{"anthropic": "ANTHROPIC_API_KEY", "openai": "OPENAI_API_KEY", "google": "GOOGLE_GENERATIVE_AI_API_KEY"}[credentials.Provider]
	if keyName == "" || credentials.ProviderKey == "" {
		return nil, errors.New("model provider is not configured")
	}
	image, err := m.resolveImage(ctx, imageDigest, true)
	if err != nil {
		return nil, err
	}
	password, err := docker.NewPassword()
	if err != nil {
		return nil, err
	}
	configuration := map[string]any{"enabled_providers": []string{credentials.Provider}}
	if credentials.Model != "" {
		configuration["model"] = credentials.Provider + "/" + credentials.Model
		configuration["small_model"] = configuration["model"]
	}
	config, _ := json.Marshal(configuration)
	spec := docker.ContainerSpec{
		Name: "flora-models-" + rand.Text(), Image: image, NetworkID: m.cfg.NetworkID,
		Entrypoint: []string{"timeout", "-k", "5", "45", "opencode"}, Command: []string{"serve", "--hostname", "0.0.0.0", "--port", "4096"},
		User: "1000:1000", WorkingDir: "/tmp", AutoRemove: true,
		Env:    []string{"OPENCODE_SERVER_PASSWORD=" + password, keyName + "=" + credentials.ProviderKey, "OPENCODE_CONFIG_CONTENT=" + string(config)},
		Labels: map[string]string{"flora.model-discovery": "true"}, LoopbackPort: runtimePort, NanoCPUs: 1e9, MemoryBytes: 1 << 30, PidsLimit: 128,
	}
	id, err := m.engine.ContainerCreate(ctx, spec)
	if err != nil {
		return nil, err
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		removeErr := m.engine.ContainerRemove(cleanup, id, true)
		if removeErr != nil && !docker.IsNotFound(removeErr) {
			result = nil
			err = errors.New("runtime discovery cleanup failed")
		}
	}()
	if err = m.engine.ContainerStart(ctx, id); err != nil {
		return nil, err
	}
	client := &http.Client{Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	defer client.CloseIdleConnections()
	for {
		route := requested
		info, inspectErr := m.engine.ContainerInspect(ctx, id)
		if inspectErr != nil || !info.State.Running {
			return nil, errors.New("runtime discovery runtime is unavailable")
		}
		v2 := info.EnvValue("FLORA_OPENCODE_VERSION") == "2.5.1"
		if address := info.LoopbackAddress(runtimePort); address != "" && m.ready(ctx, "http://"+address, password, v2) {
			if v2 {
				if route == "/provider" {
					route = "/model"
				}
				route = "/api" + route
			}
			req, requestErr := http.NewRequestWithContext(ctx, "GET", "http://"+address+route, nil)
			if requestErr != nil {
				return nil, requestErr
			}
			req.SetBasicAuth("opencode", password)
			response, callErr := client.Do(req)
			if callErr != nil {
				return nil, errors.New("runtime discovery response is unavailable")
			}

			if response.StatusCode != 200 {
				response.Body.Close()
				return nil, errors.New("runtime discovery request failed")
			}
			raw, readErr := io.ReadAll(io.LimitReader(response.Body, (16<<20)+1))
			response.Body.Close()
			if readErr != nil || len(raw) > 16<<20 || !json.Valid(raw) {
				return nil, errors.New("runtime discovery response is incomplete")
			}
			if v2 {
				if route != "/api/model" || ModelSnapshotReady(raw, credentials.Provider) {
					return MetadataV2(route, credentials.Provider, raw)
				}
			} else {
				return json.RawMessage(raw), nil
			}
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(readyPollStep):
		}
	}
}
