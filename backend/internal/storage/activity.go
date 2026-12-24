package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

type Message struct {
	ID, ChatID, RequestID, RuntimeMessageID string
	Role, Text, Provider, Model, CreatedAt  string
	Payload                                 json.RawMessage
}

// OpenCode compares its time-ordered message IDs lexically. Keep new IDs after
// saved history even if the host clock moved back. An ID never authorizes resend.
func newRuntimeMessageID(ctx context.Context, tx *sql.Tx, chatID string) (string, error) {
	var previous string
	if err := tx.QueryRowContext(ctx, "SELECT coalesce(max(runtime_message_id),'') FROM messages WHERE chat_id=?", chatID).Scan(&previous); err != nil {
		return "", err
	}
	stamp := (uint64(time.Now().UnixMilli()) << 12) & ((1 << 48) - 1)
	if len(previous) >= 16 {
		if last, err := strconv.ParseUint(previous[4:16], 16, 64); err == nil && last >= stamp {
			stamp = last + 1
		}
	}
	return fmt.Sprintf("msg_%012x%s", stamp, rand.Text()[:14]), nil
}

// PromptID identifies the intended V2 prompt. RuntimeMessageID stays empty
// until the runtime reports the delivered user message.
func (m Message) PromptID() string {
	var payload struct {
		PromptID string `json:"promptID"`
	}
	_ = json.Unmarshal(m.Payload, &payload)
	return payload.PromptID
}

type Acceptance struct {
	Message   Message
	Duplicate bool
}
type Activity struct {
	Sequence                         int64
	ChatID, EventID, Kind, CreatedAt string
	Payload                          json.RawMessage
}

// AcceptMessage atomically saves a user message, marks it active, sets the chat to
// Working, and records message and status activity. Retrying the same request ID
// and ordered attachment references returns the saved message with Duplicate=true,
// even after completion; different input returns ErrConflict. New requests return ErrActive while the
// chat has active work. Callers must submit only new acceptances to the runtime
// and reconcile uncertain delivery without automatically resending the message.
func (s *Store) AcceptMessage(ctx context.Context, chatID, requestID, text string, attachments ...string) (Acceptance, error) {
	return s.AcceptMessageWithExecution(ctx, chatID, requestID, text, nil, attachments...)
}

func (s *Store) AcceptMessageWithExecution(ctx context.Context, chatID, requestID, text string, selection *Execution, attachments ...string) (Acceptance, error) {
	return s.AcceptMessageWithContext(ctx, chatID, requestID, text, selection, nil, attachments...)
}

func (s *Store) AcceptMessageWithContext(ctx context.Context, chatID, requestID, text string, selection *Execution, references []ContextReference, attachments ...string) (Acceptance, error) {
	return s.AcceptMessageWithCommand(ctx, chatID, requestID, text, selection, references, nil, attachments...)
}

