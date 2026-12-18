CREATE TABLE IF NOT EXISTS chat_post_create (
    chat_id TEXT PRIMARY KEY REFERENCES chat_preparation(chat_id) ON DELETE CASCADE,
    command TEXT NOT NULL
);
