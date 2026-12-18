package githubapp

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
)

var ErrMediaRepository = errors.New("private GitHub uploads repository unavailable")

var mediaName = regexp.MustCompile("^[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+$")
var commitID = regexp.MustCompile("^[a-f0-9]{40}$")

type MediaRepository struct {
	service *Service
	name    string
	writer  chan struct{}
}

// NewMediaRepository returns nil when the host has no upload destination.
func NewMediaRepository(service *Service, name string) (*MediaRepository, error) {
	if name == "" {
		return nil, nil
	}
	if !mediaName.MatchString(name) || !fs.ValidPath(name) {
		return nil, errors.New("FLORA_UPLOAD_GITHUB_REPOSITORY must be OWNER/REPO")
	}
	return &MediaRepository{service: service, name: name, writer: make(chan struct{}, 1)}, nil
}

// Create adds a new file to the default branch and returns its commit-pinned
// GitHub blob path. The caller limits the input and supplies a media extension.
func (m *MediaRepository) Create(ctx context.Context, media io.Reader, ext string) (string, error) {
	// Concurrent Contents API writes can race on the same branch tip.
	select {
	case m.writer <- struct{}{}:
		defer func() { <-m.writer }()
	case <-ctx.Done():
		return "", ctx.Err()
	}
	// Encode incrementally so a video and its base64 representation do not
	// both occupy host memory. Complete the read before attempting a commit.
	f, err := os.CreateTemp("", "flora-upload-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	if _, err = f.WriteString(`{"message":"Add PR media","content":"`); err != nil {
		return "", err
	}
	enc := base64.NewEncoder(base64.StdEncoding, f)
	if _, err = io.Copy(enc, media); err != nil {
		return "", err
	}
	if err = enc.Close(); err != nil {
		return "", err
	}
	if _, err = f.WriteString(`"}`); err != nil {
		return "", err
	}
	size, err := f.Seek(0, io.SeekCurrent)
	if err != nil {
		return "", err
	}

	token, err := m.service.Token(ctx)
	if err != nil {
		return "", ErrMediaRepository
	}
	// Check the current visibility and identity just before every write.
	// A rename, transfer, or visibility change must not silently redirect media.
	var repo struct {
		Name       string `json:"full_name"`
		Private    bool
		Visibility string
	}
	endpoint := "/repos/" + m.name
	if err := m.service.call(ctx, http.MethodGet, endpoint, token, nil, &repo); err != nil || !strings.EqualFold(repo.Name, m.name) || !repo.Private || repo.Visibility != "private" {
		return "", ErrMediaRepository
	}
	path := "flora/" + rand.Text() + ext
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, "https://api.github.com"+endpoint+"/contents/"+path, io.NewSectionReader(f, 0, size))
	if err != nil {
		return "", err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", "application/json")
	// Metadata calls use a short timeout. Allow the full upload deadline for
	// the file itself and never replay a write after an ambiguous failure.
	client := *m.service.Client
	client.Timeout = 2 * time.Minute
	var result struct {
		Commit  struct{ SHA string }
		Content struct{ Path string }
	}
	if err := doGitHub(client, req, token, &result, http.StatusCreated); err != nil || !commitID.MatchString(result.Commit.SHA) || result.Content.Path != path {
		return "", ErrRemote
	}
	return m.name + "/blob/" + result.Commit.SHA + "/" + path, nil
}