// AcceptMessageWithCommand saves a runtime-resolved command with the same atomic
// admission and retry identity as ordinary text. Only a new acceptance may run.
func (s *Store) AcceptMessageWithCommand(ctx context.Context, chatID, requestID, text string, selection *Execution, references []ContextReference, command *Command, attachments ...string) (Acceptance, error) {
	if requestID == "" || len(requestID) > 200 || (strings.TrimSpace(text) == "" && len(attachments) == 0 && len(references) == 0) || !utf8.ValidString(text) || len(text) > MaxAllowedMessageBytes {
		return Acceptance{}, ErrInvalid
	}
	var a Acceptance
	err := s.write(ctx, func(tx *sql.Tx) error {
		m, err := scanMessage(tx.QueryRowContext(ctx, messageSelect+" WHERE chat_id=? AND request_id=?", chatID, requestID))
		if err == nil {
			var saved struct {
				Selection *Execution `json:"selection"`
			}
			_ = json.Unmarshal(m.Payload, &saved)
			if ReferencesJSON(References(m.Payload)) != ReferencesJSON(references) || selectionJSON(saved.Selection) != selectionJSON(selection) || m.Text != text || !sameAttachmentIDs(attachmentIDs(m.Payload), attachments) {
				return ErrConflict
			}
			a = Acceptance{Message: m, Duplicate: true}
			return nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		prefs, err := readPreferences(ctx, tx)
		if err != nil {
			return err
		}
		if len(text) > prefs.MessageBytes {
			return ErrInvalid
		}
		var status Status
		var active string
		if err := tx.QueryRowContext(ctx, "SELECT status,coalesce(active_message_id,'') FROM chats WHERE id=?", chatID).Scan(&status, &active); err != nil {
			return found(err)
		}
		if active != "" || status == Working || status == Waiting {
			return ErrActive
		}
		execution, err := resolveExecution(ctx, tx, chatID, selection)
		if err != nil {
			return err
		}
		m = Message{ID: id(), ChatID: chatID, RequestID: requestID, Role: "user", Text: text, CreatedAt: now(), Payload: json.RawMessage(`{}`)}
		var project string
		if err := tx.QueryRowContext(ctx, "SELECT project_id FROM chats WHERE id=?", chatID).Scan(&project); err != nil {
			return found(err)
		}
		var config string
		if err := tx.QueryRowContext(ctx, "SELECT config FROM chats WHERE id=?", chatID).Scan(&config); err != nil {
			return err
		}
		var configuration Configuration
		if err := json.Unmarshal([]byte(config), &configuration); err != nil {
			return err
		}
		if err := validateReferences(ctx, tx, configuration, chatID, text, references); err != nil {
			return err
		}
		// Insert the message before binding its foreign-key attachment references.
		if err := insertMessage(ctx, tx, m); err != nil {
			return err
		}
		if revision, ok := strings.CutPrefix(requestID, "ci-repair:"); ok {
			if err := claimCIRepair(ctx, tx, chatID, revision, m.ID); err != nil {
				return err
			}
		}
		files, err := reserveAttachments(ctx, tx, project, chatID, m.ID, attachments)
		if err != nil {
			return err
		}
		if len(files) > 0 {
			m.Payload = attachmentPayload(text, files)
			if _, err := tx.ExecContext(ctx, "UPDATE messages SET payload=? WHERE id=?", string(m.Payload), m.ID); err != nil {
				return err
			}
		}
		var payloadFields map[string]json.RawMessage
		_ = json.Unmarshal(m.Payload, &payloadFields)
		if len(references) > 0 {
			payloadFields["references"], _ = json.Marshal(references)
		}
		runtimeID, err := newRuntimeMessageID(ctx, tx, chatID)
		if err != nil {
			return err
		}
		if command != nil {
			saved := *command
			saved.MessageID = runtimeID
			payloadFields["command"], _ = json.Marshal(saved)
		} else {
			payloadFields["promptID"], _ = json.Marshal(runtimeID)
		}
		payloadFields["execution"] = json.RawMessage(selectionJSON(&execution))
		payloadFields["selection"] = json.RawMessage(selectionJSON(selection))
		m.Payload, _ = json.Marshal(payloadFields)
		if _, err := tx.ExecContext(ctx, "UPDATE messages SET payload=? WHERE id=?", string(m.Payload), m.ID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE chats SET execution=? WHERE id=?", selectionJSON(&execution), chatID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE chats SET status='working',status_reason='Message accepted',active_message_id=?,updated_at=? WHERE id=?", m.ID, m.CreatedAt, chatID); err != nil {
			return err
		}
		if err := beginPreparation(ctx, tx, chatID, m.ID); err != nil {
			return err
		}
		payload, _ := json.Marshal(map[string]string{"message_id": m.ID, "request_id": requestID})
		if err := addActivity(ctx, tx, chatID, id(), "message.accepted", payload); err != nil {
			return err
		}
		payload, _ = json.Marshal(map[string]string{"status": "working", "reason": "Message accepted", "message_id": m.ID})
		if err := addActivity(ctx, tx, chatID, id(), "status", payload); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE usage_capture SET complete=0,reason='' WHERE chat_id=?", chatID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE automation_runs SET chat_id=?,message_id=?,status='working',reason='' WHERE id=? AND status='starting'", chatID, m.ID, requestID); err != nil {
			return err
		}
		a.Message = m
		return nil
	})
	if err != nil {
		return Acceptance{}, err
	}
	return a, nil
}

