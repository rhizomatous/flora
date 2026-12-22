package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Revision changes on every transition, including a manual stop or restart.
// A repair uses the observed revision as its admission token.
type CIWatch struct {
	Revision  string `json:"revision"`
	State     string `json:"state"`
	Reason    string `json:"reason,omitempty"`
	Attempts  int    `json:"attempts"`
	URL       string `json:"-"`
	Head      string `json:"-"`
	Branch    string `json:"-"`
	Settled   string `json:"-"`
	Deadline  int64  `json:"-"`
	MessageID string `json:"-"`
}

func (w CIWatch) Active() bool { return w.State == "watching" || w.State == "repairing" }

func (s *Store) CIWatches(ctx context.Context, chatID string) (map[string]CIWatch, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT url,revision,state,reason,head,branch,settled,attempts,deadline,coalesce(message_id,'') FROM ci_watches WHERE chat_id=? ORDER BY deadline`, chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	watches := map[string]CIWatch{}
	for rows.Next() {
		var w CIWatch
		if err := rows.Scan(&w.URL, &w.Revision, &w.State, &w.Reason, &w.Head, &w.Branch, &w.Settled, &w.Attempts, &w.Deadline, &w.MessageID); err != nil {
			return nil, err
		}
		watches[w.URL] = w
	}
	return watches, rows.Err()
}

// WatchCreatedPull records only creations made during an active turn. Repeated
// deliveries must never re-enable a watch the user already stopped.
func (s *Store) WatchCreatedPull(ctx context.Context, chatID, link string) error {
	return s.write(ctx, func(tx *sql.Tx) error {
		// Manual watches and links in transcripts cannot establish ownership.
		if _, err := tx.ExecContext(ctx, `INSERT INTO pull_origins(url,chat_id,message_id)
 SELECT ?,id,active_message_id FROM chats WHERE id=? AND active_message_id IS NOT NULL AND archived=0
 ON CONFLICT DO NOTHING`, link, chatID); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO ci_watches(chat_id,url,revision,state,head,deadline,message_id)
 SELECT id,?,?,'watching','',?,active_message_id FROM chats WHERE id=? AND active_message_id IS NOT NULL AND archived=0
 ON CONFLICT DO NOTHING`, link, id(), time.Now().Add(2*time.Hour).Unix(), chatID)
		return err
	})
}

// StartCIWatch binds an explicit request to the head shown to the user.
func (s *Store) StartCIWatch(ctx context.Context, chatID, link, head, branch, revision string) error {
	result, err := s.db.ExecContext(ctx, `INSERT INTO ci_watches(chat_id,url,revision,state,head,branch,deadline)
 VALUES(?,?,?,'watching',?,?,?)
 ON CONFLICT(chat_id,url) DO UPDATE SET revision=excluded.revision,state='watching',head=excluded.head,branch=excluded.branch,
 deadline=excluded.deadline,reason='',settled='',attempts=0,message_id=NULL
 WHERE revision=? AND state NOT IN ('watching','repairing')`, chatID, link, id(), head, branch, time.Now().Add(2*time.Hour).Unix(), revision)
	return changedWatch(result, err)
}

func changedWatch(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return ErrStale
	}
	return nil
}

func (s *Store) SaveCIWatch(ctx context.Context, chatID string, w CIWatch) error {
	return s.write(ctx, func(tx *sql.Tx) error {
		if err := changedWatch(tx.ExecContext(ctx, `UPDATE ci_watches SET revision=?,state=?,reason=?,head=?,branch=?,settled=?
  WHERE chat_id=? AND url=? AND revision=? AND state IN ('watching','repairing')`, id(), w.State, w.Reason, w.Head, w.Branch, w.Settled, chatID, w.URL, w.Revision)); err != nil {
			return err
		}
		if w.State == "passed" || w.State == "attention" {
			payload, _ := json.Marshal(map[string]string{"url": w.URL, "reason": w.Reason})
			return addActivity(ctx, tx, chatID, "ci:"+w.Revision, "notification.ci."+w.State, payload)
		}
		return nil
	})
}

// Claim the watch in the message transaction so a stale scan cannot start a
// second repair or override a stop. A failed admission consumes no attempt.
func claimCIRepair(ctx context.Context, tx *sql.Tx, chatID, revision, messageID string) error {
	return changedWatch(tx.ExecContext(ctx, `UPDATE ci_watches SET revision=?,state='repairing',attempts=attempts+1,message_id=?,settled=''
 WHERE chat_id=? AND revision=? AND state='watching' AND attempts<3 AND deadline>?
 AND EXISTS(SELECT 1 FROM chats WHERE id=? AND archived=0 AND status IN ('idle','stopped'))`, id(), messageID, chatID, revision, time.Now().Unix(), chatID))
}

// A push is only a candidate. GitHub must independently report this exact
// commit on the PR before the watcher can follow it.
func (s *Store) RecordCIPush(ctx context.Context, chatID, repo, branch, head string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO ci_pushes(chat_id,repository,branch,head,message_id)
 SELECT id,?,?,?,active_message_id FROM chats WHERE id=? AND active_message_id IS NOT NULL
 ON CONFLICT(chat_id,repository,branch) DO UPDATE SET head=excluded.head,message_id=excluded.message_id`, repo, branch, head, chatID)
	return err
}

func (s *Store) CIPush(ctx context.Context, chatID, repo, branch, messageID string) (string, error) {
	var head string
	err := s.db.QueryRowContext(ctx, "SELECT head FROM ci_pushes WHERE chat_id=? AND repository=? AND branch=? AND message_id=?", chatID, repo, branch, messageID).Scan(&head)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return head, err
}
