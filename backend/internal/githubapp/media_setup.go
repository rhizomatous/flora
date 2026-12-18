package githubapp

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

const mediaRepo = "flora-uploads"

var (
	ErrMediaDisabled   = errors.New("Media uploads are off. Turn them on in Connections → GitHub.")
	ErrMediaPermission = errors.New("Grant the GitHub App Repository creation write access and approve it on GitHub, or give it access to an existing private flora-uploads repository.")
	ErrMediaCreate     = errors.New("Could not create flora-uploads. If it already exists, grant the App access in Manage access. Otherwise check repository creation policies on GitHub.")
	ErrMediaChanged    = errors.New("The GitHub account or media repository changed. Refresh the connection and try again.")
)

type MediaSettings struct {
	Enabled    bool  `json:"enabled"`
	ExistingID int64 `json:"existingID,omitempty"`
}

type mediaMetadata struct {
	ID          int64
	Name        string `json:"full_name"`
	Private     bool
	Visibility  string
	Archived    bool
	Disabled    bool
	Permissions *struct{ Push bool }
}

func (r mediaMetadata) valid(name string) bool {
	return r.ID > 0 && strings.EqualFold(r.Name, name) && r.Private && r.Visibility == "private" && !r.Archived && !r.Disabled
}

// SetMedia serializes setup with installation changes. A name match alone
// never authorizes adoption. The browser confirms the exact repository ID.
func (s *Service) SetMedia(ctx context.Context, installationID int64, want MediaSettings) (MediaSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var off MediaSettings
	app, err := s.Store.GitHubApp(ctx)
	if err != nil || !app.Enabled || installationID <= 0 || app.InstallationID != installationID || !slugPattern.MatchString(app.Account) {
		return off, ErrMediaChanged
	}
	if !want.Enabled {
		app.MediaEnabled = false
		return off, s.Store.SaveGitHubApp(ctx, app)
	}
	name := app.Account + "/" + mediaRepo
	lookup, err := issueToken(ctx, s.Client, app, map[string]string{"metadata": "read"}, 0)
	if err != nil {
		return off, ErrRemote
	}
	var repo mediaMetadata
	err = s.call(ctx, http.MethodGet, "/repos/"+name, lookup.Token, nil, &repo)
	switch {
	case errors.Is(err, storage.ErrNotFound):
		if want.ExistingID != 0 {
			return off, ErrMediaChanged
		}
		repo, err = s.createMedia(ctx, app)
		if err != nil {
			return off, err
		}
	case err != nil:
		return off, err
	default:
		if !repo.valid(name) {
			return off, ErrMediaRepository
		}
		if want.ExistingID != 0 && want.ExistingID != repo.ID {
			return off, ErrMediaChanged
		}
		if want.ExistingID == 0 && repo.ID != app.MediaRepositoryID {
			return MediaSettings{ExistingID: repo.ID}, nil
		}
	}
	if !repo.valid(name) {
		return off, ErrMediaRepository
	}
	app.MediaRepositoryID = repo.ID
	if _, err := s.mediaAccess(ctx, app); err != nil {
		return off, err
	}
	app.MediaEnabled = true
	s.token = ""
	return MediaSettings{Enabled: true}, s.Store.SaveGitHubApp(ctx, app)
}

// Only this setup operation requests repository creation. The token is never
// placed in the cache used by the GitHub proxy.
func (s *Service) createMedia(ctx context.Context, app storage.GitHubApp) (mediaMetadata, error) {
	var repo mediaMetadata
	installation, err := s.installation(ctx, app, app.InstallationID)
	if err != nil || !strings.EqualFold(installation.Account.Login, app.Account) {
		return repo, ErrMediaChanged
	}
	var endpoint string
	switch installation.Account.Type {
	case "Organization":
		endpoint = "/orgs/" + app.Account + "/repos"
	case "User":
		endpoint = "/user/repos"
	default:
		return repo, ErrMediaChanged
	}
	setup, err := issueToken(ctx, s.Client, app, map[string]string{"repository_creation": "write"}, 0)
	if err != nil {
		return repo, ErrMediaPermission
	}
	body := map[string]any{"name": mediaRepo, "private": true, "auto_init": true}
	if err := s.call(ctx, http.MethodPost, endpoint, setup.Token, body, &repo); err != nil {
		return repo, ErrMediaCreate
	}
	return repo, nil
}

// Bind writes to the saved repository ID. A new repository under a reused
// name cannot receive uploads even if it also belongs to this installation.
func (s *Service) mediaAccess(ctx context.Context, app storage.GitHubApp) (string, error) {
	if app.MediaRepositoryID <= 0 || !slugPattern.MatchString(app.Account) {
		return "", ErrMediaRepository
	}
	token, err := issueToken(ctx, s.Client, app, map[string]string{"contents": "write"}, app.MediaRepositoryID)
	if err != nil {
		return "", ErrMediaRepository
	}
	name := app.Account + "/" + mediaRepo
	var repo mediaMetadata
	if err := s.call(ctx, http.MethodGet, "/repos/"+name, token.Token, nil, &repo); err != nil || repo.ID != app.MediaRepositoryID || !repo.valid(name) || (repo.Permissions != nil && !repo.Permissions.Push) {
		return "", ErrMediaRepository
	}
	return token.Token, nil
}