const messageSelect = `SELECT id,chat_id,coalesce(request_id,''),coalesce(runtime_message_id,''),role,text,provider,model,payload,created_at FROM messages`

type scanner interface{ Scan(...any) error }

func scanMessage(row scanner) (Message, error) {
	var m Message
	var payload string
	err := row.Scan(&m.ID, &m.ChatID, &m.RequestID, &m.RuntimeMessageID, &m.Role, &m.Text, &m.Provider, &m.Model, &payload, &m.CreatedAt)
	m.Payload = json.RawMessage(payload)
	return m, err
}
func insertMessage(ctx context.Context, tx *sql.Tx, m Message) error {
	_, err := tx.ExecContext(ctx, "INSERT INTO messages (id,chat_id,request_id,runtime_message_id,role,text,provider,model,payload,created_at) VALUES (?,?,nullif(?,''),nullif(?,''),?,?,?,?,?,?)", m.ID, m.ChatID, m.RequestID, m.RuntimeMessageID, m.Role, m.Text, m.Provider, m.Model, string(m.Payload), m.CreatedAt)
	return err
}

func (s *Store) Messages(ctx context.Context, chatID string) ([]Message, error) {
	rows, err := s.db.QueryContext(ctx, messageSelect+" WHERE chat_id=? ORDER BY sequence", chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Message{}
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, m)
	}
	return result, rows.Err()
}

// SaveRuntimeMessage inserts or updates an assistant or system message received
// from OpenCode and atomically records the corresponding activity.
// It does not start work or change the chat's status or active turn.
// Runtime messages can grow as parts arrive. eventID identifies this
// observed update, while RuntimeMessageID identifies the message across updates.
// Callers capture updates serially per chat; an old event retry cannot overwrite
// newer text. Payload preserves full parts, tool output, and model metadata.
func (s *Store) SaveRuntimeMessage(ctx context.Context, eventID string, m Message) error {
	if eventID == "" || m.RuntimeMessageID == "" || (m.Role != "assistant" && m.Role != "system") || !json.Valid(m.Payload) || !utf8.ValidString(m.Text) {
		return ErrInvalid
	}
	// Local record identities and timestamps are assigned here, not by runtime
	// observations. Normalize them before comparing stable event retries.
	m.ID, m.RequestID, m.CreatedAt = "", "", ""
	return s.write(ctx, func(tx *sql.Tx) error {
		payload, _ := json.Marshal(m)
		duplicate, err := activityExists(ctx, tx, m.ChatID, eventID, "message.runtime", payload)
		if err != nil || duplicate {
			return err
		}
		existing, err := scanMessage(tx.QueryRowContext(ctx, messageSelect+" WHERE chat_id=? AND runtime_message_id=?", m.ChatID, m.RuntimeMessageID))
		if err == nil {
			if existing.Role != m.Role {
				return ErrConflict
			}
			_, err = tx.ExecContext(ctx, "UPDATE messages SET text=?,provider=?,model=?,payload=? WHERE id=?", m.Text, m.Provider, m.Model, string(m.Payload), existing.ID)
		} else if errors.Is(err, sql.ErrNoRows) {
			m.ID = id()
			m.CreatedAt = now()
			m.RequestID = ""
			err = insertMessage(ctx, tx, m)
		}
		if err != nil {
			return err
		}
		var sessionID string
		if err := tx.QueryRowContext(ctx, "SELECT coalesce(session_id,'') FROM chats WHERE id=?", m.ChatID).Scan(&sessionID); err != nil {
			return err
		}
		if err := saveUsageMessage(ctx, tx, m.ChatID, sessionID, "", m.Payload); err != nil {
			return err
		}
		return addActivity(ctx, tx, m.ChatID, eventID, "message.runtime", payload)
	})
}

// Transition atomically updates the chat's status and reason and records status
// activity. It returns ErrStale if expectedMessageID no longer matches the active
// message. Working and Waiting keep that message active; Idle, Failed, and Stopped
// clear it. Callers must confirm completion, failure, or stop before clearing it.
func (s *Store) Transition(ctx context.Context, chatID, expectedMessageID string, status Status, reason string) error {
	return s.transition(ctx, chatID, expectedMessageID, status, reason, false)
}

