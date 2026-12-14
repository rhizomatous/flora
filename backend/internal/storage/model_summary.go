package storage

import (
	"context"
	"encoding/json"
)

type ReportedModel struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
}

type ModelSummary struct {
	Latest *ReportedModel `json:"latest"`
	Models int            `json:"models"`
}

type SubagentUsage struct {
	Model      *ReportedModel
	DurationMS *int64
	parentID   string
	started    int64
}

// ChatPreviewUsage reads saved calls once for the chat and its descendants.
// Calls are newest first within each session. A completed call without a
// model identity must not fall back to an older model or the parent's choice.
func (s *Store) ChatPreviewUsage(ctx context.Context, chatID string, agents []Subagent) (ModelSummary, map[string]*SubagentUsage, error) {
	var summary ModelSummary
	children := make(map[string]*SubagentUsage, len(agents))
	parents := make(map[string]bool)
	for _, agent := range agents {
		parents[agent.ParentID] = true
		children[agent.ID] = &SubagentUsage{parentID: agent.ParentID}
	}
	rows, err := s.db.QueryContext(ctx, `SELECT m.session_id,m.session_id IS c.session_id,m.provider,m.model,m.payload FROM usage_messages m
 JOIN chats c ON c.id=m.chat_id
 WHERE m.chat_id=? ORDER BY m.session_id,m.created_ms DESC,m.message_id DESC`, chatID)
	if err != nil {
		return summary, nil, err
	}
	defer rows.Close()
	models := map[ReportedModel]bool{}
	for rows.Next() {
		var session string
		var main bool
		var model ReportedModel
		var raw []byte
		if err := rows.Scan(&session, &main, &model.Provider, &model.Model, &raw); err != nil {
			return summary, nil, err
		}
		child := children[session]
		// Older child calls only matter if they can contain nested tasks.
		if !main && (child == nil || child.Model != nil && !parents[session]) {
			continue
		}
		var payload struct {
			Info struct {
				Time struct {
					Completed int64 `json:"completed"`
				} `json:"time"`
			} `json:"info"`
			Parts []struct {
				Type  string `json:"type"`
				Tool  string `json:"tool"`
				State struct {
					Metadata struct {
						SessionID string `json:"sessionId"`
					}
					Time struct{ Start, End int64 }
				} `json:"state"`
			} `json:"parts"`
		}
		if json.Unmarshal(raw, &payload) != nil {
			continue
		}
		reported := payload.Info.Time.Completed > 0
		for _, part := range payload.Parts {
			reported = reported || part.Type == "step-finish"
			if part.Type == "tool" && part.Tool == "task" {
				target := children[part.State.Metadata.SessionID]
				if target != nil && target.parentID == session {
					target.recordTask(part.State.Time.Start, part.State.Time.End)
				}
			}
		}
		if !reported {
			continue
		}
		if !main {
			if child.Model == nil {
				child.Model = &model
			}
			continue
		}
		if summary.Latest == nil {
			summary.Latest = &model
		}
		if model.Model != "" {
			models[model] = true
		}
	}
	if err := rows.Err(); err != nil {
		return summary, nil, err
	}
	summary.Models = len(models)
	return summary, children, nil
}

// Resuming a child creates another task on its parent. The latest start
// supersedes the previous duration even while the new task is still running.
func (child *SubagentUsage) recordTask(start, end int64) {
	if start <= child.started {
		return
	}
	child.started = start
	child.DurationMS = nil
	if end >= start {
		duration := end - start
		child.DurationMS = &duration
	}
}
