package storage

import (
	"encoding/json"
	"fmt"
	"testing"
)

func TestReportedMainSessionModel(t *testing.T) {
	root := t.TempDir()
	s := openTest(t, root)
	_, c := fixture(t, s)
	must(t, s.BindRuntime(ctx, c.ID, "container", "main"))
	save := func(session, id, provider, model string, created, completed int, parts string) {
		t.Helper()
		raw := json.RawMessage(fmt.Sprintf(`{"info":{"id":%q,"role":"assistant","providerID":%q,"modelID":%q,"time":{"created":%d,"completed":%d}},"parts":%s}`, id, provider, model, created, completed, parts))
		must(t, s.SaveUsageMessage(ctx, c.ID, session, "", "", raw))
	}
	check := func(provider, model string, count int, hasCall bool) {
		t.Helper()
		u, _, err := s.ChatPreviewUsage(ctx, c.ID, nil)
		must(t, err)
		if u.Models != count || (u.Latest != nil) != hasCall || (hasCall && *u.Latest != (ReportedModel{Provider: provider, Model: model})) {
			t.Fatalf("unexpected model summary: %+v latest=%+v", u, u.Latest)
		}
	}
	check("", "", 0, false)
	save("child", "child", "other", "child-model", 99, 100, "[]")
	check("", "", 0, false)
	save("main", "first", "provider", "a", 1, 2, "[]")
	save("main", "pending", "provider", "b", 3, 0, "[]")
	check("provider", "a", 1, true)
	// A step report counts even when optional usage counters are absent or invalid.
	save("main", "second", "provider", "b", 4, 0, `[{"type":"step-finish","tokens":{"input":"unknown"}}]`)
	check("provider", "b", 2, true)
	save("main", "third", "provider", "a", 5, 6, "[]")
	check("provider", "a", 2, true)
	save("main", "z-tie", "other-provider", "a", 5, 6, "[]")
	check("other-provider", "a", 3, true)
	save("main", "missing", "", "", 7, 8, "[]")
	check("", "", 3, true)
	save("main", "partial", "", "reported-model", 9, 10, "[]")
	check("", "reported-model", 4, true)
	must(t, s.Close())
	s = openTest(t, root)
	check("", "reported-model", 4, true)
}

func TestPreviewUsageTracksLatestTaskOnVerifiedParent(t *testing.T) {
	s := openTest(t, t.TempDir())
	_, c := fixture(t, s)
	must(t, s.BindRuntime(ctx, c.ID, "container", "root"))
	agents := []Subagent{{ID: "child", ParentID: "root"}, {ID: "nested", ParentID: "child"}}
	save := func(session, id, model string, created, completed int, parts string) {
		t.Helper()
		raw := json.RawMessage(fmt.Sprintf(`{"info":{"id":%q,"role":"assistant","providerID":"provider","modelID":%q,"time":{"created":%d,"completed":%d}},"parts":[%s]}`, id, model, created, completed, parts))
		must(t, s.SaveUsageMessage(ctx, c.ID, session, "", "", raw))
	}
	task := func(child string, start, end int) string {
		return fmt.Sprintf(`{"type":"tool","tool":"task","state":{"metadata":{"sessionId":%q},"time":{"start":%d,"end":%d}}}`, child, start, end)
	}
	save("root", "first", "parent", 1, 10, task("child", 2, 9))
	save("child", "first", "old", 3, 7, task("nested", 4, 6))
	save("nested", "first", "inner", 5, 6, "")
	save("root", "resume", "parent", 20, 0, task("child", 21, 0))
	save("child", "resume", "new", 22, 0, "")
	save("root", "unrelated", "parent", 30, 31, task("nested", 30, 31))

	main, children, err := s.ChatPreviewUsage(ctx, c.ID, agents)
	must(t, err)
	if main.Latest == nil || main.Latest.Model != "parent" || main.Models != 1 {
		t.Fatalf("child changed main model: %+v", main)
	}
	if child := children["child"]; child == nil || child.Model == nil || child.Model.Model != "old" || child.DurationMS != nil {
		t.Fatalf("unfinished task replaced saved model or retained old timing: %+v", child)
	}
	if nested := children["nested"]; nested == nil || nested.Model == nil || nested.Model.Model != "inner" || nested.DurationMS == nil || *nested.DurationMS != 2 {
		t.Fatalf("nested task used the wrong parent: %+v", nested)
	}
	save("child", "resume", "new", 22, 0, `{"type":"step-finish"}`)
	save("root", "resume", "parent", 20, 27, task("child", 21, 26))
	_, children, err = s.ChatPreviewUsage(ctx, c.ID, agents)
	must(t, err)
	if child := children["child"]; child == nil || child.Model == nil || child.Model.Model != "new" || child.DurationMS == nil || *child.DurationMS != 5 {
		t.Fatalf("wrong resumed model or duration: %+v", child)
	}
	save("child", "unknown", "", 40, 42, "")
	save("root", "invalid", "parent", 39, 43, task("child", 40, 38))
	_, children, err = s.ChatPreviewUsage(ctx, c.ID, agents)
	must(t, err)
	if child := children["child"]; child == nil || (child.Model != nil && child.Model.Model != "") || child.DurationMS != nil {
		t.Fatalf("missing model or invalid timing retained stale details: %+v", child)
	}
}
