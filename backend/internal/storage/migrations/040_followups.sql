CREATE TABLE IF NOT EXISTS followups (
    automation_id TEXT PRIMARY KEY REFERENCES automations(id) ON DELETE CASCADE,
    source_message_id TEXT NOT NULL REFERENCES messages(id),
    request_hash BLOB NOT NULL,
    UNIQUE(source_message_id, request_hash)
);
CREATE INDEX IF NOT EXISTS automation_chats ON automations(chat_id);