// CompleteTurn records confirmed successful work together with the terminal status.
// Interruptions and failures must use Transition so they cannot emit completion alerts.
func (s *Store) CompleteTurn(ctx context.Context, chatID, messageID, reason string) error {
	if messageID == "" {
		return ErrInvalid
	}
	return s.transition(ctx, chatID, messageID, Idle, reason, true)
}

func (s *Store) transition(ctx context.Context, chatID, expectedMessageID string, status Status, reason string, completed bool) error {
	switch status {
	case Working, Waiting, Failed, Idle, Stopped:
	default:
		return ErrInvalid
	}
	if reason == "" {
		return ErrInvalid
	}
	return s.write(ctx, func(tx *sql.Tx) error {
		var active string
		var previous Status
		if err := tx.QueryRowContext(ctx, "SELECT coalesce(active_message_id,''),status FROM chats WHERE id=?", chatID).Scan(&active, &previous); err != nil {
			return found(err)
		}
		if active != expectedMessageID {
			return ErrStale
		}
		next := active
		if status != Working && status != Waiting {
			next = ""
		}
		if _, err := tx.ExecContext(ctx, "UPDATE chats SET status=?,status_reason=?,active_message_id=nullif(?,''),updated_at=? WHERE id=?", status, reason, next, now(), chatID); err != nil {
			return err
		}
		if active != "" && (status == Failed || status == Stopped) {
			if _, err := tx.ExecContext(ctx, "UPDATE chat_preparation SET ended=?,outcome=? WHERE chat_id=? AND message_id=? AND outcome='running'", time.Now().UnixMilli(), status, chatID, active); err != nil {
				return err
			}
		}
		if active != "" {
			if !completed && (status == Stopped || status == Idle) {
				if _, err := tx.ExecContext(ctx, "UPDATE ci_watches SET state='stopped' WHERE chat_id=? AND message_id=? AND state IN ('watching','repairing')", chatID, active); err != nil {
					return err
				}
			}
			runStatus := string(status)
			if completed {
				runStatus = "completed"
			} else if status == Idle || status == Stopped {
				runStatus = "stopped"
			}
			if _, err := tx.ExecContext(ctx, "UPDATE automation_runs SET status=?,reason=? WHERE message_id=? AND status IN ('working','waiting')", runStatus, reason, active); err != nil {
				return err
			}
		}
		payload, _ := json.Marshal(map[string]string{"status": string(status), "reason": reason, "message_id": active})
		if err := addActivity(ctx, tx, chatID, id(), "status", payload); err != nil {
			return err
		}
		if completed {
			// Record the decision at completion. The next repair replaces the
			// watch's message ID before a disconnected client may read this event.
			var watching bool
			if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM ci_watches WHERE chat_id=? AND message_id=? AND state IN ('watching','repairing'))", chatID, active).Scan(&watching); err != nil {
				return err
			}
			if watching {
				payload, _ = json.Marshal(map[string]string{"status": string(status), "reason": reason, "message_id": active, "ci": "pending"})
			}
			return addActivity(ctx, tx, chatID, "completed:"+active, "turn.completed", payload)
		}
		if status == Failed && previous != Failed {
			return addActivity(ctx, tx, chatID, id(), "turn.failed", json.RawMessage(`{}`))
		}
		return nil
	})
}

// Completions starts at the current saved history when after is nil. A connected
// browser keeps the returned cursor through failures to receive missed completions.
// A fresh page starts silently rather than replaying old sounds and toasts.
func (s *Store) Completions(ctx context.Context, after *int64) ([]Activity, int64, error) {
	return s.notificationFeed(ctx, after, false)
}

// Notifications includes successful work, failures, and explicit requests for input.
// Provider retries and interrupted work do not produce alerts.
func (s *Store) Notifications(ctx context.Context, after *int64) ([]Activity, int64, error) {
	return s.notificationFeed(ctx, after, true)
}

