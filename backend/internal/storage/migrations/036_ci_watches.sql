CREATE TABLE IF NOT EXISTS ci_watches (
 chat_id TEXT NOT NULL REFERENCES chats(id),
 url TEXT NOT NULL,
 revision TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL CHECK(state IN ('watching','repairing','passed','attention','stopped')),
 reason TEXT NOT NULL DEFAULT '',
 head TEXT NOT NULL,
 branch TEXT NOT NULL DEFAULT '',
 settled TEXT NOT NULL DEFAULT '',
 attempts INTEGER NOT NULL DEFAULT 0,
 deadline INTEGER NOT NULL,
 message_id TEXT REFERENCES messages(id),
 PRIMARY KEY(chat_id,url)
);

CREATE TABLE IF NOT EXISTS ci_pushes (
 chat_id TEXT NOT NULL REFERENCES chats(id),
 repository TEXT NOT NULL,
 branch TEXT NOT NULL,
 head TEXT NOT NULL,
 message_id TEXT NOT NULL REFERENCES messages(id),
 PRIMARY KEY(chat_id,repository,branch)
);
