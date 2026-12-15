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

// OpenCode generates a title independently of the prompt response. Only read
// it after a confirmed completion, without keeping the turn active while we wait.
func (s *Service) completeTurn(ctx context.Context, c storage.Chat, messageID, reason string, endpoint provisioning.Endpoint, secrets []string) error {
	if err := s.Store.CompleteTurn(ctx, c.ID, messageID, reason); err != nil {
		return err
	}
	if pending, _ := s.Store.ChatTitlePending(ctx, c.ID, messageID); pending {
		go func() {
			rt := newRuntime(endpoint)
			defer rt.client.CloseIdleConnections()
			title := rt.generatedTitle(s.ctx, c.SessionID, secrets)
			_ = s.Store.FinishChatTitle(s.ctx, c.ID, title)
		}()
	}
	return nil
}

func (rt *runtime) generatedTitle(ctx context.Context, sessionID string, secrets []string) string {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	for delay := 250 * time.Millisecond; ; delay = min(2*delay, 4*time.Second) {
		var session struct {
			ID    string `json:"id"`
			Title string `json:"title"`
		}
		if err := rt.call(ctx, "GET", sessionPath(sessionID), nil, &session); err != nil || session.ID != sessionID {
			return ""
		}
		// OpenCode 1.2.27 assigns new root sessions a timestamp until the title is ready.
		if !strings.HasPrefix(session.Title, "New session - ") {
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
		select {
		case <-ctx.Done():
			return ""
		case <-time.After(delay):
		}
	}
}
