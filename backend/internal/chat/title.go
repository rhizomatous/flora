package chat

import (
	"context"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/redaction"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

// Save completion first so generating a title never holds up a follow-up.
// Saved V1 sessions do not support title regeneration.
func (s *Service) completeTurn(ctx context.Context, c storage.Chat, messageID, reason string, endpoint provisioning.Endpoint, secrets []string) error {
	if err := s.Store.CompleteTurn(ctx, c.ID, messageID, reason); err != nil {
		return err
	}
	if !endpoint.V2 {
		return nil
	}
	if pending, _ := s.Store.ChatTitlePending(ctx, c.ID, messageID); pending {
		go func() {
			rt := newRuntime(endpoint)
			defer rt.client.CloseIdleConnections()
			title := rt.generatedTitle(s.ctx, c.SessionID, c.Title, secrets)
			_ = s.Store.FinishChatTitle(s.ctx, c.ID, title)
		}()
	}
	return nil
}

// An empty title asks OpenCode 2.5.1 to regenerate the existing title from
// conversation history. PATCH waits for generation and returns no content.
// If generation fails, OpenCode can still return success and keep the preview.
func (rt *runtime) generatedTitle(ctx context.Context, sessionID, preview string, secrets []string) string {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	path := sessionPath(sessionID)
	if err := rt.call(ctx, "PATCH", path, map[string]string{"title": ""}, nil); err != nil {
		return ""
	}
	var session struct {
		ID    string `json:"id"`
		Title string `json:"title"`
	}
	if err := rt.call(ctx, "GET", path, nil, &session); err != nil || session.ID != sessionID || session.Title == preview {
		return ""
	}
	title := strings.Join(strings.Fields(redaction.Text(session.Title, secrets...)), " ")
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
