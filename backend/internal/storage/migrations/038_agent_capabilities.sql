-- Checkout issues a fresh credential pair on every start.
CREATE TABLE IF NOT EXISTS machine_capabilities (
    chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
    github_digest TEXT NOT NULL UNIQUE,
    agent_digest TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL
);
DROP TABLE IF EXISTS github_capabilities;
