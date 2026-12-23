package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
)

// Convert saved snapshots in the schema transaction. Leave immutable activity,
// accepted inputs, machine bindings and OpenCode's own files untouched.
func migrateRuntimeMessages(ctx context.Context, tx *sql.Tx) error {
	for _, table := range []string{"messages", "subagent_messages", "usage_messages"} {
		var after int64
		for {
			var raw string
			err := tx.QueryRowContext(ctx, `SELECT rowid,payload FROM `+table+` WHERE rowid>? AND json_extract(payload,'$.info.role') IN ('user','assistant') ORDER BY rowid LIMIT 1`, after).Scan(&after, &raw)
			if err == sql.ErrNoRows {
				break
			}
			if err != nil {
				return err
			}
			converted, err := convertSavedMessage(raw)
			if err != nil {
				return err
			}
			if _, err = tx.ExecContext(ctx, "UPDATE "+table+" SET payload=? WHERE rowid=?", converted, after); err != nil {
				return err
			}
		}
	}
	return nil
}

func convertSavedMessage(raw string) (string, error) {
	type fields = map[string]any
	var saved struct {
		Info  fields
		Parts []fields
	}
	decoder := json.NewDecoder(strings.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(&saved); err != nil {
		return "", err
	}
	m := saved.Info
	m["type"] = m["role"]
	delete(m, "role")
	if m["providerID"] != nil {
		m["model"] = fields{"providerID": m["providerID"], "id": m["modelID"], "variant": m["variant"]}
		delete(m, "providerID")
		delete(m, "modelID")
		delete(m, "variant")
	}
	if m["summary"] == true {
		m["type"] = "compaction"
		if status, ok := m["compactionStatus"].(string); ok {
			m["status"] = status
		}
		m["summary"] = ""
		delete(m, "compactionStatus")
	}
	content := []fields{}
	for _, part := range saved.Parts {
		if timing, ok := part["time"].(fields); ok && timing["start"] != nil {
			timing["created"] = timing["start"]
			delete(timing, "start")
			if timing["end"] != nil {
				timing["completed"] = timing["end"]
				delete(timing, "end")
			}
		}
		switch part["type"] {
		case "step-start", "step-finish":
			continue
		case "text":
			if m["type"] == "user" {
				previous, _ := m["text"].(string)
				text, _ := part["text"].(string)
				m["text"] = previous + text
			}
			if m["type"] == "compaction" {
				m["summary"] = part["text"]
				continue
			}
		case "tool":
			name := part["tool"]
			switch name {
			case "bash":
				name = "shell"
			case "task":
				name = "subagent"
			}
			part["name"] = name
			delete(part, "tool")
			if id, ok := part["callID"].(string); ok && id != "" {
				part["id"] = id
				delete(part, "callID")
			}
			state, _ := part["state"].(fields)
			if input, ok := state["input"].(fields); ok {
				if (name == "read" || name == "edit" || name == "write") && input["path"] == nil && input["filePath"] != nil {
					input["path"] = input["filePath"]
				}
				if name == "subagent" && input["agent"] == nil {
					input["agent"] = input["subagent_type"]
				}
			}
			if meta, ok := state["metadata"].(fields); ok && name == "subagent" && meta["sessionID"] == nil {
				meta["sessionID"] = meta["sessionId"]
			}
			if timing, ok := state["time"].(fields); ok && timing["start"] != nil {
				stamp := fields{"created": timing["start"]}
				if timing["end"] != nil {
					stamp["completed"] = timing["end"]
				}
				part["time"] = stamp
				delete(state, "time")
			}
			if output, ok := state["output"].(string); ok {
				state["content"] = []fields{{"type": "text", "text": output}}
				delete(state, "output")
			}
			if message, ok := state["error"].(string); ok {
				state["error"] = fields{"message": message}
			}
		}
		content = append(content, part)
	}
	m["content"] = content
	b, err := json.Marshal(m)
	return string(b), err
}
