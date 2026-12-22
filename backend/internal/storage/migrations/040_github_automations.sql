CREATE TABLE IF NOT EXISTS pull_origins (
 url TEXT NOT NULL,
 chat_id TEXT NOT NULL REFERENCES chats(id),
 message_id TEXT NOT NULL REFERENCES messages(id),
 PRIMARY KEY(url, chat_id)
);
CREATE TABLE IF NOT EXISTS automation_scans (
 automation_id TEXT PRIMARY KEY REFERENCES automations(id),
 since TEXT NOT NULL,
 checked TEXT NOT NULL DEFAULT '',
 error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS automation_events (
 run_id TEXT PRIMARY KEY REFERENCES automation_runs(id),
 claimed_at INTEGER,
 summary TEXT NOT NULL,
 url TEXT NOT NULL,
 occurrence TEXT NOT NULL
);
