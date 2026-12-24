package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

type PreparationStep struct {
	Label  string `json:"label"`
	Output string `json:"output,omitempty"`
}

type Preparation struct {
	Attempt    string            `json:"attempt"`
	MessageID  string            `json:"messageID"`
	Started    int64             `json:"started"`
	Ended      int64             `json:"ended"`
	Outcome    string            `json:"outcome"`
	Steps      []PreparationStep `json:"steps"`
	CanDefault bool              `json:"canDefault"`
}

// Preparation reads only the latest attempt. Long output belongs to the chat
// detail view, so list and notification requests never load it.
func (s *Store) Preparation(ctx context.Context, chatID string) (*Preparation, error) {
	var p Preparation
	var steps string
	err := s.db.QueryRowContext(ctx, `SELECT attempt,message_id,started,coalesce(ended,0),outcome,steps,image IS NULL
 FROM chat_preparation WHERE chat_id=? AND message_id IS NOT NULL`, chatID).Scan(&p.Attempt, &p.MessageID, &p.Started, &p.Ended, &p.Outcome, &steps, &p.CanDefault)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal([]byte(steps), &p.Steps); err != nil {
		return nil, err
	}
	// Setup already records bounded, redacted output. Only show output
	// captured during this attempt, including after a reconnect.
	if n := len(p.Steps); n > 0 && p.Steps[n-1].Label == "Running setup" {
		var tail string
		end := p.Ended
		if end == 0 {
			end = time.Now().UnixMilli()
		}
		err = s.db.QueryRowContext(ctx, `SELECT coalesce(json_extract(payload,'$.output'),'') FROM activity
 WHERE chat_id=? AND kind='setup.output' AND round(unixepoch(created_at,'subsec')*1000) BETWEEN ? AND ?
 ORDER BY sequence DESC LIMIT 1`, chatID, p.Started, end).Scan(&tail)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		p.Steps[n-1].Output = tail
	}
	return &p, nil
}

// Prepare only the initial machine. A later turn on an established workspace
// must neither rebuild its image nor overwrite the first turn's timeline.
func beginPreparation(ctx context.Context, tx *sql.Tx, chatID, message string) error {
	_, err := tx.ExecContext(ctx, `UPDATE chat_preparation SET message_id=?,attempt=?,started=?,ended=NULL,steps='[]',outcome='running'
 WHERE chat_id=? AND (outcome IS NULL OR outcome IN ('failed','stopped'))`, message, id(), time.Now().UnixMilli(), chatID)
	return err
}

// SavePreparation replaces a bounded snapshot. Only a small invalidation
// event goes into the replay stream, even during a long build.
func (s *Store) SavePreparation(ctx context.Context, chatID string, p *Preparation) error {
	steps, err := json.Marshal(p.Steps)
	if err != nil {
		return err
	}
	return s.write(ctx, func(tx *sql.Tx) error {
		result, err := tx.ExecContext(ctx, `UPDATE chat_preparation SET steps=?,outcome=?,ended=nullif(?,0)
 WHERE chat_id=? AND attempt=? AND outcome='running'`, string(steps), p.Outcome, p.Ended, chatID, p.Attempt)
		if err != nil {
			return err
		}
		if n, _ := result.RowsAffected(); n != 1 {
			return ErrStale
		}
		if p.Outcome == "running" && len(p.Steps) > 0 {
			if _, err = tx.ExecContext(ctx, `UPDATE chats SET status_reason=? WHERE id=? AND active_message_id=? AND status='working'`, p.Steps[len(p.Steps)-1].Label, chatID, p.MessageID); err != nil {
				return err
			}
		}
		return addActivity(ctx, tx, chatID, id(), "preparation", json.RawMessage(`{}`))
	})
}

// PinPreparedImage saves the image, checkout revision and setup hook together.
// No retries can change the selection after provisioning becomes possible.
func (s *Store) PinPreparedImage(ctx context.Context, chatID, attempt, digest, commit, postCreate string) error {
	name, sha, ok := strings.Cut(digest, "@sha256:")
	if !ok || name == "" || !hexHash(sha, 64) || commit != "" && !hexHash(commit, 40) || postCreate != "" && commit == "" {
		return ErrInvalid
	}
	return s.write(ctx, func(tx *sql.Tx) error {
		result, err := tx.ExecContext(ctx, `UPDATE chat_preparation SET image=?,build_commit=?
 WHERE chat_id=? AND attempt=? AND outcome='running' AND image IS NULL
 AND EXISTS(SELECT 1 FROM chats WHERE id=chat_preparation.chat_id AND active_message_id=chat_preparation.message_id
 AND container_id IS NULL AND session_id IS NULL)`, digest, commit, chatID, attempt)
		if err != nil {
			return err
		}
		if n, _ := result.RowsAffected(); n != 1 {
			return ErrStale
		}
		if postCreate != "" {
			_, err = tx.ExecContext(ctx, "INSERT INTO chat_post_create(chat_id,command) VALUES(?,?)", chatID, postCreate)
		}
		return err
	})
}

// Retrying requires the exact failed or stopped attempt. Preparation ends
// before OpenCode session creation, so a delivered turn can never be replayed.
func (s *Store) RetryPreparation(ctx context.Context, chatID, attempt string, useDefault bool) (Message, error) {
	var m Message
	err := s.write(ctx, func(tx *sql.Tx) error {
		var message string
		err := tx.QueryRowContext(ctx, `SELECT p.message_id FROM chat_preparation p JOIN chats c ON c.id=p.chat_id
 WHERE c.id=? AND p.attempt=? AND p.outcome IN ('failed','stopped') AND c.active_message_id IS NULL
 AND c.status IN ('failed','stopped') AND c.session_id IS NULL
 AND (?=0 OR (p.image IS NULL AND c.container_id IS NULL))`, chatID, attempt, useDefault).Scan(&message)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrStale
		}
		if err != nil {
			return err
		}
		m, err = scanMessage(tx.QueryRowContext(ctx, messageSelect+" WHERE chat_id=? AND id=? AND role='user' AND runtime_message_id IS NULL", chatID, message))
		if err != nil {
			return found(err)
		}
		// Older failed preparations may predate prompt IDs. This transaction
		// requires an unbound session, so no runtime could have received it.
		if MessageCommand(m) == nil && m.PromptID() == "" {
			promptID, err := newRuntimeMessageID(ctx, tx, chatID)
			if err != nil {
				return err
			}
			var payload string
			if err := tx.QueryRowContext(ctx, "UPDATE messages SET payload=json_set(payload,'$.promptID',?) WHERE id=? RETURNING payload", promptID, m.ID).Scan(&payload); err != nil {
				return err
			}
			m.Payload = json.RawMessage(payload)
		}
		if useDefault {
			if _, err = tx.ExecContext(ctx, "UPDATE chat_preparation SET image=(SELECT image_digest FROM chats WHERE id=?) WHERE chat_id=?", chatID, chatID); err != nil {
				return err
			}
		}
		if err = beginPreparation(ctx, tx, chatID, m.ID); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "UPDATE chats SET active_message_id=?,status='working',status_reason='Preparing environment',updated_at=? WHERE id=?", m.ID, now(), chatID); err != nil {
			return err
		}
		return addActivity(ctx, tx, chatID, id(), "preparation", json.RawMessage(`{}`))
	})
	return m, err
}
