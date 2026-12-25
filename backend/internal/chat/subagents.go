package chat

import (
	"context"
	"encoding/json"

	"github.com/rhizomatous/flora/backend/internal/redaction"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type childSession struct {
	ID, ParentID, Title, Outcome string
	Time                         struct{ Created, Busy, Idle int64 }
}

// OpenCode retains the previous outcome while a resumed execution runs.
// Absence from the active set alone does not establish success.
func (child childSession) status(active map[string]json.RawMessage) string {
	if active == nil {
		return "unknown"
	}
	if _, ok := active[child.ID]; ok {
		return "working"
	}
	if child.Time.Idle == 0 || child.Time.Idle < child.Time.Busy {
		return "unknown"
	}
	switch child.Outcome {
	case "succeeded":
		return "idle"
	case "failed":
		return "failed"
	case "interrupted":
		return "stopped"
	}
	return "unknown"
}

type subagentTree struct {
	children map[string][]storage.Subagent
	complete bool
	changed  bool
	missing  []storage.Subagent
}

// Walk only edges returned for the verified parent. Neither a tool reference
// nor an entry in the machine-wide active set establishes chat membership.
func readSubagents(ctx context.Context, rt *runtime, root string, saved []storage.Subagent, secrets []string) subagentTree {
	tree := subagentTree{children: map[string][]storage.Subagent{}, complete: true}
	known := map[string]storage.Subagent{}
	for _, a := range saved {
		known[a.ID] = a
	}
	var sessions []childSession
	seen := map[string]bool{root: true}
	queue := []string{root}
	for len(queue) > 0 && ctx.Err() == nil {
		parent := queue[0]
		queue = queue[1:]
		var rows []childSession
		if usageCall(ctx, rt, "GET", sessionPath(parent)+"/children", nil, &rows) != nil {
			tree.complete = false
			continue
		}
		for _, child := range rows {
			old, exists := known[child.ID]
			if child.ID == root || child.ID == "" || child.ParentID != parent || (exists && old.ParentID != parent) {
				tree.complete = false
				continue
			}
			if seen[child.ID] {
				continue
			}
			seen[child.ID] = true
			queue = append(queue, child.ID)
			sessions = append(sessions, child)
		}
	}
	var active map[string]json.RawMessage
	if rt.endpoint.V2 && len(sessions) > 0 && usageCall(ctx, rt, "GET", "/session/status", nil, &active) != nil {
		active = nil
	}
	for _, child := range sessions {
		old, exists := known[child.ID]
		agent := storage.Subagent{
			ID: child.ID, ParentID: child.ParentID, Title: redaction.Text(child.Title, secrets...),
			Created: child.Time.Created, Status: child.status(active), Collection: "history_unavailable",
		}
		if child.Title == "" {
			agent.Title = old.Title
		}
		if !exists || old.Status != agent.Status || old.Title != agent.Title || old.Collection != "complete" {
			tree.changed = true
		}
		tree.children[agent.ParentID] = append(tree.children[agent.ParentID], agent)
		delete(known, agent.ID)
	}
	for _, old := range known {
		old.Status = "unknown"
		old.Collection = "history_unavailable"
		tree.missing = append(tree.missing, old)
	}
	tree.complete = tree.complete && len(known) == 0 && ctx.Err() == nil
	return tree
}
