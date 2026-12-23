package chat

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"math"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type ModelOption struct {
	ContextLimit int64    `json:"contextLimit"`
	InputLimit   int64    `json:"inputLimit"`
	OutputLimit  int64    `json:"outputLimit"`
	Provider     string   `json:"provider"`
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Variants     []string `json:"variants"`
	Image        bool     `json:"image"`
	PDF          bool     `json:"pdf"`
	InputPrice   *float64 `json:"inputPrice"`
	OutputPrice  *float64 `json:"outputPrice"`
}
type ModelOptions struct {
	Default storage.Execution `json:"default"`
	Models  []ModelOption     `json:"models"`
	Error   string            `json:"error"`
}
type modelCache struct {
	mu      sync.Mutex
	expires time.Time
	values  map[[32]byte]ModelOptions
}

// runtimeProviders contains only public metadata. Keys and provider options never
// enter the browser response or the model cache.
type runtimeProviders struct {
	Default map[string]string `json:"default"`
	All     []struct {
		ID     string `json:"id"`
		Models map[string]struct {
			Limit struct {
				Context int64 `json:"context"`
				Input   int64 `json:"input"`
				Output  int64 `json:"output"`
			} `json:"limit"`
			Name   string `json:"name"`
			Status string `json:"status"`
			Cost   struct {
				Input  *float64 `json:"input"`
				Output *float64 `json:"output"`
			} `json:"cost"`
			Variants     map[string]json.RawMessage `json:"variants"`
			Capabilities struct {
				ToolCall bool `json:"toolcall"`
				Input    struct {
					Image bool `json:"image"`
					PDF   bool `json:"pdf"`
				} `json:"input"`
			} `json:"capabilities"`
		} `json:"models"`
	} `json:"all"`
	Connected []string `json:"connected"`
}

// Models reads the owning runtime for a running chat. New and stopped chats use
// cached metadata from a disposable instance of the default or saved image.
// Discovery never creates a session or submits a prompt.
func (s *Service) Models(ctx context.Context, chatIDs ...string) ModelOptions {
	credentials, err := s.Store.Credentials(ctx)
	if err != nil || credentials.ProviderKey == "" || credentials.Model == "" {
		return ModelOptions{Models: []ModelOption{}, Error: "Configure a model provider on the Models page."}
	}
	if len(chatIDs) > 0 && chatIDs[0] != "" {
		c, err := s.Store.Chat(ctx, chatIDs[0])
		if err != nil {
			return ModelOptions{Models: []ModelOption{}, Error: "Chat is unavailable."}
		}
		credentials, err = s.Store.ProviderCredentials(ctx, c.Execution)
		if err != nil {
			return ModelOptions{Models: []ModelOption{}, Error: "Configure this chat's model provider on the Models page."}
		}
		return s.modelsForProvider(ctx, credentials, chatIDs...)
	}
	connections, err := s.Store.Providers(ctx)
	if err != nil {
		return ModelOptions{Models: []ModelOption{}, Error: "Model provider configuration is unavailable."}
	}
	result := ModelOptions{Default: storage.Execution{Provider: credentials.Provider, Model: credentials.Model}, Models: []ModelOption{}}
	for _, c := range connections {
		options := s.modelsForProvider(ctx, c)
		result.Models = append(result.Models, options.Models...)
		if options.Error != "" {
			result.Error = options.Error
		}
	}
	return result
}

