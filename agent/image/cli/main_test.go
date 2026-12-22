package main

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestHelpAndInvalidCommandsNeedNoCredentials(t *testing.T) {
	var out bytes.Buffer
	if err := run([]string{"--help"}, &out, t.TempDir()); err != nil || !strings.Contains(out.String(), "flora chat read") {
		t.Fatal(err, out.String())
	}
	for _, line := range []string{"upload", "upload one two", "repository fetch owner/repo", "chat read ../secret", "chat read id?before=1", "chat read id --before", "chat read id --before 0", "chat read id --before -1", "chat read id --before abc", "chat read id --after 1"} {
		if _, err := request(strings.Fields(line)); err == nil {
			t.Errorf("accepted %q", line)
		}
	}
}

func TestChatRead(t *testing.T) {
	const page = `{"messages":[]}`
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, page)
	}))
	defer srv.Close()
	for _, tc := range []struct{ args, path string }{
		{"chat read FLOR-4", "/chats/FLOR-4"},
		{"chat read FLOR-4 --before 42", "/chats/FLOR-4?before=42"},
	} {
		t.Run(tc.args, func(t *testing.T) {
			req, err := request(strings.Fields(tc.args))
			if err != nil {
				t.Fatal(err)
			}
			if req.URL.String() != "https://flora.internal"+tc.path || req.Method != "GET" {
				t.Fatal(req.URL, req.Method)
			}
			req.URL.Host = srv.Listener.Addr().String()
			var out bytes.Buffer
			if err := execute(srv.Client(), req, &out); err != nil || out.String() != page {
				t.Fatal(err, out.String())
			}
		})
	}
}

func TestAPIErrorLeavesStdoutEmpty(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "Restart the chat", 401) }))
	defer srv.Close()
	req, _ := http.NewRequest("GET", srv.URL, nil)
	var out bytes.Buffer
	err := execute(srv.Client(), req, &out)
	if err == nil || !strings.Contains(err.Error(), "Restart the chat") || out.Len() != 0 {
		t.Fatal(err, out.String())
	}
}

func TestUploadRequest(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "private name.png")
	if err := os.WriteFile(path, []byte("sample"), 0600); err != nil {
		t.Fatal(err)
	}
	req, err := request([]string{"upload", path})
	if err != nil {
		t.Fatal(err)
	}
	defer req.Body.Close()
	got, err := io.ReadAll(req.Body)
	if err != nil || string(got) != "sample" || req.ContentLength != 6 || req.Method != "POST" || req.URL.String() != "https://flora.internal/uploads" {
		t.Fatal("unexpected upload", req.URL, err)
	}
	if _, err := request([]string{"upload", dir}); err == nil {
		t.Fatal("accepted a directory")
	}
	for _, n := range []int64{0, (100 << 20) + 1} {
		if err := os.Truncate(path, n); err != nil {
			t.Fatal(err)
		}
		if _, err := request([]string{"upload", path}); err == nil {
			t.Fatalf("accepted %d bytes", n)
		}
	}
}

func TestSchedule(t *testing.T) {
	for _, args := range [][]string{{"schedule", "--in", "2h", "check CI"}, {"schedule", "--at", "2027-01-12T12:00:00-05:00", "--zone", "America/New_York", "check CI"}} {
		req, err := request(args)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(req.Body)
		if err != nil || req.Method != "POST" || req.URL.String() != "https://flora.internal/follow-ups" || !strings.Contains(string(body), args[2]) || !strings.Contains(string(body), "check CI") {
			t.Fatal(req, string(body), err)
		}
	}
}
