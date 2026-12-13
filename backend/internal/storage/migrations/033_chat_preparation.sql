-- The chat retains its original default image. The worker selects the actual
-- image once, before creating a container or delivering the first message.
CREATE TABLE IF NOT EXISTS chat_preparation (
 chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
 message_id TEXT,
 attempt TEXT,
 started INTEGER,
 ended INTEGER,
 outcome TEXT CHECK(outcome IN ('running','ready','failed','stopped')),
 steps TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(steps)),
 image TEXT,
 build_commit TEXT NOT NULL DEFAULT '',
 FOREIGN KEY(message_id,chat_id) REFERENCES messages(id,chat_id)
);
CREATE INDEX IF NOT EXISTS chat_setup_output ON activity(chat_id,sequence) WHERE kind='setup.output';
CREATE TRIGGER IF NOT EXISTS immutable_prepared_image
BEFORE UPDATE OF image,build_commit ON chat_preparation
WHEN OLD.image IS NOT NULL AND (NEW.image IS NOT OLD.image OR NEW.build_commit <> OLD.build_commit)
BEGIN SELECT RAISE(ABORT, 'prepared image is immutable'); END;
