package agentapi

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/githubapp"
	"github.com/rhizomatous/flora/backend/internal/testfixture/githubtest"
)

type mediaTransport func(*http.Request) (*http.Response, error)

func (f mediaTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestMediaTargets(t *testing.T) {
	store, _, b := fixture(t)
	service := githubapp.New(store)
	app := githubtest.Installation(t)
	app.MediaEnabled, app.MediaRepositoryID = true, 7
	if err := store.SaveGitHubApp(t.Context(), app); err != nil {
		t.Fatal(err)
	}
	sha := strings.Repeat("a", 40)
	status := 201
	service.Client.Transport = mediaTransport(func(r *http.Request) (*http.Response, error) {
		w := httptest.NewRecorder()
		if r.Method == "POST" {
			fmt.Fprintf(w, `{"token":"ghs_test","expires_at":%q}`, time.Now().Add(time.Hour).Format(time.RFC3339))
		} else if r.Method == "GET" {
			io.WriteString(w, `{"id":7,"full_name":"org/flora-uploads","private":true,"visibility":"private"}`)
		} else {
			w.WriteHeader(status)
			fmt.Fprintf(w, `{"commit":{"sha":%q},"content":{"path":%q},"message":%q}`, sha, strings.TrimPrefix(r.URL.Path, "/repos/org/flora-uploads/contents/"), fixtureToken)
		}
		return w.Result(), nil
	})
	b.uploads = githubapp.NewMediaRepository(service)
	for _, tc := range []struct{ body, prefix, suffix string }{
		{"\x89PNG\r\n\x1a\n", "../../../", ".png?raw=true"},
		{"GIF89a", "../../../", ".gif?raw=true"},
		{"\xff\xd8\xffjpeg", "../../../", ".jpg?raw=true"},
		{"RIFF1234WEBPVP8 ", "../../../", ".webp?raw=true"},
		{"\x00\x00\x00\x14ftypisom\x00\x00\x00\x00mp42", "https://github.com/", ".mp4"},
		{"\x1a\x45\xdf\xa3webm", "https://github.com/", ".webm"},
	} {
		w := request(b, "POST", "/uploads?repo=another/repo", tc.body, fixtureCapability)
		got := strings.TrimSpace(w.Body.String())
		if w.Code != 200 || !strings.HasPrefix(got, tc.prefix+"org/flora-uploads/blob/"+sha+"/flora/") || !strings.HasSuffix(got, tc.suffix) || strings.Contains(got, fixtureToken) {
			t.Fatalf("unexpected result %d %q", w.Code, got)
		}
	}
	for _, status = range []int{200, 403, 409, 422} {
		w := request(b, "POST", "/uploads", "GIF89a", fixtureCapability)
		if w.Code != 502 || strings.Contains(w.Body.String(), fixtureToken) {
			t.Fatal("unsafe upload failure", w.Code)
		}
	}
}

func TestRejectedUploadsNeverReachGitHub(t *testing.T) {
	store, _, b := fixture(t)
	if w := request(b, "POST", "/uploads", "GIF89a", fixtureCapability); w.Code != 503 {
		t.Fatal("disabled uploads", w.Code)
	}
	service := githubapp.New(store)
	service.Client.Transport = mediaTransport(func(r *http.Request) (*http.Response, error) {
		t.Fatal("rejected file reached GitHub")
		return nil, nil
	})
	b.uploads = githubapp.NewMediaRepository(service)
	for _, tc := range []struct {
		method, body, token string
		status              int
	}{
		{"POST", "GIF89a", "github-" + fixtureCapability, 401},
		{"POST", "GIF89a", "", 401},
		{"GET", "", fixtureCapability, 405},
		{"POST", "", fixtureCapability, 415},
		{"POST", "<svg/>", fixtureCapability, 415},
	} {
		if w := request(b, tc.method, "/uploads", tc.body, tc.token); w.Code != tc.status {
			t.Fatalf("got %d, want %d", w.Code, tc.status)
		}
	}
	req := httptest.NewRequest("POST", "/uploads", strings.NewReader("GIF89a"))
	req.ContentLength = maxUploadBytes + 1
	req.Header.Set("Authorization", "Bearer "+fixtureCapability)
	w := httptest.NewRecorder()
	b.ServeHTTP(w, req)
	if w.Code != 413 {
		t.Fatal("oversized file accepted", w.Code)
	}
}
