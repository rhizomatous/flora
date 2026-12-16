package chat

import (
	"context"
	"encoding/json"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/redaction"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func (s *Service) captureTitle(ctx context.Context, chatID, messageID string, raw json.RawMessage, secrets []string) {
	var event struct{ Properties struct{ Title string } }
	if json.Unmarshal(raw, &event) != nil {
		return
	}
	if pending, _ := s.Store.ChatTitlePending(ctx, chatID, messageID); pending {
		_ = s.Store.FinishChatTitle(ctx, chatID, cleanTitle(event.Properties.Title, secrets))
	}
}

// A fast reply can close the event stream before OpenCode publishes the title.
// Read the saved session in the background without starting another generation.
func (s *Service) completeTurn(ctx context.Context, c storage.Chat, messageID, reason string, endpoint provisioning.Endpoint, secrets []string) error {
	if err := s.Store.CompleteTurn(ctx, c.ID, messageID, reason); err != nil {
		return err
	}
	if !endpoint.V2 {
		return nil
	}
	if pending, _ := s.Store.ChatTitlePending(ctx, c.ID, messageID); pending {
		go s.readLateTitle(c, messageID, endpoint, secrets)
	}
	return nil
}

func (s *Service) readLateTitle(c storage.Chat, messageID string, endpoint provisioning.Endpoint, secrets []string) {
	ctx, cancel := context.WithTimeout(s.ctx, 15*time.Second)
	defer cancel()
	rt := newRuntime(endpoint)
	defer rt.client.CloseIdleConnections()
	for delay := 250 * time.Millisecond; ; delay *= 2 {
		title := cleanTitle(rt.sessionTitle(ctx, c.SessionID), secrets)
		if title != "" || delay >= 8*time.Second {
			_ = s.Store.FinishChatTitle(s.ctx, c.ID, title)
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		if pending, _ := s.Store.ChatTitlePending(ctx, c.ID, messageID); !pending {
			return
		}
	}
}

func CanRegenerateTitle(c storage.Chat) bool {
	return c.SessionID != "" && c.Status != storage.Stopped && strings.TrimPrefix(c.HarnessVersion, "opencode/") == "2.5.1"
}

func (s *Service) RegenerateTitle(ctx context.Context, id string, revision int64) (storage.Chat, error) {
	c, err := s.Store.Chat(ctx, id)
	if err != nil {
		return storage.Chat{}, err
	}
	if c.OrganizationRevision != revision {
		return storage.Chat{}, storage.ErrStale
	}
	unavailable := &ControlError{Reason: "Title regeneration is unavailable for this chat."}
	if !CanRegenerateTitle(c) || s.provisioner == nil {
		return storage.Chat{}, unavailable
	}
	if _, loaded := s.regenerating.LoadOrStore(c.ID, true); loaded {
		return storage.Chat{}, &ControlError{Reason: "This chat title is already being regenerated."}
	}
	defer s.regenerating.Delete(c.ID)
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	endpoint, err := s.provisioner.Endpoint(ctx, c.ID)
	if err != nil || !endpoint.V2 {
		return storage.Chat{}, unavailable
	}
	// Ignore rename events from this request. Only the revision-checked save
	// below may replace the title the user saw when starting regeneration.
	if err := s.Store.FinishChatTitle(ctx, c.ID, ""); err != nil {
		return storage.Chat{}, err
	}
	rt := newRuntime(endpoint)
	defer rt.client.CloseIdleConnections()
	failed := &ControlError{Reason: "Could not regenerate the chat title. Try again."}
	// OpenCode uses conversation history only when the session already has
	// a title. Manual edits live in Flora, so supply the current one first.
	if err := rt.call(ctx, "PATCH", sessionPath(c.SessionID), map[string]string{"title": c.Title}, nil); err != nil {
		return storage.Chat{}, failed
	}
	secrets := redaction.Values(ctx, s.Store, c.ID, endpoint.Password, endpoint.ProviderKey)
	title := rt.generatedTitle(ctx, c.SessionID, c.Title, secrets)
	if title == "" {
		return storage.Chat{}, failed
	}
	return s.Store.OrganizeChat(ctx, c.ID, storage.ChatOrganization{Revision: &revision, Title: &title})
}

// An empty title asks OpenCode 2.5.1 to regenerate the existing title from
// conversation history. PATCH waits for generation and returns no content.
// If generation fails, OpenCode can still return success and keep the previous title.
func (rt *runtime) generatedTitle(ctx context.Context, sessionID, previous string, secrets []string) string {
	if err := rt.call(ctx, "PATCH", sessionPath(sessionID), map[string]string{"title": ""}, nil); err != nil {
		return ""
	}
	title := rt.sessionTitle(ctx, sessionID)
	if title == previous {
		return ""
	}
	return cleanTitle(title, secrets)
}

func (rt *runtime) sessionTitle(ctx context.Context, sessionID string) string {
	var session struct {
		ID    string `json:"id"`
		Title string `json:"title"`
	}
	if err := rt.call(ctx, "GET", sessionPath(sessionID), nil, &session); err != nil || session.ID != sessionID {
		return ""
	}
	return session.Title
}

func cleanTitle(raw string, secrets []string) string {
	if stamp, ok := strings.CutPrefix(raw, "New session - "); ok {
		if _, err := time.Parse(time.RFC3339Nano, stamp); err == nil {
			return ""
		}
	}
	title := strings.Join(strings.Fields(redaction.Text(raw, secrets...)), " ")
	// OpenCode limits characters, while Flora limits UTF-8 bytes.
	if len(title) > 200 {
		end := 200 - len("…")
		for !utf8.RuneStart(title[end]) {
			end--
		}
		return title[:end] + "…"
	}
	return title
}
