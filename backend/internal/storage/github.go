package storage

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"time"
)

func capabilityDigest(secret string) string {
	digest := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(digest[:])
}

// ReplaceMachineCapabilities rotates both credentials in one transaction.
// Only the digests reach SQLite. Both credentials expire and are revoked together.
func (s *Store) ReplaceMachineCapabilities(ctx context.Context, chatID, github, agent string, expires time.Time) error {
	if len(github) < 32 || len(agent) < 32 || github == agent || !expires.After(time.Now()) {
		return ErrInvalid
	}
	_, err := s.db.ExecContext(ctx, "INSERT INTO machine_capabilities(chat_id, github_digest, agent_digest, expires_at) "+
		"VALUES(?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET github_digest=excluded.github_digest, "+
		"agent_digest=excluded.agent_digest, expires_at=excluded.expires_at", chatID, capabilityDigest(github), capabilityDigest(agent), expires.Unix())
	return err
}

func (s *Store) AgentCapability(ctx context.Context, secret string, now time.Time) (string, error) {
	var chatID string
	err := s.db.QueryRowContext(ctx, "SELECT chat_id FROM machine_capabilities WHERE agent_digest=? AND expires_at>?", capabilityDigest(secret), now.Unix()).Scan(&chatID)
	return chatID, found(err)
}

func (s *Store) GitHubCapability(ctx context.Context, secret string, now time.Time) (string, error) {
	var chatID string
	err := s.db.QueryRowContext(ctx, `SELECT chat_id FROM machine_capabilities WHERE github_digest=? AND expires_at>?`, capabilityDigest(secret), now.Unix()).Scan(&chatID)
	return chatID, found(err)
}

func (s *Store) RevokeMachineCapabilities(ctx context.Context, chatID string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM machine_capabilities WHERE chat_id=?`, chatID)
	return err
}
