package chat

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
)

func TestContextUsesOnlyMeasuredRootWindow(t *testing.T) {
	s, _, project := testService(t, newFixture(t))
	c, _ := savedRecoveryTurn(t, s, project)
	ctx := t.Context()
	const valid = `{"sessionID":"ses_one","window":{"measured":1500,"lastOutput":20,"lastReasoning":30,"limit":90000,"model":{"providerID":"p","id":"large"}},"cache":{"last":{"cacheRead":500}},"estimatedTotal":9999}`
	replies := []string{"", valid, valid,
		`{"sessionID":"child","window":{"measured":80000,"lastOutput":2,"lastReasoning":1,"limit":90000,"model":{"providerID":"p","id":"large"}}}`,
		`{"sessionID":"ses_one","window":{"measured":500,"lastOutput":20,"lastReasoning":30,"model":{"providerID":"p","id":"small"}}}`,
		`{"sessionID":"ses_one","window":{"measured":0,"lastOutput":0,"lastReasoning":0,"limit":16001,"model":{"providerID":"p","id":"small"}}}`,
		`{"sessionID":"ses_one","window":{"measured":100,"lastOutput":2,"limit":16001,"model":{"providerID":"p","id":"small"}}}`, "",
		`{"sessionID":"ses_one","window":{"measured":100,"lastOutput":2,"lastReasoning":0,"limit":16001,"model":{"providerID":"p","id":"small"}}}`}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.RequestURI() != "/api/experimental/session/ses_one/context/usage?includeText=false&topItems=1" {
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
		}
		reply := replies[0]
		replies = replies[1:]
		if reply == "" {
			w.WriteHeader(503)
			return
		}
		fmt.Fprintf(w, `{"data":%s}`, reply)
	}))
	defer server.Close()
	rt := newRuntime(provisioning.Endpoint{URL: server.URL, V2: true})
	for i := range len(replies) {
		s.captureContext(ctx, rt, c)
		u, err := s.Store.ChatContext(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			if u.Tokens != nil || u.Limit != nil {
				t.Fatal("expected unknown")
			}
			continue
		}
		tokens, limit, model := int64(1550), int64(90000), "large"
		if i == 8 {
			tokens, limit, model = 102, 16001, "small"
		}
		if u.Tokens == nil || *u.Tokens != tokens || u.Limit == nil || *u.Limit != limit || u.Model != model {
			t.Fatalf("reply %d: %+v", i, u)
		}
	}
}
