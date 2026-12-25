package chat

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type compactionWindow struct {
	Limit                      int64
	CompactionTrigger, Reserve *int64
	Model                      struct{ ProviderID, ID string }
}

func (w compactionWindow) matches(provider, model string) bool {
	return w.Model.ProviderID == provider && w.Model.ID == model
}

func (w compactionWindow) valid() bool {
	return w.Limit > 0 && w.Limit <= 1e12 && w.CompactionTrigger != nil && w.Reserve != nil &&
		*w.CompactionTrigger > 0 && *w.CompactionTrigger <= w.Limit && *w.Reserve == w.Limit-*w.CompactionTrigger
}

func (rt *runtime) window(ctx context.Context, session string) (compactionWindow, error) {
	var usage struct{ Window compactionWindow }
	err := rt.call(ctx, "GET", "/experimental"+sessionPath(session)+"/context/usage?includeText=false&topItems=1", nil, &usage)
	return usage.Window, err
}

type compactionConfig struct {
	Buffer *int64 `json:"reserved"`
	Auto   *bool
}

func (rt *runtime) compactionConfig(ctx context.Context) (compactionConfig, error) {
	var config struct{ Compaction compactionConfig }
	err := rt.call(ctx, "GET", "/config", nil, &config)
	return config.Compaction, err
}

type compactionKey struct {
	chat, provider, model string
	limit                 int64
}

func (s *Service) compactionPreview(ctx context.Context, c storage.Chat, m ModelOption) Compaction {
	if c.SessionID == "" || c.ContainerID == "" || c.Status == storage.Stopped || s.provisioner == nil {
		return s.previewBounds(c.ID, m)
	}
	lookup, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	endpoint, err := s.provisioner.Endpoint(lookup, c.ID)
	if err != nil {
		return s.previewBounds(c.ID, m)
	}
	rt := newRuntime(endpoint)
	defer rt.client.CloseIdleConnections()
	w, err := rt.window(lookup, c.SessionID)
	if err != nil || !w.matches(m.Provider, m.ID) || !w.valid() {
		return s.previewBounds(c.ID, m)
	}
	if cfg, err := rt.compactionConfig(lookup); err == nil && cfg.Buffer == nil {
		return Compaction{Provider: m.Provider, Model: m.ID, Default: w.CompactionTrigger, Maximum: w.CompactionTrigger}
	}
	m.ContextLimit, m.InputLimit = w.Limit, w.Limit
	return s.previewBounds(c.ID, m)
}

// A custom buffer hides the native default. Only the idle prompt worker
// records defaults, so a concurrent preview cannot cache a half-applied edit.
func (s *Service) nativeDefault(key compactionKey) *int64 {
	value, ok := s.compactionDefaults.Load(key)
	if !ok {
		return nil
	}
	n := value.(int64)
	return &n
}

func (s *Service) previewBounds(chat string, m ModelOption) Compaction {
	if n := s.nativeDefault(compactionKey{chat, m.Provider, m.ID, inputWindow(m)}); n != nil {
		return Compaction{Provider: m.Provider, Model: m.ID, Default: n, Maximum: n}
	}
	bounds, _ := v2Bounds(m)
	return bounds
}

// Context usage follows the last assistant, even after switching models.
// While idle, use an empty session for a different model. Never prompt it
// or change the main session to inspect the selected model's limits.
func (s *Service) applyWindow(ctx context.Context, rt *runtime, c storage.Chat, e storage.Execution, threshold *int64) (err error) {
	if strings.TrimPrefix(c.HarnessVersion, "opencode/") != "2.5.1" || c.SessionID == "" {
		return errors.New("unsupported compaction runtime or missing session")
	}
	session := c.SessionID
	w, err := rt.window(ctx, session)
	if err != nil {
		return err
	}
	if !w.matches(e.Provider, e.Model) {
		var probe struct{ ID string }
		if err := rt.call(ctx, "POST", "/session", object{"model": object{"providerID": e.Provider, "id": e.Model}}, &probe); err != nil {
			return err
		}
		if probe.ID == "" || probe.ID == session {
			return errors.New("invalid compaction session")
		}
		session = probe.ID
		defer func() {
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
			defer cancel()
			err = errors.Join(err, rt.call(cleanup, "DELETE", sessionPath(session), nil, nil))
		}()
		w, err = rt.window(ctx, session)
		if err != nil {
			return err
		}
	}
	if !w.matches(e.Provider, e.Model) || !w.valid() {
		return errors.New("compaction window unavailable")
	}
	return s.configureWindow(ctx, rt, session, compactionKey{c.ID, e.Provider, e.Model, w.Limit}, w, threshold)
}

