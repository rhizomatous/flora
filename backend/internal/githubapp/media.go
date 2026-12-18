package githubapp

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"os"
	"regexp"
	"time"
)

var ErrMediaRepository = errors.New("Check that flora-uploads is private and the GitHub App has Contents write access to it.")

var commitID = regexp.MustCompile("^[a-f0-9]{40}$")

type MediaRepository struct {
	service *Service
	writer  chan struct{}
}

func NewMediaRepository(service *Service) *MediaRepository {
	return &MediaRepository{service: service, writer: make(chan struct{}, 1)}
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
	app, err := m.service.Store.GitHubApp(ctx)
	if err != nil || !app.Enabled || !app.MediaEnabled {
		return "", ErrMediaDisabled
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

	// The setting may have changed while the machine was sending the file.
	current, err := m.service.Store.GitHubApp(ctx)
	if err != nil || !current.MediaEnabled || !current.Enabled || current.InstallationID != app.InstallationID || current.MediaRepositoryID != app.MediaRepositoryID {
		return "", ErrMediaDisabled
	}
	token, err := m.service.mediaAccess(ctx, current)
	if err != nil {
		return "", err
	}
	name := current.Account + "/" + mediaRepo
	endpoint := "/repos/" + name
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
	return name + "/blob/" + result.Commit.SHA + "/" + path, nil
}
