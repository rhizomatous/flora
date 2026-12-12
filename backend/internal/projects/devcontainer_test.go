package projects

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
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

func TestTrustedDevcontainers(t *testing.T) {
	got, err := TrustedDevcontainers("owner/main@main owner/private@dev/one")
	if err != nil || len(got) != 2 || !got["owner/private@dev/one"] {
		t.Fatal(got, err)
	}
	for _, entry := range []string{"org/repo", "owner/repo@*", "owner/repo@../main", "org/*@main", "https://github.com/a/b@main", "a/b.git@main"} {
		if _, err := TrustedDevcontainers(entry); err == nil {
			t.Fatal(entry)
		}
	}
}

func TestDevcontainerArchive(t *testing.T) {
	s := fixture(t)
	sha := strings.Repeat("d", 40)
	download := "https://codeload.github.com/owner/private/legacy.tar.gz/" + sha + "?token=download_SECRET"
	location := download
	calls := 0
	s.Client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host == "api.github.com" && r.Header.Get("Authorization") == "Bearer github_pat_SECRET" {
			switch r.URL.EscapedPath() {
			case "/repos/owner/private/branches/topic%2Fbranch":
				return response(200, fmt.Sprintf(`{"name":"topic/branch","commit":{"sha":"%s"}}`, sha)), nil
			case "/repos/owner/private/tarball/" + sha:
				res := response(302, "")
				res.Header.Set("Location", location)
				return res, nil
			}
		}
		if r.URL.String() != download || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Fatal("unexpected request or credentials sent to download host")
		}
		calls++
		return response(200, "archive"), nil
	})
	got, err := s.BranchCommit(t.Context(), "owner/private", "topic/branch")
	if err != nil || got != sha {
		t.Fatal(got, err)
	}
	body, err := s.Archive(t.Context(), "owner/private", got)
	if err != nil {
		t.Fatal(err)
	}
	buf, err := io.ReadAll(body)
	body.Close()
	if err != nil || string(buf) != "archive" {
		t.Fatal(err)
	}
	for _, location = range []string{
		strings.Replace(download, "https:", "http:", 1),
		strings.Replace(download, "codeload.github.com", "elsewhere.test", 1),
		strings.Replace(download, "owner/private", "other/repo", 1),
		strings.Replace(download, "codeload.github.com", "x@codeload.github.com", 1),
		strings.Replace(download, sha, strings.Repeat("e", 40), 1),
	} {
		if _, err := s.Archive(t.Context(), "owner/private", sha); err == nil {
			t.Fatal("unsafe archive redirect")
		}
	}
	if calls != 1 {
		t.Fatal(calls)
	}
}
