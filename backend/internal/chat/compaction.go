package chat

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type Compaction struct {
	Provider  string `json:"provider"`
	Model     string `json:"model"`
	Threshold *int64 `json:"threshold"`
	Default   *int64 `json:"default"`
	Maximum   *int64 `json:"maximum"`
	Reason    string `json:"reason"`
}

// OpenCode 1.2.27 subtracts reserved only from an explicit input limit.
// Without one, its threshold is context minus capped output and reserved is ignored.
func compactionBounds(m ModelOption) Compaction {
	result := Compaction{Provider: m.Provider, Model: m.ID}
	if m.ContextLimit <= 0 || m.ContextLimit > 1e12 {
		result.Reason = "This model does not report a context limit. Its compaction threshold is unknown."
		return result
	}
	output := min(m.OutputLimit, int64(32000))
	if output <= 0 {
		output = 32000
	}
	reserved := min(int64(20000), output)
	threshold := m.ContextLimit - output
	if m.InputLimit > 0 {
		threshold = m.InputLimit - reserved
	}
	if threshold > 0 {
		result.Default = &threshold
	}
	if m.InputLimit <= 0 {
		result.Reason = "This model has no explicit input limit. OpenCode 1.2.27 ignores custom compaction reserves for it."
	} else if m.InputLimit > m.ContextLimit || threshold <= 0 {
		result.Reason = "This model reports incompatible input and context limits. Custom compaction is unavailable."
	} else {
		result.Maximum = &threshold
	}
	return result
}

// V2 uses the smaller positive input/context limit. Its default buffer is
// 15% with a 16,000 token floor on windows of at least 32,000 tokens.
func v2Bounds(m ModelOption) (Compaction, int64) {
	window := m.ContextLimit
	if m.InputLimit > 0 && (window <= 0 || m.InputLimit < window) {
		window = m.InputLimit
	}
	result := Compaction{Provider: m.Provider, Model: m.ID}
	if window <= 0 || window > 1e12 {
		result.Reason = "This model does not report a usable input limit."
		return result, 0
	}
	buffer := window * 15 / 100
	if window >= 32000 {
		buffer = max(buffer, 16000)
	}
	threshold := window - buffer
	result.Default = &threshold
	result.Maximum = &threshold
	return result, window
}

func (s *Service) Compaction(ctx context.Context, id string) (Compaction, error) {
	c, err := s.Store.Chat(ctx, id)
	if err != nil {
		return Compaction{}, err
	}
	e := c.Execution
	options := s.Models(ctx, id)
	if e.Model == "" {
		e = options.Default
	}
	result := Compaction{Provider: e.Provider, Model: e.Model, Reason: options.Error}
	if version := strings.TrimPrefix(c.HarnessVersion, "opencode/"); version != "1.2.27" && version != "2.5.1" {
		result.Reason = "Custom compaction is not verified for this chat's OpenCode version."
	} else if options.Error == "" {
		for _, m := range options.Models {
			if m.Provider == e.Provider && m.ID == e.Model {
				if version == "2.5.1" {
					result, _ = v2Bounds(m)
				} else {
					result = compactionBounds(m)
				}
				break
			}
		}
		if result.Default == nil && result.Reason == "" {
			result.Reason = "This model's compaction limits are unavailable. Retry model discovery."
		}
	}
	result.Threshold, err = s.Store.CompactionThreshold(ctx, id, e)
	return result, err
}

func (s *Service) SetCompaction(ctx context.Context, id string, e storage.Execution, threshold *int64) (Compaction, error) {
	unlock := s.lockOperation(id)
	defer unlock()
	options, err := s.Compaction(ctx, id)
	if err != nil {
		return options, err
	}
	if e.Provider != options.Provider || e.Model != options.Model {
		return options, storage.ErrStale
	}
	if threshold != nil && (options.Maximum == nil || *threshold < 1 || *threshold > *options.Maximum) {
		reason := options.Reason
		if reason == "" {
			reason = "Choose a positive token threshold no later than the agent default."
		}
		return options, &ControlError{Reason: reason}
	}
	if err = s.Store.SetCompactionThreshold(ctx, id, e, threshold); err != nil {
		return options, err
	}
	options.Threshold = threshold
	return options, nil
}

