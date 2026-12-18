// Package agentapi serves authenticated Flora commands on the private bridge.
package agentapi

import (
	"net/http"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/githubapp"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

const Host = "flora.internal"

type API struct {
	store   *storage.Store
	uploads *githubapp.MediaRepository
}

func New(store *storage.Store, uploads *githubapp.MediaRepository) *API {
	return &API{store: store, uploads: uploads}
}

func (b *API) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	credential, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || credential == "" {
		http.Error(w, "Flora credential required", http.StatusUnauthorized)
		return
	}
	chatID, err := b.store.AgentCapability(r.Context(), credential, time.Now())
	if err != nil {
		http.Error(w, "Flora credential expired or revoked. Restart the chat to renew access.", http.StatusUnauthorized)
		return
	}
	path, escaped := r.URL.Path, r.URL.EscapedPath()
	if r.URL.IsAbs() || r.Header.Get("Upgrade") != "" || path != escaped {
		http.NotFound(w, r)
		return
	}
	if path == "/uploads" {
		b.upload(w, r)
		return
	}
	if strings.HasPrefix(path, "/chats/") {
		b.readChat(w, r, chatID, credential)
		return
	}
	http.NotFound(w, r)
}
