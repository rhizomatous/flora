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
)

func TestUploadUsesInstallationAndChecksEveryWrite(t *testing.T) {
	ctx := context.Background()
	s, app := fixture(t)
	app.Enabled = true
	app.InstallationID = 40
	app.Account = "org"
	app.MediaEnabled, app.MediaRepositoryID = true, 7
	require(t, s.Store.SaveGitHubApp(ctx, app))
	media := NewMediaRepository(s)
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
		if r.Method == "GET" && r.URL.Path == "/repos/org/flora-uploads" {
			checks++
			return reply(200, map[string]any{"id": 7, "full_name": "Org/flora-uploads", "private": visibility != "public", "visibility": visibility}), nil
		}
		writes++
		if r.Method != "PUT" || !strings.HasPrefix(r.URL.Path, "/repos/org/flora-uploads/contents/flora/") || !strings.HasSuffix(r.URL.Path, ".mp4") {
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
		path := strings.TrimPrefix(r.URL.Path, "/repos/org/flora-uploads/contents/")
		return reply(201, map[string]any{"commit": map[string]string{"sha": sha}, "content": map[string]string{"path": path}}), nil
	})
	path, err := media.Create(ctx, strings.NewReader(data), ".mp4")
	require(t, err)
	if !strings.HasPrefix(path, "org/flora-uploads/blob/"+sha+"/flora/") || !strings.HasSuffix(path, ".mp4") {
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
	s, app := fixture(t)
	app.Enabled, app.InstallationID, app.Account = true, 40, "org"
	app.MediaEnabled, app.MediaRepositoryID = true, 7
	require(t, s.Store.SaveGitHubApp(ctx, app))
	m := NewMediaRepository(s)
	for _, status := range []int{200, 301, 404} {
		calls := 0
		s.Client.Transport = transport(func(r *http.Request) (*http.Response, error) {
			if r.Method == "POST" {
				return reply(201, map[string]any{"token": "ghs_test", "expires_at": time.Now().Add(time.Hour)}), nil
			}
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