func (s *Store) notificationFeed(ctx context.Context, after *int64, attention bool) ([]Activity, int64, error) {
	result := []Activity{}
	if after == nil {
		var cursor int64
		err := s.db.QueryRowContext(ctx, "SELECT coalesce(max(sequence),0) FROM activity").Scan(&cursor)
		return result, cursor, err
	}
	if *after < 0 {
		return nil, 0, ErrInvalid
	}
	// Bound this page before reading it so later inserts cannot be skipped when
	// the cursor advances past activity that does not contain a completion.
	var upper int64
	if err := s.db.QueryRowContext(ctx, "SELECT coalesce(max(sequence),0) FROM activity").Scan(&upper); err != nil {
		return nil, 0, err
	}
	kinds := "kind='turn.completed'"
	if attention {
		kinds = `(kind IN ('turn.failed','notification.question','notification.approval','notification.ci.passed','notification.ci.attention')
 OR (kind='turn.completed' AND json_extract(payload,'$.ci') IS NULL))`
	}
	rows, err := s.db.QueryContext(ctx, "SELECT sequence,chat_id,event_id,kind,payload,created_at FROM activity WHERE sequence>? AND sequence<=? AND "+kinds+" ORDER BY sequence LIMIT 100", *after, upper)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	cursor := *after
	for rows.Next() {
		var a Activity
		var payload string
		if err := rows.Scan(&a.Sequence, &a.ChatID, &a.EventID, &a.Kind, &payload, &a.CreatedAt); err != nil {
			return nil, 0, err
		}
		a.Payload = json.RawMessage(payload)
		result = append(result, a)
		cursor = a.Sequence
	}
	if len(result) < 100 && upper > cursor {
		cursor = upper
	}
	return result, cursor, rows.Err()
}

func activityExists(ctx context.Context, tx *sql.Tx, chatID, eventID, kind string, payload json.RawMessage) (bool, error) {
	var savedKind, savedPayload string
	err := tx.QueryRowContext(ctx, "SELECT kind,payload FROM activity WHERE chat_id=? AND event_id=?", chatID, eventID).Scan(&savedKind, &savedPayload)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if savedKind != kind || savedPayload != string(payload) {
		return false, ErrConflict
	}
	return true, nil
}

func addActivity(ctx context.Context, tx *sql.Tx, chatID, eventID, kind string, payload json.RawMessage) error {
	stamp := now()
	if _, err := tx.ExecContext(ctx, "INSERT INTO activity (chat_id,event_id,kind,payload,created_at) VALUES (?,?,?,?,?)", chatID, eventID, kind, string(payload), stamp); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "UPDATE chats SET updated_at=? WHERE id=?", stamp, chatID)
	return err
}

// AppendActivity records opaque JSON including full command output, questions,
// diagnostics, or explicit capture gaps. A saved question is historical evidence,
// not proof a process-local runtime question still exists.
func (s *Store) AppendActivity(ctx context.Context, chatID, eventID, kind string, payload json.RawMessage) error {
	if eventID == "" || kind == "" || !json.Valid(payload) {
		return ErrInvalid
	}
	return s.write(ctx, func(tx *sql.Tx) error {
		duplicate, err := activityExists(ctx, tx, chatID, eventID, kind, payload)
		if err != nil || duplicate {
			return err
		}
		if err := addActivity(ctx, tx, chatID, eventID, kind, payload); err != nil {
			return err
		}
		return addAttentionNotifications(ctx, tx, chatID, kind, payload)
	})
}

// Activities returns up to limit saved events for chatID with sequence numbers
// greater than after, in ascending sequence order. Sequence numbers are global
// and stable, so gaps within a chat are normal. The limit must be 1 through 1000.
func (s *Store) Activities(ctx context.Context, chatID string, after int64, limit int) ([]Activity, error) {
	if after < 0 || limit < 1 || limit > 1000 {
		return nil, ErrInvalid
	}
	rows, err := s.db.QueryContext(ctx, "SELECT sequence,chat_id,event_id,kind,payload,created_at FROM activity WHERE chat_id=? AND sequence>? ORDER BY sequence LIMIT ?", chatID, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Activity{}
	for rows.Next() {
		var a Activity
		var payload string
		if err := rows.Scan(&a.Sequence, &a.ChatID, &a.EventID, &a.Kind, &payload, &a.CreatedAt); err != nil {
			return nil, err
		}
		a.Payload = json.RawMessage(payload)
		result = append(result, a)
	}
	return result, rows.Err()
}
