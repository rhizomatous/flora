-- Each OpenCode 2 assistant message reports one call. Replace its positional
-- step key before reconciliation so reading the same call cannot bill it twice.
-- Older multi-step messages keep their individual accounting rows.
UPDATE usage_steps AS s SET step_id=message_id
WHERE chat_id IN (SELECT id FROM chats WHERE harness_version IN ('2.5.1','opencode/2.5.1'))
  AND step_id<>message_id
  AND NOT EXISTS (
    SELECT 1 FROM usage_steps other
    WHERE other.chat_id=s.chat_id AND other.session_id=s.session_id
      AND other.message_id=s.message_id AND other.step_id<>s.step_id
  );
