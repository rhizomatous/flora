package storage

import (
	"context"
	"database/sql"
	"encoding/json"
)

// addAttentionNotifications records each runtime request once, including questions
// first discovered by polling. The alert stores no question text or tool arguments.
func addAttentionNotifications(ctx context.Context, tx *sql.Tx, chatID, kind string, payload json.RawMessage) error {
	type request struct {
		ID string `json:"id"`
	}
	var event struct {
		Data       struct{ Form request } `json:"data"`
		Properties request                `json:"properties"`
		Questions  []request              `json:"questions"`
	}
	category := "question"
	switch kind {
	case "runtime.form.created", "question.snapshot":
	case "runtime.permission.asked":
		category = "approval"
	default:
		return nil
	}
	if err := json.Unmarshal(payload, &event); err != nil {
		return nil
	}
	requests := event.Questions
	if kind == "runtime.form.created" {
		requests = []request{event.Data.Form}
	} else if kind != "question.snapshot" {
		requests = []request{event.Properties}
	}
	for _, request := range requests {
		if request.ID == "" {
			continue
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO activity (chat_id,event_id,kind,payload,created_at) VALUES (?,?,?,?,?) ON CONFLICT(chat_id,event_id) DO NOTHING", chatID, "notification:"+category+":"+request.ID, "notification."+category, "{}", now()); err != nil {
			return err
		}
	}
	return nil
}
