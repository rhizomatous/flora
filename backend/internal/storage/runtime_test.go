package storage

import (
	"fmt"
	"reflect"
	"testing"
	"time"
)

func TestRemoveRuntimeLeasesPreservesChats(t *testing.T) {
	root := t.TempDir()
	s := openTest(t, root)
	_, c := fixture(t, s)
	body, err := migrations.ReadFile("migrations/015_runtime_leases.sql")
	must(t, err)
	_, err = s.db.Exec(string(body))
	must(t, err)
	_, err = s.db.Exec("INSERT INTO runtime_leases(chat_id, expires_at) VALUES (?, ?)", c.ID, time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano))
	must(t, err)
	entries, err := migrations.ReadDir("migrations")
	must(t, err)
	_, err = s.db.Exec(fmt.Sprintf("PRAGMA user_version=%d", migrationIndex(entries, "032_remove_runtime_leases.sql")))
	must(t, err)
	must(t, s.Close())
	s = openTest(t, root)
	var tables int
	must(t, s.db.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='runtime_leases'").Scan(&tables))
	if tables != 0 {
		t.Fatal("runtime leases survived upgrade")
	}
	saved, err := s.Chat(ctx, c.ID)
	must(t, err)
	if !reflect.DeepEqual(saved, c) {
		t.Fatal("removing runtime leases changed the saved chat")
	}
}