func (s *Service) modelsForProvider(ctx context.Context, credentials storage.Credentials, chatIDs ...string) ModelOptions {
	fallback := ModelOptions{Default: storage.Execution{Provider: credentials.Provider, Model: credentials.Model}, Models: []ModelOption{{Provider: credentials.Provider, ID: credentials.Model, Name: credentials.Model, Variants: []string{}}}, Error: "Model discovery is unavailable. You can use the installation default or retry."}
	if s.provisioner == nil {
		return fallback
	}
	lookup, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	image, version := s.provisioner.Identity()
	if len(chatIDs) > 0 && chatIDs[0] != "" {
		c, err := s.Store.Chat(lookup, chatIDs[0])
		if err != nil {
			return fallback
		}
		if c.ContainerID != "" && c.Status != storage.Stopped {
			endpoint, err := s.provisioner.Endpoint(lookup, c.ID)
			if errors.Is(err, provisioning.ErrRuntimeVersion) {
				fallback.Error = provisioning.ErrRuntimeVersion.Error()
				return fallback
			}
			if err != nil {
				return fallback
			}
			rt := newRuntime(endpoint)
			defer rt.client.CloseIdleConnections()
			var providers runtimeProviders
			if rt.call(lookup, "GET", "/model", nil, &providers) != nil {
				return fallback
			}
			return providerOptions(providers, fallback)
		}
		image = c.ImageDigest
		version = c.HarnessVersion
	}
	// A changed credential or pinned runtime must not reuse an older discovery.
	identity := sha256.Sum256([]byte(credentials.Provider + "\x00" + credentials.Model + "\x00" + credentials.ProviderKey + "\x00" + image + "\x00" + version))
	s.models.mu.Lock()
	defer s.models.mu.Unlock()
	if !time.Now().Before(s.models.expires) {
		s.models.values = map[[32]byte]ModelOptions{}
		s.models.expires = time.Now().Add(5 * time.Minute)
	}
	if cached, ok := s.models.values[identity]; ok {
		return cached
	}
	raw, err := s.provisioner.ModelMetadata(lookup, credentials, image)
	if errors.Is(err, provisioning.ErrRuntimeVersion) {
		fallback.Error = provisioning.ErrRuntimeVersion.Error()
		return fallback
	}
	if err != nil {
		return fallback
	}
	var providers runtimeProviders
	if json.Unmarshal(raw, &providers) != nil {
		return fallback
	}
	result := providerOptions(providers, fallback)
	if result.Error == "" {
		s.models.values[identity] = result
	}
	return result
}

func providerOptions(providers runtimeProviders, fallback ModelOptions) ModelOptions {
	if !slices.Contains(providers.Connected, fallback.Default.Provider) {
		return fallback
	}
	result := ModelOptions{Default: fallback.Default, Models: []ModelOption{}}
	for _, p := range providers.All {
		if p.ID != fallback.Default.Provider {
			continue
		}
		for id, m := range p.Models {
			if !(storage.Execution{Provider: p.ID, Model: id}).Valid() || !m.Capabilities.ToolCall || m.Status == "deprecated" {
				continue
			}
			variants := []string{}
			for name, raw := range m.Variants {
				var variant struct {
					Disabled bool `json:"disabled"`
				}
				if json.Unmarshal(raw, &variant) == nil && !variant.Disabled && (storage.Execution{Provider: p.ID, Model: id, Variant: name}).Valid() {
					variants = append(variants, name)
				}
			}
			// Keep familiar effort order, while preserving arbitrary runtime variant names.
			order := []string{"none", "minimal", "low", "medium", "high", "xhigh", "max"}
			sort.Slice(variants, func(i, j int) bool {
				a, b := slices.Index(order, variants[i]), slices.Index(order, variants[j])
				if a < 0 {
					a = len(order)
				}
				if b < 0 {
					b = len(order)
				}
				if a == b {
					return variants[i] < variants[j]
				}
				return a < b
			})
			name := m.Name
			if name == "" {
				name = id
			}
			result.Models = append(result.Models, ModelOption{ContextLimit: m.Limit.Context, InputLimit: m.Limit.Input, OutputLimit: m.Limit.Output, Provider: p.ID, ID: id, Name: name, Variants: variants, Image: m.Capabilities.Input.Image, PDF: m.Capabilities.Input.PDF, InputPrice: validModelRate(m.Cost.Input), OutputPrice: validModelRate(m.Cost.Output)})
		}
	}
	if len(result.Models) == 0 {
		return fallback
	}
	sort.Slice(result.Models, func(i, j int) bool {
		if result.Models[i].Name == result.Models[j].Name {
			return result.Models[i].ID < result.Models[j].ID
		}
		return result.Models[i].Name < result.Models[j].Name
	})
	return result
}

// SetChatModel validates and saves the next-message choice without submitting a prompt.
func (s *Service) SetChatModel(ctx context.Context, chatID string, selected storage.Execution, revision int64) (storage.Chat, error) {
	unlock := s.lockOperation(chatID)
	defer unlock()
	c, err := s.Store.Chat(ctx, chatID)
	if err != nil {
		return storage.Chat{}, err
	}
	if c.Execution != selected {
		if err := s.validateExecution(ctx, selected, nil, chatID); err != nil {
			return storage.Chat{}, err
		}
	}
	return s.Store.SetChatExecution(ctx, chatID, selected, revision)
}

