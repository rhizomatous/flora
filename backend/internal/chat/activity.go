package chat

import (
	"encoding/json"
	"sync"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

// turnActivity keeps genuine user questions separate from provider retries.
// Question waits pause the active clock; retries remain part of continuous work.
type turnActivity struct {
	mu                     sync.Mutex
	provisioner            Provisioner
	containerID, messageID string
	questions              map[string]bool
	resolved               map[string]bool
	finished               bool
	version                uint64
}

func (a *turnActivity) event(kind string, payload json.RawMessage) (storage.Status, string) {
	var event runtimeEvent
	if json.Unmarshal(payload, &event) != nil {
		return "", ""
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.finished {
		return "", ""
	}
	switch kind {
	case "form.created":
		if event.Data.Form.ID == "" || a.resolved[event.Data.Form.ID] || a.questions[event.Data.Form.ID] {
			return "", ""
		}
		a.questions[event.Data.Form.ID] = true
		a.version++
		a.provisioner.EndActivity(a.containerID)
	case "form.replied", "form.cancelled":
		if !a.questions[event.Data.ID] {
			return "", ""
		}
		delete(a.questions, event.Data.ID)
		a.version++
		if a.resolved == nil {
			a.resolved = map[string]bool{}
		}
		a.resolved[event.Data.ID] = true
		if len(a.questions) == 0 {
			a.provisioner.BeginActivity(a.containerID)
			return storage.Working, "Continuing after question"
		}
	case "session.retry.scheduled":
		if len(a.questions) == 0 {
			return storage.Waiting, "Waiting for the model provider to retry"
		}
	case "session.execution.started", "session.step.started":
		if len(a.questions) == 0 {
			a.provisioner.BeginActivity(a.containerID)
			return storage.Working, "Flora is working"
		}

	default:
		return "", ""
	}
	if len(a.questions) > 0 {
		return storage.Waiting, "Flora needs your answer"
	}
	return "", ""
}

func (s *Service) endTurnActivity(chatID string, a *turnActivity) {
	s.turnMu.Lock()
	defer s.turnMu.Unlock()
	a.mu.Lock()
	a.finished = true
	a.mu.Unlock()
	if s.turns[chatID] == a {
		delete(s.turns, chatID)
		s.provisioner.EndActivity(a.containerID)
	}
}

func (s *Service) runtimeActivity(chatID string, a *turnActivity, kind string, payload json.RawMessage) error {
	s.turnMu.Lock()
	defer s.turnMu.Unlock()
	if s.turns[chatID] != a {
		return nil
	}
	status, reason := a.event(kind, payload)
	if status != "" {
		return s.transition(chatID, a.messageID, status, reason)
	}
	return nil
}

// questionActivity reports whether a live worker still monitors this turn.
// A false result does not undo a confirmed runtime reply or authorize resending it.
func (s *Service) questionActivity(chatID, messageID, questionID string, answered bool) bool {
	s.turnMu.Lock()
	defer s.turnMu.Unlock()
	if !s.monitoredTurnLocked(chatID, messageID) {
		return false
	}
	a := s.turns[chatID]
	kind := "form.created"
	data := object{"form": object{"id": questionID}}
	if answered {
		kind = "form.replied"
		data = object{"id": questionID}
	}
	b, _ := json.Marshal(object{"data": data})
	status, reason := a.event(kind, b)
	if status != "" {
		_ = s.transition(chatID, messageID, status, reason)
	}
	return true
}
