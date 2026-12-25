package chat

import (
	"context"
	"time"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

// Only the root session's last measured step occupies the composer window.
// Measured includes cache reads and writes. OpenCode splits generated tokens
// into output and reasoning. A zero prompt means there is no measured step yet.
func (s *Service) captureContext(ctx context.Context, rt *runtime, c storage.Chat) bool {
	var usage struct {
		SessionID string
		Window    struct {
			Measured, LastOutput, LastReasoning *int64
			Limit                               int64
			Model                               struct{ ProviderID, ID string }
		}
	}
	path := "/experimental" + sessionPath(c.SessionID) + "/context/usage?includeText=false&topItems=1"
	if usageCall(ctx, rt, "GET", path, nil, &usage) != nil || usage.SessionID != c.SessionID {
		return false
	}
	w := usage.Window
	var tokens int64
	for _, n := range []*int64{w.Measured, w.LastOutput, w.LastReasoning} {
		if n == nil || *n < 0 || *n > 1e12 {
			return false
		}
		tokens += *n
	}
	return *w.Measured > 0 && s.Store.SaveChatContext(ctx, c, w.Model.ProviderID, w.Model.ID, tokens, w.Limit) == nil
}

// Retry an unavailable window independently after spending has settled.
// A retry never reads transcripts or changes spending coverage.
func (s *Service) retryContext(ctx context.Context, c storage.Chat) {
	if c.Status == storage.Stopped {
		return
	}
	if retry, ok := s.contextRetry.Load(c.ID); ok && time.Now().Before(retry.(time.Time)) {
		return
	}
	reading, err := s.Store.ChatContext(ctx, c.ID)
	if err != nil || reading.Revision == c.UpdatedAt {
		return
	}
	s.contextRetry.Store(c.ID, time.Now().Add(s.usageRetryInterval))
	lookup, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	endpoint, err := s.provisioner.Endpoint(lookup, c.ID)
	if err != nil {
		return
	}
	rt := newRuntime(endpoint)
	defer rt.client.CloseIdleConnections()
	if s.captureContext(ctx, rt, c) {
		s.contextRetry.Delete(c.ID)
	}
}
