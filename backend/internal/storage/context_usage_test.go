package storage

import "testing"

func TestContextFollowsMainSessionAcrossReopen(t *testing.T) {
	root := t.TempDir()
	s := openTest(t, root)
	_, c := fixture(t, s)
	c.SessionID = "main"
	must(t, s.BindRuntime(ctx, c.ID, "container", c.SessionID))
	save := func(c Chat, n int64) { t.Helper(); must(t, s.SaveChatContext(ctx, c, "provider", "a", n, 2000)) }
	save(c, 1200)
	save(c, 300)
	save(c, 300)
	child := c
	child.SessionID = "child"
	save(child, 90000)
	var events int
	must(t, s.db.QueryRow("SELECT count(*) FROM activity WHERE chat_id=? AND kind='context.updated'", c.ID).Scan(&events))
	if events != 2 {
		t.Fatalf("got %d context events", events)
	}
	must(t, s.Close())
	s = openTest(t, root)
	u, err := s.ChatContext(ctx, c.ID)
	must(t, err)
	if u.Limit == nil || *u.Limit != 2000 || u.Tokens == nil || *u.Tokens != 300 || u.Model != "a" {
		t.Fatalf("saved window: %+v", u)
	}
}
