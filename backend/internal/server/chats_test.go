package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/auth"
	"github.com/rhizomatous/flora/backend/internal/chat"
	"github.com/rhizomatous/flora/backend/internal/settings"
	"github.com/rhizomatous/flora/backend/internal/storage"
	"github.com/rhizomatous/flora/backend/internal/testfixture"
	"github.com/rhizomatous/flora/backend/internal/webassets"
	sse "github.com/tmaxmax/go-sse"
)

func chatAPI(t *testing.T, interactive ...bool) (*storage.Store, *chat.Service, *auth.Service, string, storage.Project, func()) {
	t.Helper()
	fixture, err := testfixture.New(context.Background(), t.TempDir(), len(interactive) > 0 && interactive[0])
	if err != nil {
		t.Fatal(err)
	}
	return fixture.Store, fixture.Service, fixture.Auth, fixture.Token, fixture.Project, fixture.Close
}

func TestChatAPIAuthenticationValidationAndReplay(t *testing.T) {
	// Keep the first turn active until the test answers the fixture's question.
	store, svc, authentication, token, project, cleanup := chatAPI(t, true)
	defer cleanup()
	server := httptest.NewUnstartedServer(nil)
	origin := "http://" + server.Listener.Addr().String()
	server.Config.Handler = New(webassets.FS(), authentication, settings.New(store), origin, svc)
	server.Start()
	defer server.Close()
	call := func(method, path, body, cookie, requestOrigin string, want int) []byte {
		t.Helper()
		r, _ := http.NewRequest(method, server.URL+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", requestOrigin)
		if cookie != "" {
			r.AddCookie(&http.Cookie{Name: cookieName, Value: cookie})
		}
		res, err := server.Client().Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		if res.StatusCode != want {
			t.Fatalf("%s %s = %d, want %d: %s", method, path, res.StatusCode, want, b)
		}
		if strings.Contains(string(b), "test-secret") {
			t.Fatal("credential leaked")
		}
		return b
	}
	for _, route := range []struct{ method, path string }{
		{"GET", "/api/folders"}, {"POST", "/api/folders"}, {"PATCH", "/api/folders/missing"}, {"DELETE", "/api/folders/missing"},
		{"GET", "/api/notifications"}, {"POST", "/api/chats/read"},
		{"GET", "/api/chats/missing/runtime"}, {"POST", "/api/chats/missing/wake"},
		{"POST", "/api/chats/missing/interrupt"}, {"POST", "/api/chats/missing/stop"},
		{"POST", "/api/chats/missing/regenerate-title"},
		{"PATCH", "/api/chats/missing"}, {"GET", "/api/chats"}, {"GET", "/api/chats/missing/setup-log"}, {"HEAD", "/api/chats/missing/setup-log"}, {"GET", "/api/chats/missing"}, {"GET", "/api/chats/missing/events"}, {"GET", "/api/chats/missing/questions"}, {"POST", "/api/projects/" + project.ID + "/chats"}, {"POST", "/api/chats/missing/messages"}, {"POST", "/api/chats/missing/questions/question/reply"},
	} {
		call(route.method, route.path, "{}", "", origin, 401)
		if route.method == "POST" || route.method == "PATCH" || route.method == "DELETE" {
			call(route.method, route.path, "{}", token, "https://evil.test", 403)
		}
	}
	body := `{"title":"Persistent API chat","requestID":"initial","text":"First prompt"}`
	path := "/api/projects/" + project.ID + "/chats"
	for _, invalid := range []string{`{"title":"Test","requestID":"bad","text":""}`, `{"title":"Test","requestID":"bad","text":"` + strings.Repeat("🌸", 32769) + `"}`, "{\"text\":\"" + string([]byte{255}) + "\"}", `{} {}`, `{"unknown":1}`} {
		call("POST", path, invalid, token, origin, 400)
	}
	var c storage.Chat
	if err := json.Unmarshal(call("POST", path, body, token, origin, 202), &c); err != nil {
		t.Fatal(err)
	}
	var duplicate storage.Chat
	json.Unmarshal(call("POST", path, body, token, origin, 202), &duplicate)
	if c.ID != duplicate.ID {
		t.Fatal("creation retry created a second chat")
	}

	for _, bad := range []string{`{}`, `{"observed":[]}`, `{"observed":[{"chatID":"missing","revision":-1}]}`, `{"observed":[],"unknown":true}`} {
		call("POST", "/api/chats/read", bad, token, origin, 400)
	}
	call("POST", "/api/chats/read", `{"observed":[{"chatID":"missing","revision":0}]}`, token, origin, 404)
	observed := fmt.Sprintf(`{"observed":[{"chatID":%q,"revision":%d}]}`, c.ID, c.ActivityRevision)
	call("POST", "/api/chats/read", observed, token, origin, 200)
	var readFeed struct {
		Chats []storage.Chat `json:"chats"`
	}
	if err := json.Unmarshal(call("GET", "/api/notifications", "", token, "", 200), &readFeed); err != nil {
		t.Fatal(err)
	}
	foundRead := false
	for _, row := range readFeed.Chats {
		if row.ID == c.ID {
			foundRead = row.LastViewedRevision == c.ActivityRevision
		}
	}
	if !foundRead {
		t.Fatal("feed omitted durable read position")
	}
	organizationPath := "/api/chats/" + c.ID
	for _, bad := range []string{`{}`, `{"revision":-1}`, `{"revision":0,"title":"Ignored"}`} {
		call("POST", organizationPath+"/regenerate-title", bad, token, origin, 400)
	}
	call("POST", organizationPath+"/regenerate-title", `{"revision":0}`, token, origin, 409)
	for _, bad := range []string{`{}`, `{"revision":0}`, `{"revision":0,"title":" "}`, `{"revision":0,"title":"Valid","unknown":true}`, `{"revision":-1,"pinned":true}`} {
		call("PATCH", organizationPath, bad, token, origin, 400)
	}
	call("PATCH", "/api/chats/missing", `{"revision":0,"title":"Valid"}`, token, origin, 404)
	var organized storage.Chat
	if err := json.Unmarshal(call("PATCH", organizationPath, `{"revision":0,"title":"Useful name","pinned":true}`, token, origin, 200), &organized); err != nil {
		t.Fatal(err)
	}
	if organized.Title != "Useful name" || organized.PinnedAt == "" || organized.OrganizationRevision != 1 {
		t.Fatal(organized)
	}
	call("PATCH", organizationPath, `{"revision":0,"title":"Stale name"}`, token, origin, 409)
	json.Unmarshal(call("PATCH", organizationPath, `{"revision":1,"archived":true}`, token, origin, 200), &organized)
	if !organized.Archived || organized.PinnedAt != "" {
		t.Fatal(organized)
	}
	for _, endpoint := range []string{"/api/chats", "/api/notifications", organizationPath} {
		data := call("GET", endpoint, "", token, "", 200)
		if !strings.Contains(string(data), `"Title":"Useful name"`) || !strings.Contains(string(data), `"Archived":true`) {
			t.Fatalf("organization missing from %s: %s", endpoint, data)
		}
	}
	call("PATCH", organizationPath, `{"revision":2,"archived":false}`, token, origin, 200)
	var folder storage.ChatFolder
	json.Unmarshal(call("POST", "/api/folders", `{"name":"Release"}`, token, origin, 200), &folder)
	call("POST", "/api/folders", `{"name":" release "}`, token, origin, 409)
	call("POST", "/api/folders", `{"name":" "}`, token, origin, 400)
	call("POST", "/api/folders", "{\"name\":\""+string([]byte{255})+"\"}", token, origin, 400)
	call("PATCH", "/api/folders/"+folder.ID, `{"name":"Renamed"}`, token, origin, 400)
	call("PATCH", "/api/folders/"+folder.ID, `{"name":"Renamed","revision":0}`, token, origin, 200)
	call("DELETE", "/api/folders/"+folder.ID, `{"revision":0}`, token, origin, 409)
	call("PATCH", organizationPath, fmt.Sprintf(`{"folderID":%q,"revision":3}`, folder.ID), token, origin, 200)
	for _, endpoint := range []string{"/api/chats", "/api/notifications", organizationPath} {
		if !strings.Contains(string(call("GET", endpoint, "", token, "", 200)), `"FolderID":"`+folder.ID+`"`) {
			t.Fatal("missing folder membership", endpoint)
		}
	}
	call("DELETE", "/api/folders/"+folder.ID, `{"revision":1}`, token, origin, 200)
	call("PATCH", organizationPath, fmt.Sprintf(`{"folderID":%q,"revision":5}`, folder.ID), token, origin, 404)

	call("GET", "/api/chats/"+c.ID+"/setup-log", "", token, "", 404)
	paths, err := store.Paths(context.Background(), c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(paths.Logs, "setup.log"), []byte("full retained setup output\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if got := call("GET", "/api/chats/"+c.ID+"/setup-log", "", token, "", 200); string(got) != "full retained setup output\n" {
		t.Fatal("full setup log download lost output")
	}
	waitForStatus := func(want storage.Status) {
		t.Helper()
		deadline := time.Now().Add(10 * time.Second)
		for {
			current, err := store.Chat(t.Context(), c.ID)
			if err != nil {
				t.Fatal(err)
			}
			if current.Status == want {
				return
			}
			if current.Status == storage.Failed || time.Now().After(deadline) {
				t.Fatalf("waiting for %s, got %s (%s)", want, current.Status, current.StatusReason)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	waitForStatus(storage.Waiting)
	call("POST", "/api/chats/"+c.ID+"/messages", `{"requestID":"active","text":"not queued"}`, token, origin, 409)
	call("GET", "/api/chats/"+c.ID+"/events?after=invalid", "", token, "", 400)
	call("GET", "/api/chats/missing/events", "", token, "", 404)
	read := func(after string, stopKind string) []storage.Activity {
		t.Helper()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		r, _ := http.NewRequestWithContext(ctx, "GET", server.URL+"/api/chats/"+c.ID+"/events", nil)
		r.AddCookie(&http.Cookie{Name: cookieName, Value: token})
		r.Header.Set("Last-Event-ID", after)
		res, err := server.Client().Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.Header.Get("Content-Type") != "text/event-stream" {
			t.Fatal("not SSE")
		}
		rows := []storage.Activity{}
		for event, err := range sse.Read(res.Body, nil) {
			if err != nil {
				t.Fatal(err)
			}
			var row storage.Activity
			if json.Unmarshal([]byte(event.Data), &row) != nil {
				t.Fatal("invalid event JSON")
			}
			if len(rows) > 0 && row.Sequence <= rows[len(rows)-1].Sequence {
				t.Fatal("replay out of order")
			}
			rows = append(rows, row)
			if row.Kind == stopKind {
				return rows
			}
		}
		t.Fatal("missing event")
		return nil
	}
	initial := read("", "message.accepted")
	cursor := initial[len(initial)-1].Sequence
	// No browser stream remains connected. Work must still complete and persist.
	call("POST", "/api/chats/"+c.ID+"/questions/que_browser/reply", `{"answers":[["Yes"]]}`, token, origin, 200)
	waitForStatus(storage.Idle)
	call("GET", "/api/chats/"+c.ID, "", token, "", 200)
	if err := store.AppendActivity(context.Background(), c.ID, "reconnect-marker", "test.reconnect", json.RawMessage(`{"saved":true}`)); err != nil {
		t.Fatal(err)
	}
	replayed := read(fmt.Sprint(cursor), "test.reconnect")
	completed := false
	for _, row := range replayed {
		if row.Kind == "turn.completed" {
			completed = true
		}
		if row.Sequence <= cursor {
			t.Fatal("duplicate after cursor")
		}
	}
	if !completed {
		t.Fatal("missed completion activity")
	}
	// The maximum decoded size is accepted even when every codepoint is multibyte.
	maxBody, _ := json.Marshal(map[string]string{"requestID": "max", "text": strings.Repeat("🌸", 32768)})
	call("POST", "/api/chats/"+c.ID+"/messages", string(maxBody), token, origin, 202)
	call("POST", "/api/chats/"+c.ID+"/messages", string(maxBody), token, origin, 202)
	// New saves reach an already connected client within one second. Revoking
	// its session also ends that open stream rather than leaking future activity.
	streamCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(streamCtx, "GET", server.URL+"/api/chats/"+c.ID+"/events", nil)
	req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
	res, err := server.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	arrival := make(chan time.Time, 1)
	closed := make(chan struct{})
	go func() {
		defer close(closed)
		for event, err := range sse.Read(res.Body, nil) {
			if err != nil {
				return
			}
			if strings.Contains(event.Data, "live-marker") {
				arrival <- time.Now()
			}
		}
	}()
	savedAt := time.Now()
	if err := store.AppendActivity(context.Background(), c.ID, "live-marker", "test.live", json.RawMessage(`{}`)); err != nil {
		t.Fatal(err)
	}
	select {
	case at := <-arrival:
		if at.Sub(savedAt) >= time.Second {
			t.Fatal("status delivery exceeded one second")
		}
	case <-time.After(time.Second):
		t.Fatal("no live event")
	}
	if err := authentication.Logout(context.Background(), token); err != nil {
		t.Fatal(err)
	}
	select {
	case <-closed:
	case <-time.After(time.Second):
		t.Fatal("revoked stream stayed open")
	}
	call("GET", "/api/chats/"+c.ID+"/events", "", token, "", 401)
}

func TestChatDetailIncludesUsageWithoutLeakingChildTranscript(t *testing.T) {
	store, svc, authentication, token, project, cleanup := chatAPI(t)
	defer cleanup()
	ctx := context.Background()
	c, err := store.CreateChat(ctx, project.ID, "Usage", "flora@sha256:"+strings.Repeat("a", 64), "1")
	if err != nil {
		t.Fatal(err)
	}
	c.SessionID = "root"
	if err := store.BindRuntime(ctx, c.ID, "browser-container", c.SessionID); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveChatContext(ctx, c, "fixture", "large", 45800, 90000); err != nil {
		t.Fatal(err)
	}
	raw := json.RawMessage(`{"info":{"id":"child-message","role":"assistant","time":{"completed":1}},"parts":[{"id":"step","type":"step-finish","cost":0.025,"tokens":{"input":12,"output":34,"reasoning":0,"cache":{"read":0,"write":0}}},{"type":"text","text":"child-only-transcript"}]}`)
	if err := store.SaveUsageMessage(ctx, c.ID, "child", "", "", raw); err != nil {
		t.Fatal(err)
	}
	if err := store.SetUsageCapture(ctx, c.ID, storage.UsageCapture{Complete: true, Revision: c.UpdatedAt}); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(nil)
	server.Config.Handler = New(webassets.FS(), authentication, settings.New(store), "http://"+server.Listener.Addr().String(), svc)
	server.Start()
	defer server.Close()
	req, _ := http.NewRequest("GET", server.URL+"/api/chats/"+c.ID, nil)
	req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
	response, err := server.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var detail struct {
		ContextUsage storage.ContextUsage
		Usage        storage.UsageSummary `json:"usage"`
		Messages     []storage.Message    `json:"messages"`
	}
	if err := json.NewDecoder(response.Body).Decode(&detail); err != nil {
		t.Fatal(err)
	}
	saved, err := store.Chat(ctx, c.ID)
	if err != nil || saved.Status != storage.Stopped {
		t.Fatalf("opening chat changed machine state: %s, %v", saved.Status, err)
	}
	u := detail.ContextUsage
	if u.Tokens == nil || *u.Tokens != 45800 || u.Limit == nil || *u.Limit != 90000 {
		t.Fatalf("unexpected offline context: %+v", u)
	}
	if response.StatusCode != 200 || detail.Usage.CostUSD == nil || *detail.Usage.CostUSD != 0.025 || detail.Usage.Input != 12 || len(detail.Messages) != 0 {
		t.Fatalf("incorrect usage detail: %+v", detail)
	}
}

func TestSavedSubagentAPIWithoutRuntime(t *testing.T) {
	store, _, authentication, token, project, cleanup := chatAPI(t)
	defer cleanup()
	ctx := context.Background()
	c, err := store.CreateChat(ctx, project.ID, "Subagents", "flora@sha256:"+strings.Repeat("a", 64), "1")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.BindRuntime(ctx, c.ID, "container", "root"); err != nil {
		t.Fatal(err)
	}
	raw := json.RawMessage(`{"info":{"id":"prompt","sessionID":"child","role":"user","time":{"created":1}},"parts":[{"type":"text","text":"Inspect code"}]}`)
	if err := store.SaveSubagent(ctx, c.ID, storage.Subagent{ID: "child", ParentID: "root", Title: "Inspect code", Status: "idle", Collection: "complete"}, []json.RawMessage{raw}); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(nil)
	origin := "http://" + server.Listener.Addr().String()
	server.Config.Handler = New(webassets.FS(), authentication, settings.New(store), origin)
	server.Start()
	defer server.Close()
	req, _ := http.NewRequest("GET", server.URL+"/api/chats", nil)
	req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
	res, err := server.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	var chats []chatView
	err = json.NewDecoder(res.Body).Decode(&chats)
	res.Body.Close()
	if err != nil || res.StatusCode != 200 || len(chats) != 1 || len(chats[0].Subagents) != 1 {
		t.Fatalf("missing chat subagent summaries: %+v %v", chats, err)
	}
	summary := chats[0].Subagents[0]
	if summary.ID != "child" || summary.Number != 1 || summary.Title != "Inspect code" {
		t.Fatalf("incorrect subagent summary: %+v", summary)
	}

	for _, tc := range []struct {
		path          string
		authenticated bool
		status        int
	}{
		{"/api/chats/" + c.ID + "/subagents/child", false, 401},
		{"/api/chats/" + c.ID + "/subagents/child", true, 200},
		{"/api/chats/foreign/subagents/child", true, 404},
		{"/api/chats/" + c.ID + "/subagents/missing", true, 404},
	} {
		req, _ := http.NewRequest("GET", server.URL+tc.path, nil)
		if tc.authenticated {
			req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
		}
		res, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != tc.status {
			t.Fatalf("%s: %d %s", tc.path, res.StatusCode, body)
		}
		if tc.status == 200 && !strings.Contains(string(body), "Inspect code") {
			t.Fatal("missing saved prompt")
		}
	}
}

func TestMissingChatServiceExplainsServerConfiguration(t *testing.T) {
	store, _, authentication, token, project, cleanup := chatAPI(t)
	defer cleanup()
	handler := New(webassets.FS(), authentication, settings.New(store), "https://flora.test")
	for _, route := range []struct{ method, path string }{
		{"GET", "/api/models"},
		{"GET", "/api/commands"},
		{"GET", "/api/attachments/policy"},
		{"GET", "/api/chats/missing/runtime"},
		{"POST", "/api/projects/" + project.ID + "/chats"},
	} {
		t.Run(route.method+" "+route.path, func(t *testing.T) {
			r := httptest.NewRequest(route.method, route.path, strings.NewReader("{}"))
			r.Header.Set("Origin", "https://flora.test")
			r.Header.Set("Content-Type", "application/json")
			r.AddCookie(&http.Cookie{Name: cookieName, Value: token})
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != http.StatusServiceUnavailable || !strings.Contains(w.Body.String(), "no agent service") || !strings.Contains(w.Body.String(), "startup logs") {
				t.Fatalf("missing service response: %d %s", w.Code, w.Body.String())
			}
		})
	}
}
