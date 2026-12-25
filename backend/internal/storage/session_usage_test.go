package storage

import (
	"encoding/json"
	"testing"
	"time"
)

func TestSessionTotalsKeepTurnDetailAndSurviveReopen(t *testing.T) {
	dir := t.TempDir()
	s := openTest(t, dir)
	project, c := fixture(t, s)
	other, err := s.CreateChat(ctx, project.ID, "Other", image, "2.5.1")
	must(t, err)
	must(t, s.BindRuntime(ctx, c.ID, "machine", "root"))
	accepted, err := s.AcceptMessage(ctx, c.ID, "request", "work")
	must(t, err)
	must(t, s.LinkRuntimeMessage(ctx, c.ID, accepted.Message.ID, "user"))
	var u SessionUsage
	must(t, json.Unmarshal([]byte(`{"id":"root","time":{"created":50},"title":"Done","cost":0.015,"tokens":{"input":150,"output":30,"reasoning":7,"cache":{"read":33,"write":42}}}`), &u))
	for _, chat := range []string{other.ID, c.ID, c.ID} {
		must(t, s.SaveSessionUsage(ctx, chat, u))
	}
	must(t, s.SaveUsageMessage(ctx, c.ID, "root", "", "", usageFixture("reply", "user", "0.01", 100)))
	*u.Tokens.Input = 99
	if err := s.SaveSessionUsage(ctx, c.ID, u); err != ErrInvalid {
		t.Fatalf("regressing total: %v", err)
	}
	must(t, s.SetUsageCapture(ctx, c.ID, UsageCapture{Complete: true}))
	must(t, s.SetUsageCapture(ctx, other.ID, UsageCapture{Reason: "runtime_stopped"}))
	must(t, s.Close())
	s = openTest(t, dir)
	var attributed int
	must(t, s.db.QueryRow("SELECT count(*) FROM usage_messages WHERE chat_id=? AND turn_id=?", c.ID, accepted.Message.ID).Scan(&attributed))
	report, err := s.UsageReport(ctx, time.UnixMilli(0), time.UnixMilli(200))
	must(t, err)
	total := report.Total
	if attributed != 1 || total.Steps != 1 || !total.Incomplete || len(report.Chats) != 2 || len(report.Models) != 2 || total.CostUSD == nil || *total.CostUSD != 0.03 || total.Input != 300 || total.Output != 60 || total.Reasoning != 14 || total.CacheRead != 66 || total.CacheWrite != 84 {
		t.Fatalf("attributed=%d report=%+v", attributed, report)
	}
	remainder, err := s.UsageReport(ctx, time.UnixMilli(0), time.UnixMilli(100))
	must(t, err)
	if remainder.Total.Steps != 0 || remainder.Total.Input != 200 || len(remainder.Models) != 1 || remainder.Models[0].Label != "Unattributed" || remainder.Total.CostUSD == nil || *remainder.Total.CostUSD != 0.02 {
		t.Fatalf("incorrect session remainder: %+v", remainder)
	}
	calls, err := s.UsageReport(ctx, time.UnixMilli(100), time.UnixMilli(200))
	must(t, err)
	if calls.Total.Incomplete || calls.Total.Input != 100 || calls.Total.CostUSD == nil || *calls.Total.CostUSD != 0.01 {
		t.Fatalf("unattributed spend leaked into reply: %+v", calls)
	}
}
