CREATE TABLE IF NOT EXISTS git_fetches (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    repository TEXT NOT NULL COLLATE NOCASE,
    revision TEXT NOT NULL,
    PRIMARY KEY(chat_id, repository)
);

CREATE TABLE IF NOT EXISTS workspace_clones (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    repository TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    PRIMARY KEY(chat_id, path)
);