func (s *Service) validateExecution(ctx context.Context, selected storage.Execution, attachments []string, chatIDs ...string) error {
	credentials, err := s.Store.ProviderCredentials(ctx, selected)
	if err != nil || credentials.ProviderKey == "" || credentials.Model == "" {
		return &ControlError{Reason: "Configure this model provider on the Models page."}
	}
	if !selected.Valid() {
		return &ControlError{Reason: "Choose an available model."}
	}
	if len(chatIDs) > 0 && chatIDs[0] != "" {
		c, err := s.Store.Chat(ctx, chatIDs[0])
		if err != nil {
			return err
		}
		if c.Execution.Provider != "" && c.Execution.Provider != selected.Provider {
			return &ControlError{Reason: "Choose a model from this chat's provider."}
		}
		if c.Execution == selected && selected.Variant == "" {
			return nil
		}
	}
	// The provider's saved model is usable even when runtime discovery is offline.
	connections, err := s.Store.Providers(ctx)
	if err != nil {
		return err
	}
	for _, c := range connections {
		if c.Provider == selected.Provider {
			credentials = c
			break
		}
	}
	if selected.Model == credentials.Model && selected.Variant == "" {
		return nil
	}
	options := s.modelsForProvider(ctx, credentials, chatIDs...)
	if options.Error != "" {
		return &ControlError{Reason: options.Error}
	}
	for _, m := range options.Models {
		if m.ID != selected.Model {
			continue
		}
		if selected.Variant != "" && !slices.Contains(m.Variants, selected.Variant) {
			return &ControlError{Reason: "This model does not support the selected reasoning effort. Choose an available effort."}
		}
		for _, id := range attachments {
			a, _, err := s.Store.Attachment(ctx, id)
			if err != nil {
				return err
			}
			if strings.HasPrefix(a.MIME, "image/") && !m.Image || a.MIME == "application/pdf" && !m.PDF {
				return &storage.AttachmentError{Reason: "The selected model does not support this attachment. Choose another model or remove the file."}
			}
		}
		return nil
	}
	return &ControlError{Reason: "This model is no longer available. Choose another model."}
}

func validateRuntimeExecution(ctx context.Context, rt *runtime, selected storage.Execution) error {
	var providers runtimeProviders
	if err := rt.call(ctx, "GET", "/model", nil, &providers); err != nil {
		return err
	}
	unavailable := errors.New("selected model or reasoning effort is unavailable in this runtime")
	options := providerOptions(providers, ModelOptions{Default: selected, Error: unavailable.Error()})
	if options.Error != "" {
		return unavailable
	}
	for _, m := range options.Models {
		if m.ID == selected.Model && (selected.Variant == "" || slices.Contains(m.Variants, selected.Variant)) {
			return nil
		}
	}
	return unavailable
}

// Runtime cost fields are USD per million tokens. Preserve absent prices as
// unknown; a reported zero is a valid rate and is not an inference estimate.
func validModelRate(value *float64) *float64 {
	if value == nil || *value < 0 || math.IsInf(*value, 0) || math.IsNaN(*value) {
		return nil
	}
	return value
}

// DiscoverProviderModel uses only metadata from the pinned runtime. Provider
// authentication is checked separately before this model becomes a connection.
func (s *Service) DiscoverProviderModel(ctx context.Context, c storage.Credentials) (string, error) {
	if s.provisioner == nil {
		return "", errors.New("runtime unavailable")
	}
	image, _ := s.provisioner.Identity()
	raw, err := s.provisioner.ModelMetadata(ctx, c, image)
	if err != nil {
		return "", err
	}
	var providers runtimeProviders
	if err := json.Unmarshal(raw, &providers); err != nil {
		return "", err
	}
	options := providerOptions(providers, ModelOptions{Default: storage.Execution{Provider: c.Provider}, Error: "Models unavailable"})
	if options.Error != "" || len(options.Models) == 0 {
		return "", errors.New("models unavailable")
	}
	for _, model := range options.Models {
		if model.ID == providers.Default[c.Provider] {
			return model.ID, nil
		}
	}
	return options.Models[0].ID, nil
}
