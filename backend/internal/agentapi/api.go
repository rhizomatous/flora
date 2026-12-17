// Package agentapi serves authenticated Flora commands on the private bridge.
package agentapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

const Host = "flora.internal"

type API struct {
	store       *storage.Store
	materialize func(context.Context, string, string) (string, error)
}

func New(store *storage.Store, materialize func(context.Context, string, string) (string, error)) *API {
	return &API{store: store, materialize: materialize}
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
	if strings.HasPrefix(path, "/chats/") {
		b.readChat(w, r, chatID, credential)
		return
	}
	if path == "/repositories" {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		var in struct {
			Repository string `json:"repository"`
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1024))
		if err != nil || json.Unmarshal(body, &in) != nil || in.Repository == "" {
			http.Error(w, "Provide a repository as OWNER/REPO.", http.StatusBadRequest)
			return
		}
		if b.materialize == nil {
			http.Error(w, "repository fetching unavailable", http.StatusServiceUnavailable)
			return
		}
		p, err := b.materialize(r.Context(), chatID, in.Repository)
		if err != nil {
			if errors.Is(err, storage.ErrInvalid) {
				http.Error(w, "This chat has no matching repository.", http.StatusBadRequest)
			} else {
				// Do not log raw executor/storage errors or request input: either
				// may contain credentials or host paths.
				slog.Warn("Repository materialization unavailable; check storage, Docker, repository and token permissions", "chat", chatID)
				http.Error(w, "Repository fetch unavailable. Check storage, Docker, repository and token permissions, then retry.", http.StatusServiceUnavailable)
			}
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"path": p})
		return
	}

	http.NotFound(w, r)
}
