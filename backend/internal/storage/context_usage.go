package storage

import (
	"context"
	"database/sql"
)

type ContextUsage struct {
	Tokens   *int64 `json:"tokens"`
	Limit    *int64 `json:"limit"`
	Provider string `json:"provider"`
	Model    string `json:"model"`
	Revision string `json:"-"`
}

// ChatContext works offline. A replacement session starts with an unknown window.
func (s *Store) ChatContext(ctx context.Context, chatID string) (ContextUsage, error) {
	var u ContextUsage
	err := s.db.QueryRowContext(ctx, `SELECT tokens,token_limit,provider,model,revision FROM context_usage u
 JOIN chats c ON c.id=u.chat_id AND c.session_id=u.session_id WHERE u.chat_id=?`, chatID).Scan(&u.Tokens, &u.Limit, &u.Provider, &u.Model, &u.Revision)
	if err == sql.ErrNoRows {
		return ContextUsage{}, nil
	}
	return u, err
}

// SaveChatContext replaces the whole reading, even when compaction reduced it.
// Ignore responses for a session that no longer owns the chat.
func (s *Store) SaveChatContext(ctx context.Context, c Chat, provider, model string, tokens, limit int64) error {
	if c.SessionID == "" || provider == "" || model == "" || tokens <= 0 || tokens > 1e12 || limit <= 0 || limit > 1e12 {
		return ErrInvalid
	}
	return s.write(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO context_usage(chat_id,session_id,revision,provider,model,tokens,token_limit)
 SELECT id,session_id,?,?,?,?,? FROM chats WHERE id=? AND session_id=?
 ON CONFLICT(chat_id) DO UPDATE SET session_id=excluded.session_id,revision=excluded.revision,
 provider=excluded.provider,model=excluded.model,tokens=excluded.tokens,token_limit=excluded.token_limit
 WHERE (session_id,revision,provider,model,tokens,token_limit) IS NOT
 (excluded.session_id,excluded.revision,excluded.provider,excluded.model,excluded.tokens,excluded.token_limit)`, c.UpdatedAt, provider, model, tokens, limit, c.ID, c.SessionID)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil || n == 0 {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO activity(chat_id,event_id,kind,payload,created_at) VALUES(?,?,?,?,?)`, c.ID, id(), "context.updated", "{}", now())
		return err
	})
}
