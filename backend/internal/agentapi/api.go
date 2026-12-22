// Package agentapi serves authenticated Flora commands on the private bridge.
package agentapi

import (
	"encoding/json"
	"errors"
	"io"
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
	if path == "/follow-ups" && r.Method == http.MethodPost {
		b.schedule(w, r, chatID)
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

func (b *API) schedule(w http.ResponseWriter, r *http.Request, chatID string) {
	var in storage.FollowUpRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 6*storage.MaxAllowedMessageBytes+1024))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&in) != nil || decoder.Decode(new(any)) != io.EOF {
		http.Error(w, "Invalid follow-up request.", 400)
		return
	}
	a, err := b.store.ScheduleFollowUp(r.Context(), chatID, in, time.Now())
	switch {
	case errors.Is(err, storage.ErrNotFound):
		http.Error(w, "Only active user turns can schedule follow-ups.", 403)
	case errors.Is(err, storage.ErrConflict):
		http.Error(w, "This follow-up is no longer pending.", 409)
	case errors.Is(err, storage.ErrInvalid):
		http.Error(w, "Provide instructions and a positive delay or a future time. For ambiguous times include the UTC offset.", 400)
	case err != nil:
		http.Error(w, "Could not schedule follow-up.", 500)
	default:
		w.Header().Set("Content-Type", "application/json")
		due, _ := time.Parse(time.RFC3339, a.NextRun)
		zone, _ := time.LoadLocation(a.TimeZone)
		_ = json.NewEncoder(w).Encode(map[string]string{"id": a.ID, "at": due.In(zone).Format(time.RFC3339Nano), "timeZone": a.TimeZone})
	}
}
