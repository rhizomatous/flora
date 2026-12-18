package agentapi

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/githubapp"
)

const maxUploadBytes = 100 << 20

var mediaExtensions = map[string]string{
	"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp",
	"video/mp4": ".mp4", "video/webm": ".webm",
}

// upload accepts raw bytes from the machine. The host chooses both the
// repository and the filename, regardless of request headers or query strings.
func (b *API) upload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "Use POST.", http.StatusMethodNotAllowed)
		return
	}
	if b.uploads == nil {
		http.Error(w, "Media uploads are disabled. Configure FLORA_UPLOAD_GITHUB_REPOSITORY on the Flora host.", http.StatusServiceUnavailable)
		return
	}
	if r.ContentLength > maxUploadBytes {
		http.Error(w, "Choose a file up to 100 MiB.", http.StatusRequestEntityTooLarge)
		return
	}
	deadline := time.Now().Add(2 * time.Minute)
	ctx, cancel := context.WithDeadline(r.Context(), deadline)
	defer cancel()
	controller := http.NewResponseController(w)
	if controller.SetReadDeadline(deadline) == nil {
		defer controller.SetReadDeadline(time.Time{})
	}
	body := bufio.NewReader(http.MaxBytesReader(w, r.Body, maxUploadBytes))
	header, err := body.Peek(512)
	if err != nil && !errors.Is(err, io.EOF) {
		http.Error(w, "Could not read the file.", http.StatusBadRequest)
		return
	}
	mime := http.DetectContentType(header)
	ext, ok := mediaExtensions[mime]
	if !ok {
		http.Error(w, "Choose a PNG, JPEG, GIF, WebP, MP4 or WebM file.", http.StatusUnsupportedMediaType)
		return
	}
	path, err := b.uploads.Create(ctx, body, ext)
	if err != nil {
		var limit *http.MaxBytesError
		switch {
		case errors.As(err, &limit):
			http.Error(w, "Choose a file up to 100 MiB.", http.StatusRequestEntityTooLarge)
		case errors.Is(err, githubapp.ErrMediaRepository):
			http.Error(w, "Check that the configured uploads repository is private and accessible to Flora.", http.StatusBadGateway)
		default:
			http.Error(w, "Could not save the file. Check GitHub access and write permissions on the uploads repository's default branch.", http.StatusBadGateway)
		}
		return
	}
	// GitHub resolves cross-repository images in PR Markdown relative to
	// the PR. Video links open the file page in the reviewer's browser.
	target := "https://github.com/" + path
	if strings.HasPrefix(mime, "image/") {
		target = "../../../" + path + "?raw=true"
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprintln(w, target)
}
