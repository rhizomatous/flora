package projects

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestDevcontainerFiles(t *testing.T) {
	const file = `{"image":"ubuntu:24.04"}`
	body := fmt.Sprintf(`{"type":"file","encoding":"base64","content":%q}`, base64.StdEncoding.EncodeToString([]byte(file)))
	for _, tc := range []struct {
		name       string
		status     int
		body       string
		rootStatus int
		want       string
		wantErr    bool
	}{
		{"preferred path", 200, body, 0, file, false},
		{"root fallback", 404, "", 200, file, false},
		{"absent", 404, "", 404, "", false},
		{"invalid encoding", 200, `{"type":"file","encoding":"base64","content":"??"}`, 0, "", true},
		{"symlink", 200, `{"type":"symlink","target":"other"}`, 0, "", false},
		{"denied", 403, "github_pat_SECRET", 0, "", true},
		{"redirect", 302, "", 0, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := fixture(t)
			calls := 0
			s.Client.Transport = transport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != "GET" || r.URL.Host != "api.github.com" || r.Header.Get("Authorization") != "Bearer github_pat_SECRET" || r.URL.RawQuery != "ref=topic%2Fa%26b" {
					t.Fatal(r.URL)
				}
				switch r.URL.Path {
				case "/repos/owner/private/contents/.devcontainer/devcontainer.json":
					if calls != 1 {
						t.Fatal(calls)
					}
					return response(tc.status, tc.body), nil
				case "/repos/owner/private/contents/.devcontainer.json":
					if calls != 2 || tc.rootStatus == 0 {
						t.Fatal("unexpected fallback")
					}
					return response(tc.rootStatus, body), nil
				default:
					t.Fatal(r.URL)
					return nil, nil
				}
			})
			got, err := s.Devcontainer(context.Background(), "https://github.com/owner/private.git", "topic/a&b")
			if string(got) != tc.want || (err != nil) != tc.wantErr || (err != nil && strings.Contains(err.Error(), "SECRET")) || (calls == 2) != (tc.rootStatus != 0) {
				t.Fatal(string(got), err, calls)
			}
		})
	}
}
