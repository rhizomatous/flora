package server

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/changes"
)

func (a *api) changesRoutes(mux *http.ServeMux) {
	review := changes.New(a.settings.Store, nil)
	mux.HandleFunc("POST /api/chats/{id}/ci-watch", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ URL, Head, Revision, Action string }
		if !decodeChat(w, r, &in) {
			return
		}
		ctx, id := r.Context(), r.PathValue("id")
		for _, p := range review.ReadPulls(ctx, id).Items {
			if p.URL != in.URL {
				continue
			}
			var err error
			switch {
			case in.Action == "stop" && p.Watch != nil && p.Watch.Active() && p.Watch.Revision == in.Revision:
				watch := *p.Watch
				watch.State = "stopped"
				err = review.Store.SaveCIWatch(ctx, id, watch)
				if err == nil && p.Watch.State == "repairing" && a.chats != nil {
					err = a.chats.InterruptRepair(ctx, id, watch.MessageID)
				}
			case in.Action == "start" && p.State == "open" && p.HeadSHA != "" && p.HeadSHA == in.Head && p.HeadRef != "" && p.Repository != "" && p.HeadRepository == p.Repository:
				err = review.Store.StartCIWatch(ctx, id, p.URL, p.HeadSHA, p.HeadRef, in.Revision)
			default:
				failure(w, 409, "This pull request changed. Check its current status.")
				return
			}
			if err != nil {
				chatError(w, err)
				return
			}
			jsonResponse(w, 200, true)
			return
		}
		failure(w, 404, "Linked pull request not found.")
	})
	mux.HandleFunc("GET /api/chats/{id}/changes", func(w http.ResponseWriter, r *http.Request) {
		data, err := review.Read(r.Context(), r.PathValue("id"), true)
		if err != nil {
			chatError(w, err)
			return
		}
		jsonResponse(w, 200, data)
	})
	mux.HandleFunc("GET /api/chats/{id}/changes/{file}/diff", func(w http.ResponseWriter, r *http.Request) {
		data, err := review.Read(r.Context(), r.PathValue("id"), false)
		if err != nil {
			chatError(w, err)
			return
		}
		i, err := strconv.Atoi(r.PathValue("file"))
		if err != nil || data.Snapshot == nil || i < 0 || i >= len(data.Snapshot.Files) {
			failure(w, 404, "Saved diff not found.")
			return
		}
		if r.URL.Query().Get("snapshot") != data.Snapshot.ID {
			failure(w, 409, "Changes were refreshed. Reload the review before downloading.")
			return
		}
		f := data.Snapshot.Files[i]
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="changes.diff"`)
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		http.ServeContent(w, r, "changes.diff", time.Time{}, strings.NewReader(f.Diff))
	})
}
