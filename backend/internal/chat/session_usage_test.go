package chat

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestLateTitleRefreshReadsOnlySession(t *testing.T) {
	ctx := t.Context()
	s, p, project := testService(t, newFixture(t))
	c, accepted := savedRecoveryTurn(t, s, project)
	if err := s.Store.Transition(ctx, c.ID, accepted.ID, storage.Idle, "Finished"); err != nil {
		t.Fatal(err)
	}
	s.provisioner = titleProvisioner{p}
	s.usageRetryInterval = 0
	var roots, histories atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/session/ses_one":
			if roots.Add(1) == 1 {
				fmt.Fprint(w, `{"data":{"id":"ses_one","time":{"created":100},"cost":0.00047625,"tokens":{"input":100,"output":10,"reasoning":0,"cache":{"read":25,"write":5}}}}`)
			} else {
				fmt.Fprint(w, `{"data":{"id":"ses_one","time":{"created":100},"title":"Done","cost":0.000492125,"tokens":{"input":200,"output":20,"reasoning":0,"cache":{"read":50,"write":10}}}}`)
			}
		case "/api/session/ses_one/message":
			histories.Add(1)
			fmt.Fprint(w, `{"data":[{"type":"assistant","id":"reply","time":{"created":120,"completed":130},"model":{"providerID":"a","id":"b"},"cost":0.00047625,"tokens":{"input":100,"output":10,"reasoning":0,"cache":{"read":25,"write":5}}}]}`)
		case "/api/session":
			fmt.Fprint(w, `{"data":[]}`)
		default:
			t.Errorf("unexpected request %s", r.URL)
		}
	}))
	defer server.Close()
	p.url = server.URL
	if err := s.Store.SaveContextLimit(ctx, c.ID, "a", "b", 10000); err != nil {
		t.Fatal(err)
	}
	for _, input := range []int64{100, 200, 200} {
		if err := s.ReconcileUsage(ctx); err != nil {
			t.Fatal(err)
		}
		u, err := s.Store.ChatUsage(ctx, c.ID)
		if err != nil || u.Collection != "complete" || u.Steps != 1 || u.Input != input || u.PendingTitle != (input == 100) {
			t.Fatalf("late title: %+v %v", u, err)
		}
	}
	if roots.Load() != 2 || histories.Load() != 1 || p.starts.Load() != 0 {
		t.Fatalf("root reads %d, histories %d, starts %d", roots.Load(), histories.Load(), p.starts.Load())
	}
}

func TestNativeUsageTreeReconnectAndPartialReads(t *testing.T) {
	ctx := t.Context()
	s, _, project := testService(t, newFixture(t))
	c, _ := savedRecoveryTurn(t, s, project)
	const (
		initial int32 = iota
		resumed
		missingHistory
		missingCounters
		missingBranch
	)
	var phase atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := phase.Load()
		switch r.URL.Path {
		case "/api/session/ses_one":
			if n == missingCounters {
				fmt.Fprint(w, `{"data":{"id":"ses_one","cost":0}}`)
				return
			}
			fmt.Fprint(w, `{"data":{"id":"ses_one","time":{"created":100},"title":"Done","cost":0.001444625,"tokens":{"input":400,"output":40,"reasoning":0,"cache":{"read":100,"write":20}}}}`)
		case "/api/session":
			switch r.URL.Query().Get("parentID") {
			case "ses_one":
				if n == missingBranch {
					fmt.Fprint(w, `{"data":[]}`)
					return
				}
				count := 1
				if n != initial {
					count = 2
				}
				fmt.Fprintf(w, `{"data":[{"id":"child","parentID":"ses_one","time":{"created":140},"cost":%f,"tokens":{"input":%d,"output":%d,"reasoning":%d,"cache":{"read":%d,"write":%d}}}]}`, float64(count)*0.01, count*100, count*10, count*2, count*25, count*5)
			case "child":
				fmt.Fprint(w, `{"data":[{"id":"grand","parentID":"child","time":{"created":150},"cost":0.01,"tokens":{"input":100,"output":10,"reasoning":2,"cache":{"read":25,"write":5}}}]}`)
			case "grand":
				fmt.Fprint(w, `{"data":[]}`)
			default:
				t.Errorf("unexpected parent %s", r.URL)
			}
		case "/api/session/ses_one/message":
			fmt.Fprint(w, `{"data":[{"type":"compaction","id":"summary","time":{"created":125,"completed":135},"cost":0.0009525,"tokens":{"input":200,"output":20,"reasoning":0,"cache":{"read":50,"write":10}}}]}`)
		case "/api/session/child/message", "/api/session/grand/message":
			if n == missingHistory {
				w.WriteHeader(503)
				return
			}
			fmt.Fprint(w, `{"data":[]}`)
		default:
			t.Errorf("unexpected request %s", r.URL)
		}
	}))
	defer server.Close()
	for _, n := range []int32{initial, resumed, resumed, missingHistory, missingCounters, missingBranch, resumed} {
		phase.Store(n)
		rt := newRuntime(provisioning.Endpoint{URL: server.URL, V2: true})
		var history []json.RawMessage
		if err := usageCall(ctx, rt, "GET", sessionPath(c.SessionID)+"/message", nil, &history); err != nil {
			t.Fatal(err)
		}
		s.captureUsage(ctx, rt, c, history, nil)
		rt.client.CloseIdleConnections()
		u, err := s.Store.ChatUsage(ctx, c.ID)
		count := int64(3)
		if n == initial {
			count = 2
		}
		if err != nil || u.Steps != 1 || u.Input != 400+count*100 || u.Reasoning != count*2 || u.CacheRead != 100+count*25 || u.CacheWrite != 20+count*5 || (u.Collection == "complete") != (n == initial || n == resumed) {
			t.Fatalf("phase %d: %+v %v", n, u, err)
		}
	}
	server.Close()
	report, err := s.Store.UsageReport(ctx, time.UnixMilli(0), time.UnixMilli(200))
	if err != nil || report.Total.Input != 700 || report.Total.CostUSD == nil || *report.Total.CostUSD != 0.031444625 {
		t.Fatalf("offline report: %+v %v", report, err)
	}
}
