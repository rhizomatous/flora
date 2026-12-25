CREATE TABLE IF NOT EXISTS session_usage (
 chat_id TEXT NOT NULL REFERENCES chats(id),
 session_id TEXT NOT NULL,
 created_ms INTEGER NOT NULL,
 pending_title INTEGER NOT NULL,
 cost_nanos INTEGER NOT NULL,
 input_tokens INTEGER NOT NULL,
 output_tokens INTEGER NOT NULL,
 reasoning_tokens INTEGER NOT NULL,
 cache_read_tokens INTEGER NOT NULL,
 cache_write_tokens INTEGER NOT NULL,
 PRIMARY KEY(chat_id,session_id)
);

UPDATE usage_capture SET chat_revision='';
