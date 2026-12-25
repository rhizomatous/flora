package storage

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func TestMachineCapabilitiesUpgradeAndRestart(t *testing.T) {
	root := t.TempDir()
	s := openTest(t, root)
	_, chat := fixture(t, s)
	_, err := s.db.Exec("DROP TABLE chat_environment_requests; DROP TABLE environment_variables; DROP TABLE compaction_choices; DROP INDEX chats_folder; ALTER TABLE chats DROP COLUMN folder_id; DROP TABLE chat_folders; DROP TABLE chat_read_state; ALTER TABLE chats DROP COLUMN execution; ALTER TABLE chat_requests DROP COLUMN selection; DROP TABLE attachments; ALTER TABLE chat_requests DROP COLUMN attachments; ALTER TABLE chats DROP COLUMN pinned_at; ALTER TABLE chats DROP COLUMN archived; ALTER TABLE chats DROP COLUMN organization_revision; DROP TABLE subagent_messages; DROP TABLE subagents; DROP TABLE automation_runs; DROP TABLE automations; DROP TABLE IF EXISTS context_limits; DROP TABLE usage_steps; DROP TABLE usage_messages; DROP TABLE usage_capture; DROP TABLE installation_settings; DROP TABLE chat_requests; DROP TABLE machine_capabilities; PRAGMA user_version=2")
	must(t, err)
	must(t, s.Close())
	s = openTest(t, root)
	credential := strings.Repeat("credential", 8)
	must(t, s.ReplaceMachineCapabilities(ctx, chat.ID, credential, "agent-"+credential, time.Now().Add(time.Hour)))
	var digest, agentDigest string
	must(t, s.db.QueryRow("SELECT github_digest,agent_digest FROM machine_capabilities WHERE chat_id=?", chat.ID).Scan(&digest, &agentDigest))
	if digest != capabilityDigest(credential) || agentDigest != capabilityDigest("agent-"+credential) {
		t.Fatal("saved raw container credential")
	}
	must(t, s.Close())
	s = openTest(t, root)
	id, err := s.GitHubCapability(ctx, credential, time.Now())
	must(t, err)
	if id != chat.ID {
		t.Fatal("credential lost across reopen")
	}
	agent := "agent-" + credential
	id, err = s.AgentCapability(ctx, agent, time.Now())
	must(t, err)
	if id != chat.ID {
		t.Fatal("agent credential lost across reopen")
	}
	if _, err = s.AgentCapability(ctx, credential, time.Now()); !errors.Is(err, ErrNotFound) {
		t.Fatal("GitHub credential accepted by Flora")
	}
	if _, err = s.GitHubCapability(ctx, agent, time.Now()); !errors.Is(err, ErrNotFound) {
		t.Fatal("Flora credential accepted by GitHub")
	}
	if _, err = s.AgentCapability(ctx, agent, time.Now().Add(2*time.Hour)); !errors.Is(err, ErrNotFound) {
		t.Fatal("expired Flora credential accepted")
	}
	if _, err := s.Chat(ctx, chat.ID); err != nil {
		t.Fatal("migration lost existing chat")
	}
	if _, err := s.GitHubCapability(ctx, credential, time.Now().Add(2*time.Hour)); !errors.Is(err, ErrNotFound) {
		t.Fatal("expired credential accepted")
	}
	must(t, s.ReplaceMachineCapabilities(ctx, chat.ID, credential, "new-"+agent, time.Now().Add(time.Hour)))
	if _, err = s.AgentCapability(ctx, agent, time.Now()); !errors.Is(err, ErrNotFound) {
		t.Fatal("replaced credential accepted")
	}
	must(t, s.RevokeMachineCapabilities(ctx, chat.ID))
	must(t, s.RevokeMachineCapabilities(ctx, chat.ID))
	if _, err = s.AgentCapability(ctx, "new-"+agent, time.Now()); !errors.Is(err, ErrNotFound) {
		t.Fatal("revoked Flora credential accepted")
	}
	if _, err := s.GitHubCapability(ctx, credential, time.Now()); !errors.Is(err, ErrNotFound) {
		t.Fatal("revoked credential accepted")
	}
}