func (s *Service) configureWindow(ctx context.Context, rt *runtime, session string, key compactionKey, w compactionWindow, threshold *int64) error {
	cfg, err := rt.compactionConfig(ctx)
	if err != nil {
		return err
	}
	if cfg.Auto != nil && !*cfg.Auto {
		return errors.New("automatic compaction disabled")
	}
	baseline := s.nativeDefault(key)
	// An override masks the default after a model switch or service restart.
	// Remove it while idle to learn the new model's actual upper bound.
	if cfg.Buffer != nil && (threshold == nil || baseline == nil) {
		w, err = s.reloadWindow(ctx, rt, session, key, nil, baseline)
		if err != nil {
			return err
		}
		cfg.Buffer = nil
	}
	if cfg.Buffer == nil {
		// A failed reset can leave config cleared while the window still
		// reports the old buffer. A retry must verify the same default.
		if baseline != nil && *baseline != *w.CompactionTrigger {
			return errors.New("runtime did not restore the compaction default")
		}
		baseline = w.CompactionTrigger
		s.compactionDefaults.Store(key, *baseline)
	}
	if threshold == nil {
		return nil
	}
	if *threshold < 1 || *threshold > *baseline {
		return errors.New("invalid compaction threshold")
	}
	buffer := w.Limit - *threshold
	if cfg.Buffer != nil && *cfg.Buffer == buffer {
		if *w.CompactionTrigger != *threshold {
			return errors.New("runtime trigger differs from saved threshold")
		}
		return nil
	}
	_, err = s.reloadWindow(ctx, rt, session, key, &buffer, threshold)
	return err
}

func (s *Service) reloadWindow(ctx context.Context, rt *runtime, session string, key compactionKey, buffer, expected *int64) (compactionWindow, error) {
	var empty compactionWindow
	paths, err := s.Store.Paths(ctx, key.chat)
	if err != nil {
		return empty, err
	}
	if err = provisioning.SetBuffer(paths, buffer); err != nil {
		return empty, err
	}
	// A bind mount can lag a write. Stop reloading once the config matches,
	// then wait for the provider to populate the window. Never retry a prompt.
	for attempt := 0; attempt < 4; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return empty, ctx.Err()
			case <-time.After(time.Duration(attempt) * 100 * time.Millisecond):
			}
		}
		if err = rt.call(ctx, "POST", "/location/reload", nil, nil); err != nil {
			return empty, err
		}
		cfg, err := rt.compactionConfig(ctx)
		if err != nil {
			return empty, err
		}
		if cfg.Auto != nil && !*cfg.Auto {
			return empty, errors.New("automatic compaction disabled")
		}
		if (buffer == nil) != (cfg.Buffer == nil) || buffer != nil && *cfg.Buffer != *buffer {
			continue
		}
		return rt.waitWindow(ctx, session, key, expected)
	}
	return empty, errors.New("runtime did not apply compaction buffer")
}

func (rt *runtime) waitWindow(ctx context.Context, session string, key compactionKey, expected *int64) (compactionWindow, error) {
	for read := 0; read < 20; read++ {
		got, err := rt.window(ctx, session)
		if err != nil {
			return compactionWindow{}, err
		}
		if got.matches(key.provider, key.model) && got.Limit == key.limit && got.valid() && (expected == nil || *got.CompactionTrigger == *expected) {
			return got, nil
		}
		select {
		case <-ctx.Done():
			return compactionWindow{}, ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
	return compactionWindow{}, errors.New("runtime did not apply compaction threshold")
}