// Apply the model-specific choice captured at acceptance while the session is idle.
// Child sessions share this runtime reserve, including when they use another model.
// Global config belongs to this chat's isolated runtime and survives process restart.
// Re-read actual model limits so metadata changes cannot silently weaken the reserve.
func (s *Service) applyCompaction(ctx context.Context, rt *runtime, c storage.Chat, e storage.Execution, threshold *int64) error {
	var err error
	var config struct {
		Compaction struct {
			Reserved *int64 `json:"reserved"`
			Auto     *bool  `json:"auto"`
		} `json:"compaction"`
	}
	if err = rt.call(ctx, "GET", "/config", nil, &config); err != nil {
		return err
	}
	// Untouched runtimes retain their native defaults without a configuration write.
	if threshold == nil && config.Compaction.Reserved == nil {
		return nil
	}
	if version := strings.TrimPrefix(c.HarnessVersion, "opencode/"); version != "1.2.27" && version != "2.5.1" {
		return errors.New("compaction runtime version is unsupported")
	}
	var providers runtimeProviders
	if err = rt.call(ctx, "GET", "/provider", nil, &providers); err != nil {
		return err
	}
	for _, p := range providers.All {
		if p.ID != e.Provider {
			continue
		}
		m, ok := p.Models[e.Model]
		if !ok {
			break
		}
		option := ModelOption{Provider: e.Provider, ID: e.Model, ContextLimit: m.Limit.Context, InputLimit: m.Limit.Input, OutputLimit: m.Limit.Output}
		if rt.endpoint.V2 {
			var buffer *int64
			if threshold != nil {
				bounds, window := v2Bounds(option)
				if bounds.Maximum == nil || *threshold < 1 || *threshold > *bounds.Maximum || config.Compaction.Auto != nil && !*config.Compaction.Auto {
					return errors.New("invalid compaction threshold")
				}
				n := window - *threshold
				buffer = &n
				if current := config.Compaction.Reserved; current != nil && *current == n {
					return nil
				}
			}
			paths, err := s.Store.Paths(ctx, c.ID)
			if err != nil {
				return err
			}
			if err = provisioning.SetBuffer(paths, buffer); err != nil {
				return err
			}
			// A bind mount can still expose the preceding file on the first
			// reload. Retry only the idle configuration read, never the prompt.
			for attempt := 0; attempt < 4; attempt++ {
				if attempt > 0 {
					select {
					case <-ctx.Done():
						return ctx.Err()
					case <-time.After(time.Duration(attempt) * 100 * time.Millisecond):
					}
				}
				if err = rt.call(ctx, "POST", "/location/reload", nil, nil); err != nil {
					return err
				}
				config.Compaction.Reserved = nil
				if err = rt.call(ctx, "GET", "/config", nil, &config); err != nil {
					return err
				}
				got := config.Compaction.Reserved
				if got == nil && buffer == nil || got != nil && buffer != nil && *got == *buffer {
					return nil
				}
			}
			return errors.New("runtime did not apply compaction buffer")
		}
		bounds := compactionBounds(option)
		output := min(m.Limit.Output, int64(32000))
		if output <= 0 {
			output = 32000
		}
		reserved := min(int64(20000), output)
		if threshold != nil {
			if bounds.Maximum == nil || *threshold < 1 || *threshold > *bounds.Maximum || config.Compaction.Auto != nil && !*config.Compaction.Auto {
				return errors.New("saved compaction threshold is unavailable for this model")
			}
			reserved = m.Limit.Input - *threshold
		}
		if config.Compaction.Reserved != nil && *config.Compaction.Reserved == reserved {
			return nil
		}
		if err = rt.call(ctx, "PATCH", "/global/config", map[string]any{"compaction": map[string]int64{"reserved": reserved}}, nil); err != nil {
			return err
		}
		// Global updates dispose instances asynchronously; wait for disposal before confirming the read.
		if err = rt.call(ctx, "POST", "/instance/dispose", nil, nil); err != nil {
			return err
		}
		if err = rt.call(ctx, "GET", "/config", nil, &config); err != nil {
			return err
		}
		if config.Compaction.Reserved == nil || *config.Compaction.Reserved != reserved {
			return errors.New("runtime did not apply compaction reserve")
		}
		return nil
	}
	return errors.New("compaction model metadata is unavailable")
}
