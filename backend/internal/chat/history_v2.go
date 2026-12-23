package chat

import (
	"encoding/json"
	"errors"
)

// Keep native message and tool identities. Only delivered user messages
// change the turn that owns subsequent steps and compactions.
func historyV2(session string, rows []json.RawMessage) ([]map[string]json.RawMessage, error) {
	history := []map[string]json.RawMessage{}
	parent := ""
	for _, row := range rows {
		var m struct{ ID, SessionID, Type string }
		if err := json.Unmarshal(row, &m); err != nil {
			return nil, err
		}
		if m.ID == "" || m.SessionID != "" && m.SessionID != session {
			return nil, errors.New("invalid runtime message identity")
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(row, &fields); err != nil {
			return nil, err
		}
		switch m.Type {
		case "user":
			parent = m.ID
		case "assistant", "compaction", "idle":
			fields["parentID"], _ = json.Marshal(parent)
		default:
			continue
		}
		fields["sessionID"], _ = json.Marshal(session)
		history = append(history, fields)
	}
	return history, nil
}

// Keep lifecycle events only. Never persist deltas, global settings or unrelated forms.
func (event runtimeEvent) capture() (bool, error) {
	switch event.Type {
	case "session.renamed", "session.inbox.delivered", "session.retry.scheduled", "session.execution.started", "session.step.started", "session.execution.succeeded", "session.execution.interrupted", "session.execution.failed", "form.replied", "form.cancelled":
	case "form.created":
		if event.Data.Form.Metadata.Kind != "question" {
			return false, nil
		}
		if _, err := event.Data.Form.question(); err != nil {
			return false, err
		}
	default:
		return false, nil
	}
	return true, nil
}
