package chat

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"regexp"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
)

// Run with OPENCODE_BIN pointing to OpenCode 2.5.1. The provider sends
// inclusive counts, so adding cached input or reasoning twice is observable.
func TestPinnedContextUsage(t *testing.T) {
	binary := os.Getenv("OPENCODE_BIN")
	if binary == "" {
		t.Skip("set OPENCODE_BIN to OpenCode 2.5.1")
	}
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	started, release := make(chan struct{}), make(chan struct{})
	var hold atomic.Bool
	var prompt atomic.Int64
	prompt.Store(45000)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if hold.Swap(false) {
			close(started)
			select {
			case <-release:
			case <-ctx.Done():
				return
			case <-r.Context().Done():
				return
			}
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: "+`{"id":"chatcmpl-test","object":"chat.completion.chunk","created":1,"model":"fixture","choices":[{"index":0,"delta":{"role":"assistant","content":"## Objective\n- Continue the task.\n\n## Work State\n### Completed\n- Reviewed the request.\n\n## Next Move\n1. Continue.\n\n## Important Context\n- Local fixture."},"finish_reason":null}]}`+"\n\n")
		fmt.Fprintf(w, "data: "+`{"id":"chatcmpl-test","object":"chat.completion.chunk","created":1,"model":"fixture","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":%d,"prompt_tokens_details":{"cached_tokens":1000},"completion_tokens":800,"completion_tokens_details":{"reasoning_tokens":600},"total_tokens":%d}}`+"\n\ndata: [DONE]\n\n", prompt.Load(), prompt.Load()+800)
	}))
	defer provider.Close()
	defer cancel()
	config, err := json.Marshal(object{
		"model": "fixture/large", "enabled_providers": []string{"fixture"}, "share": "disabled", "autoupdate": false,
		"provider": object{"fixture": object{"npm": "@ai-sdk/openai-compatible", "name": "Fixture", "options": object{"baseURL": provider.URL + "/v1", "apiKey": "offline"},
			"models": object{
				"large": object{"name": "Large", "limit": object{"context": 100000, "input": 90000, "output": 8000}},
				"small": object{"name": "Small", "limit": object{"context": 16001, "output": 4000}},
			}}}})
	check(err)
	cmd := exec.CommandContext(ctx, binary, "serve", "--hostname", "127.0.0.1", "--port", "0")
	cmd.Dir = t.TempDir()
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + t.TempDir(), "OPENCODE_CONFIG_CONTENT=" + string(config), "OPENCODE_SERVER_PASSWORD=runtime_SECRET", "OPENCODE_DISABLE_PROJECT_CONFIG=true", "OPENCODE_DISABLE_MODELS_FETCH=true"}
	stdout, err := cmd.StdoutPipe()
	check(err)
	cmd.Stderr = os.Stderr
	check(cmd.Start())
	defer func() { cmd.Process.Kill(); cmd.Wait() }()
	lines := bufio.NewScanner(stdout)
	var address string
	for lines.Scan() {
		address = regexp.MustCompile(`http://127\.0\.0\.1:\d+`).FindString(lines.Text())
		if address != "" {
			break
		}
	}
	if address == "" {
		t.Fatal("missing server address")
	}
	rt := newRuntime(provisioning.Endpoint{URL: address, Username: "opencode", Password: "runtime_SECRET", V2: true})
	defer rt.client.CloseIdleConnections()
	var info struct{ Version string }
	check(rt.raw(ctx, "GET", "/api/info", nil, &info))
	if info.Version != "2.5.1" {
		t.Fatal(info.Version)
	}
	s, _, project := testService(t, newFixture(t))
	c, err := s.Store.CreateChat(ctx, project.ID, "fixture", testImage, info.Version)
	check(err)
	model := func(id string) object { return object{"providerID": "fixture", "id": id} }
	var session struct{ ID string }
	check(rt.call(ctx, "POST", "/session", object{"model": model("large"), "title": "Fixture"}, &session))
	c.SessionID = session.ID
	check(s.Store.BindRuntime(ctx, c.ID, "fixture", session.ID))
	path := sessionPath(session.ID)
	post := func(suffix string, body object) { t.Helper(); check(rt.call(ctx, "POST", path+suffix, body, nil)) }
	wait := func() { t.Helper(); check(rt.call(ctx, "POST", "/experimental"+path+"/wait", nil, nil)) }
	verify := func(id string, measured, limit int64, compacted bool) {
		t.Helper()
		var v struct {
			Compacted bool
			Window    struct {
				Measured, LastOutput, LastReasoning, Limit int64
				Model                                      struct{ ID string }
			}
			Cache struct{ Last struct{ CacheRead int64 } }
		}
		check(rt.call(ctx, "GET", "/experimental"+path+"/context/usage?includeText=false&topItems=1", nil, &v))
		if v.Compacted != compacted || v.Cache.Last.CacheRead != 1000 || v.Window.Measured != measured || v.Window.LastOutput != 200 || v.Window.LastReasoning != 600 || v.Window.Limit != limit || v.Window.Model.ID != id {
			t.Fatalf("unexpected native window: %+v", v)
		}
		s.captureContext(ctx, rt, c)
		got, err := s.Store.ChatContext(ctx, c.ID)
		check(err)
		if got.Tokens == nil || *got.Tokens != measured+800 || got.Limit == nil || *got.Limit != limit || got.Model != id {
			t.Fatalf("composer: %+v", got)
		}
	}
	post("/prompt", object{"text": "Hello"})
	wait()
	verify("large", 45000, 90000, false)
	hold.Store(true)
	post("/prompt", object{"text": "Continue"})
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	verify("large", 45000, 90000, false)
	close(release)
	wait()
	prompt.Store(2000)
	post("/compact", object{})
	wait()
	post("/prompt", object{"text": "After compact"})
	wait()
	verify("large", 2000, 90000, true)
	post("/model", object{"model": model("small")})
	post("/prompt", object{"text": "After switch"})
	wait()
	verify("small", 2000, 16001, true)
}
