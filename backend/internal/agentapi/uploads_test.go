package agentapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

func uploadConfig(endpoint string) map[string]string {
	return map[string]string{
		"FLORA_UPLOAD_S3_ENDPOINT":          endpoint,
		"FLORA_UPLOAD_S3_REGION":            "auto",
		"FLORA_UPLOAD_S3_BUCKET":            "screenshots",
		"FLORA_UPLOAD_S3_ACCESS_KEY_ID":     "test-key",
		"FLORA_UPLOAD_S3_SECRET_ACCESS_KEY": "test-secret",
		"FLORA_UPLOAD_PUBLIC_URL":           "https://media.example.test/assets/",
	}
}

func TestUploadConfiguration(t *testing.T) {
	if u, err := NewUploads(func(string) string { return "" }); err != nil || u != nil {
		t.Fatal("uploads should default to off", err)
	}
	for name, value := range map[string]string{
		"FLORA_UPLOAD_S3_ENDPOINT":          "http://bucket.example.test",
		"FLORA_UPLOAD_S3_SECRET_ACCESS_KEY": "",
		"FLORA_UPLOAD_S3_BUCKET":            "../other",
		"FLORA_UPLOAD_PUBLIC_URL":           "https://user:password@example.test?secret",
	} {
		cfg := uploadConfig("https://storage.example.test")
		cfg[name] = value
		if _, err := NewUploads(func(k string) string { return cfg[k] }); err == nil || strings.Contains(err.Error(), "password") {
			t.Errorf("invalid %s: %v", name, err)
		}
	}
}

func TestUploadMedia(t *testing.T) {
	_, _, b := fixture(t)
	const png = "\x89PNG\r\n\x1a\nimage"
	const mp4 = "\x00\x00\x00\x14ftypisom\x00\x00\x00\x00mp42"
	seen := map[string]bool{}
	for _, tc := range []struct{ data, mime, ext string }{
		{png, "image/png", "png"},
		{png, "image/png", "png"},
		{mp4, "video/mp4", "mp4"},
		{"\x1a\x45\xdf\xa3webm", "video/webm", "webm"},
		{"GIF89a", "image/gif", "gif"},
		{"\xff\xd8\xffjpeg", "image/jpeg", "jpg"},
		{"RIFF1234WEBPVP8 ", "image/webp", "webp"},
	} {
		saved := make(chan string, 1)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			data, err := io.ReadAll(r.Body)
			if err != nil || string(data) != tc.data || r.Method != "PUT" || r.Header.Get("Content-Type") != tc.mime || r.ContentLength != int64(len(tc.data)) {
				t.Errorf("wrong object %s: %v", tc.mime, err)
			}
			if !strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential=test-key/") || r.Header.Get("X-Amz-Acl") != "" {
				t.Error("expected signed PUT without an ACL")
			}
			saved <- r.URL.Path
		}))
		cfg := uploadConfig(srv.URL)
		var err error
		b.uploads, err = NewUploads(func(k string) string { return cfg[k] })
		if err != nil {
			t.Fatal(err)
		}
		w := request(b, "POST", "/uploads", tc.data, fixtureCapability)
		srv.Close()
		link := strings.TrimSpace(w.Body.String())
		if w.Code != 200 || !regexp.MustCompile("^https://media[.]example[.]test/assets/flora/[A-Z2-7]{26}[.]"+tc.ext+"$").MatchString(link) || seen[link] {
			t.Fatalf("unexpected upload: %d %q", w.Code, link)
		}
		seen[link] = true
		if len(saved) != 1 || <-saved != "/screenshots/"+strings.TrimPrefix(link, cfg["FLORA_UPLOAD_PUBLIC_URL"]) {
			t.Error("URL does not match saved key")
		}
	}
}

func TestUploadRejected(t *testing.T) {
	_, _, b := fixture(t)
	if w := request(b, "POST", "/uploads", "", fixtureCapability); w.Code != 503 {
		t.Fatal("missing storage", w.Code)
	}
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		http.Error(w, "private S3 message: test-secret", 403)
	}))
	cfg := uploadConfig(srv.URL)
	var err error
	b.uploads, err = NewUploads(func(k string) string { return cfg[k] })
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		method, credential, body string
		status                   int
	}{
		{"POST", "github-" + fixtureCapability, "GIF89a", 401},
		{"POST", "", "GIF89a", 401},
		{"GET", fixtureCapability, "", 405},
		{"POST", fixtureCapability, "", 415},
		{"POST", fixtureCapability, "<svg onload='alert(1)'/>", 415},
		{"POST", fixtureCapability, "GIF89a", 502},
	} {
		w := request(b, tc.method, "/uploads", tc.body, tc.credential)
		if w.Code != tc.status || strings.Contains(w.Body.String(), "test-secret") {
			t.Fatalf("got %d %q, want %d", w.Code, w.Body.String(), tc.status)
		}
	}
	r := httptest.NewRequest("POST", "/uploads", strings.NewReader("GIF89a"))
	r.Header.Set("Authorization", "Bearer "+fixtureCapability)
	r.ContentLength = maxUploadBytes + 1
	w := httptest.NewRecorder()
	b.ServeHTTP(w, r)
	srv.Close()
	if w.Code != 413 || calls != 1 {
		t.Fatal("expected only the valid request to reach S3", w.Code, calls)
	}
}
