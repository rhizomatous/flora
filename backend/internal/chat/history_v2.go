package chat

import (
	"encoding/json"
	"errors"
	"strconv"
	"strings"
)

type v2Part struct {
	ID, Type, Name, Text string
	Time                 struct{ Created, Completed int64 }
	State                struct {
		Status   string
		Input    json.RawMessage
		Metadata json.RawMessage
		Content  []struct{ Text string }
		Error    struct{ Message string }
	}
}

type v2Message struct {
	SessionID                                       string
	ID, Type, Text, Agent, Finish, Summary, Outcome string
	Status                                          string
	Model                                           struct{ ProviderID, ID, Variant string }
	Time                                            struct{ Created, Completed int64 }
	Error                                           *struct{ Type, Message string }
	Files                                           []struct{ Name, Mime, Data string }
	Content                                         []v2Part
	Tokens, Cost                                    json.RawMessage
}

func (p v2Part) savedPart() object {
	if p.Type != "tool" {
		return object{"type": p.Type, "text": p.Text}
	}
	part := object{"type": "tool"}
	tool := p.Name
	var input any = p.State.Input
	var fields object
	if json.Unmarshal(p.State.Input, &fields) == nil && fields != nil {
		if path, ok := fields["path"]; ok && (tool == "read" || tool == "write" || tool == "edit") {
			fields["filePath"] = path
		}
		if tool == "subagent" {
			fields["subagent_type"] = fields["agent"]
		}
		input = fields
	}
	switch tool {
	case "shell":
		tool = "bash"
	case "subagent":
		tool = "task"
	}
	part["tool"] = tool
	part["callID"] = p.ID
	timing := object{"start": p.Time.Created}
	if p.Time.Completed != 0 {
		timing["end"] = p.Time.Completed
	}
	state := object{"status": p.State.Status, "input": input, "metadata": p.State.Metadata, "time": timing}
	if tool == "task" {
		var meta object
		if json.Unmarshal(p.State.Metadata, &meta) == nil && meta != nil {
			meta["sessionId"] = meta["sessionID"]
			state["metadata"] = meta
		}
	}
	if p.State.Status == "error" {
		state["error"] = p.State.Error.Message
	}
	var text strings.Builder
	for _, b := range p.State.Content {
		text.WriteString(b.Text)
	}
	state["output"] = text.String()

	if p.State.Status == "streaming" {
		state["status"] = "pending"
	}
	part["state"] = state
	return part
}

// V2 records one assistant message per step and no parent pointer. Only
// delivered user inputs change the parent. Synthetic background reports
// and compaction checkpoints still belong to the same accepted turn.
func historyV2(session string, rows []json.RawMessage) ([]object, error) {
	history := []object{}
	parent := ""
	for _, row := range rows {
		var m v2Message
		if err := json.Unmarshal(row, &m); err != nil {
			return nil, err
		}
		if m.ID == "" || (m.SessionID != "" && m.SessionID != session) {
			return nil, errors.New("invalid runtime message identity")
		}
		timing := object{"created": m.Time.Created}
		if m.Time.Completed != 0 {
			timing["completed"] = m.Time.Completed
		}
		info := object{"id": m.ID, "role": m.Type, "sessionID": session, "time": timing}
		parts := []object{}
		switch m.Type {
		case "user":
			parent = m.ID
			parts = append(parts, object{"type": "text", "text": m.Text})
			for _, f := range m.Files {
				parts = append(parts, object{"type": "file", "filename": f.Name, "mime": f.Mime, "url": "data:" + f.Mime + ";base64," + f.Data})
			}
		case "idle":
			// A failure can occur before the first assistant step exists.
			info["parentID"] = parent
			info["finish"] = m.Outcome
		case "assistant", "compaction":
			info["role"] = "assistant"
			info["parentID"] = parent
			info["providerID"] = m.Model.ProviderID
			info["modelID"] = m.Model.ID
			info["variant"] = m.Model.Variant
			info["agent"] = m.Agent
			info["finish"] = m.Finish
			if m.Type == "compaction" {
				info["summary"] = true
				// Both a running checkpoint and a completed native compaction can have empty text.
				info["compactionStatus"] = m.Status
				parts = append(parts, object{"type": "text", "text": m.Summary})
			}
			if m.Error != nil {
				name := m.Error.Type
				if name == "aborted" {
					name = "MessageAbortedError"
				}
				info["error"] = object{"name": name, "data": object{"message": m.Error.Message}}
			}
			for _, p := range m.Content {
				parts = append(parts, p.savedPart())
			}
			if m.Tokens != nil {
				info["tokens"] = m.Tokens
				info["cost"] = m.Cost
				parts = append(parts, object{"type": "step-finish", "tokens": m.Tokens, "cost": m.Cost, "reason": m.Finish})
			}
		default:
			continue
		}
		for i, p := range parts {
			p["id"] = m.ID + "_" + strconv.Itoa(i)
			p["messageID"] = m.ID
			p["sessionID"] = session
		}
		history = append(history, object{"info": info, "parts": parts})
	}
	return history, nil
}

// Persist lifecycle events and complete history snapshots only. Raw deltas,
// configuration and unrelated global events must never enter chat activity.
func eventV2(raw []byte) ([]byte, error) {
	var e struct {
		Type string
		Data struct {
			SessionID, ID, InboxID, Title string
			Form                          v2Form
			Error                         json.RawMessage
			Attempt, At                   int64
		}
	}
	if err := json.Unmarshal(raw, &e); err != nil {
		return nil, err
	}
	d := e.Data
	props := object{"sessionID": d.SessionID}
	kind := "session.status"
	switch e.Type {
	case "session.renamed":
		kind = e.Type
		props["title"] = d.Title
	case "session.inbox.delivered":
		kind = "message.updated"
		props["info"] = object{"sessionID": d.SessionID, "role": "user", "id": d.InboxID}
	case "session.retry.scheduled":
		props["status"] = object{"type": "retry", "attempt": d.Attempt, "next": d.At}
	case "session.execution.started", "session.step.started":
		props["status"] = object{"type": "busy"}
	case "session.execution.interrupted":
		props["status"] = object{"type": "interrupted"}
	case "session.execution.succeeded":
		props["status"] = object{"type": "idle"}
	case "session.execution.failed":
		kind = "session.error"
		props["error"] = d.Error
	case "form.created":
		if d.Form.Metadata.Kind != "question" {
			return nil, nil
		}
		q, err := d.Form.question()
		if err != nil {
			return nil, err
		}
		return json.Marshal(object{"type": "question.asked", "properties": q})
	case "form.replied", "form.cancelled":
		kind = "question.replied"
		if e.Type == "form.cancelled" {
			kind = "question.rejected"
		}
		props["requestID"] = d.ID
	default:
		return nil, nil
	}
	return json.Marshal(object{"type": kind, "properties": props})
}
