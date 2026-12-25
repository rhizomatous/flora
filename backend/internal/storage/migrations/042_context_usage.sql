-- Catalog limits cannot be paired with a measured input window.
DROP TABLE IF EXISTS context_limits;
CREATE TABLE IF NOT EXISTS context_usage (
    chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    revision TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    tokens INTEGER NOT NULL,
    token_limit INTEGER NOT NULL
);
