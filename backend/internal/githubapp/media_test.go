package githubapp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestMediaRepositoryName(t *testing.T) {
	if m, err := NewMediaRepository(nil, ""); err != nil || m != nil {
		t.Fatal("uploads should be off by default")
	}
	for _, name := range []string{"owner", "owner/..", "owner/repo/extra", "owner/repo?branch=main", "https://github.com/owner/repo", "owner/a%2Fb"} {
		if _, err := NewMediaRepository(nil, name); err == nil {
			t.Errorf("accepted %q", name)
		}
	}
}

func TestUploadUsesInstallationAndChecksEveryWrite(t *testing.T) {
	ctx := context.Background()
	s, app := fixture(t)
	app.Enabled = true
	app.InstallationID = 40
	require(t, s.Store.SaveGitHubApp(ctx, app))
	media, err := NewMediaRepository(s, "org/media")
	require(t, err)
	visibility := "private"
	checks, writes := 0, 0
	sha := strings.Repeat("a", 40)
	const data = "video bytes\x00"
	s.Client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "api.github.com" || r.URL.RawQuery != "" {
			t.Fatal("unexpected destination", r.URL)
		}
		if r.Method == "POST" && r.URL.Path == "/app/installations/40/access_tokens" {
			return reply(201, map[string]any{"token": "ghs_test", "expires_at": time.Now().Add(time.Hour)}), nil
		}
		if r.Header.Get("Authorization") != "Bearer ghs_test" {
			t.Fatal("wrong credential")
		}
		if r.Method == "GET" && r.URL.Path == "/repos/org/media" {
			checks++
			return reply(200, map[string]any{"full_name": "Org/Media", "private": visibility != "public", "visibility": visibility}), nil
		}
		writes++
		if r.Method != "PUT" || !strings.HasPrefix(r.URL.Path, "/repos/org/media/contents/flora/") || !strings.HasSuffix(r.URL.Path, ".mp4") {
			t.Fatal(r.Method, r.URL.Path)
		}
		raw, err := io.ReadAll(r.Body)
		require(t, err)
		var body struct {
			Content              []byte
			Message, SHA, Branch string
		}
		require(t, json.Unmarshal(raw, &body))
		if r.ContentLength != int64(len(raw)) || string(body.Content) != data || body.Message == "" || body.SHA != "" || body.Branch != "" {
			t.Fatal("invalid file creation request")
		}
		path := strings.TrimPrefix(r.URL.Path, "/repos/org/media/contents/")
		return reply(201, map[string]any{"commit": map[string]string{"sha": sha}, "content": map[string]string{"path": path}}), nil
	})
	path, err := media.Create(ctx, strings.NewReader(data), ".mp4")
	require(t, err)
	if !strings.HasPrefix(path, "org/media/blob/"+sha+"/flora/") || !strings.HasSuffix(path, ".mp4") {
		t.Fatal(path)
	}
	for _, visibility = range []string{"public", "internal", ""} {
		if _, err := media.Create(ctx, strings.NewReader(data), ".mp4"); !errors.Is(err, ErrMediaRepository) {
			t.Fatal("accepted visibility", visibility, err)
		}
	}
	if checks != 4 || writes != 1 {
		t.Fatal("unexpected metadata checks or writes", checks, writes)
	}
}

func TestMediaRefusesRedirectsAndMismatchedRepositories(t *testing.T) {
	ctx := context.Background()
	s, _ := fixture(t)
	require(t, s.Store.SaveCredentials(ctx, storage.Credentials{GitHubToken: "github_pat_fixture"}))
	m, err := NewMediaRepository(s, "org/media")
	require(t, err)
	for _, status := range []int{200, 301, 404} {
		calls := 0
		s.Client.Transport = transport(func(r *http.Request) (*http.Response, error) {
			calls++
			res := reply(status, map[string]any{"full_name": "other/media", "visibility": "private", "private": true})
			res.Header.Set("Location", "https://api.github.com/repos/other/media")
			return res, nil
		})
		if _, err := m.Create(ctx, strings.NewReader("test"), ".png"); !errors.Is(err, ErrMediaRepository) || calls != 1 {
			t.Fatal(status, err, calls)
		}
	}
}
