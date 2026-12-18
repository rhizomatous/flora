package agentapi

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

const fixtureToken = "github_pat_public_fixture_not_a_secret"
const fixtureCapability = "public-fixture-container-credential-123456789"

func fixture(t *testing.T) (*storage.Store, storage.Chat, *API) {
	t.Helper()
	ctx := context.Background()
	s, err := storage.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	if err := s.SaveCredentials(ctx, storage.Credentials{GitHubToken: fixtureToken, Provider: "anthropic", Model: "fixture", ProviderKey: "unused-fixture"}); err != nil {
		t.Fatal(err)
	}
	p, err := s.CreateProject(ctx, "fixture", storage.Configuration{Repositories: []storage.Repository{{Name: "octo/demo", URL: "https://github.com/octo/demo.git", BaseBranch: "main", Role: "core"}}})
	if err != nil {
		t.Fatal(err)
	}
	chat, err := s.CreateChat(ctx, p.ID, "fixture", "fixture@sha256:"+strings.Repeat("a", 64), "1.2.27")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.ReplaceMachineCapabilities(ctx, chat.ID, "github-"+fixtureCapability, fixtureCapability, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	return s, chat, New(s, nil)
}

func request(b *API, method, path, body, credential string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Authorization", "Bearer "+credential)
	w := httptest.NewRecorder()
	b.ServeHTTP(w, r)
	return w
}

func TestChatReadRequiresFloraCredential(t *testing.T) {
	_, _, b := fixture(t)
	for _, token := range []string{"", "invalid", "github-" + fixtureCapability} {
		if w := request(b, "GET", "/chats/source", "", token); w.Code != 401 {
			t.Fatalf("accepted wrong credential: %d", w.Code)
		}
	}
}
