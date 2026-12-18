package githubapp

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"
)

type mediaHost struct {
	accountType                        string
	id                                 int64
	visibility                         string
	creates                            int
	denyCreation, collision, denyWrite bool
}

func setupMedia(t *testing.T) (*Service, *mediaHost) {
	t.Helper()
	s, app := fixture(t)
	app.Enabled, app.InstallationID, app.Account = true, 40, "owner"
	require(t, s.Store.SaveGitHubApp(t.Context(), app))
	host := &mediaHost{accountType: "Organization", visibility: "private"}
	s.Client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "api.github.com" {
			t.Fatal(r.URL)
		}
		auth := r.Header.Get("Authorization")
		switch r.Method + " " + r.URL.Path {
		case "GET /app/installations/40":
			return reply(200, map[string]any{"id": 40, "app_id": app.ID, "account": map[string]string{"login": "owner", "type": host.accountType}}), nil
		case "POST /app/installations/40/access_tokens":
			var in struct {
				Permissions map[string]string
				IDs         []int64 `json:"repository_ids"`
			}
			require(t, json.NewDecoder(r.Body).Decode(&in))
			if len(in.Permissions) != 1 {
				t.Fatal("unexpected permissions", in)
			}
			var token string
			switch {
			case in.Permissions["metadata"] == "read":
				token = "lookup"
			case in.Permissions["repository_creation"] == "write":
				if host.denyCreation {
					return reply(422, nil), nil
				}
				token = "setup"
			case in.Permissions["contents"] == "write":
				if len(in.IDs) != 1 || in.IDs[0] != host.id {
					t.Fatal("wrong repository scope", in)
				}
				if host.denyWrite {
					return reply(403, nil), nil
				}
				token = "writer"
			default:
				t.Fatal("unexpected token", in)
			}
			return reply(201, map[string]any{"token": token, "expires_at": time.Now().Add(time.Hour)}), nil
		case "POST /orgs/owner/repos", "POST /user/repos":
			if auth != "Bearer setup" || (r.URL.Path == "/user/repos") != (host.accountType == "User") {
				t.Fatal("wrong creation endpoint or token")
			}
			var body map[string]any
			require(t, json.NewDecoder(r.Body).Decode(&body))
			if body["name"] != "flora-uploads" || body["private"] != true || body["auto_init"] != true {
				t.Fatal(body)
			}
			host.creates++
			if host.collision {
				return reply(422, nil), nil
			}
			host.id = 77
			return reply(201, host.repo()), nil
		case "GET /repos/owner/flora-uploads":
			if auth != "Bearer lookup" && auth != "Bearer writer" {
				t.Fatal("wrong metadata token")
			}
			if host.id == 0 {
				return reply(404, nil), nil
			}
			return reply(200, host.repo()), nil
		default:
			t.Fatal(r.Method, r.URL.Path)
		}
		return nil, nil
	})
	return s, host
}

func (h *mediaHost) repo() any {
	return map[string]any{"id": h.id, "full_name": "owner/flora-uploads", "private": h.visibility != "public", "visibility": h.visibility}
}

func TestCreateDisableAndReuseMedia(t *testing.T) {
	for _, kind := range []string{"Organization", "User"} {
		t.Run(kind, func(t *testing.T) {
			ctx := t.Context()
			s, host := setupMedia(t)
			host.accountType = kind
			for _, enabled := range []bool{true, false, true} {
				result, err := s.SetMedia(ctx, 40, MediaSettings{Enabled: enabled})
				require(t, err)
				saved, err := s.Store.GitHubApp(ctx)
				require(t, err)
				if result.Enabled != enabled || saved.MediaEnabled != enabled || saved.MediaRepositoryID != 77 || host.creates != 1 || s.token != "" {
					t.Fatal("incorrect media state", result, host.creates)
				}
				if !enabled {
					if _, err := NewMediaRepository(s).Create(ctx, strings.NewReader("test"), ".png"); !errors.Is(err, ErrMediaDisabled) {
						t.Fatal(err)
					}
				}
			}
			require(t, s.Disconnect(ctx))
			saved, err := s.Store.GitHubApp(ctx)
			require(t, err)
			if saved.MediaEnabled || saved.MediaRepositoryID != 0 {
				t.Fatal("media survived disconnect")
			}
		})
	}
}

func TestMediaAdoptionConfirmsExactRepository(t *testing.T) {
	s, host := setupMedia(t)
	ctx := t.Context()
	host.id = 77
	host.denyCreation = true
	want := MediaSettings{Enabled: true}
	result, err := s.SetMedia(ctx, 40, want)
	require(t, err)
	saved, err := s.Store.GitHubApp(ctx)
	require(t, err)
	if result.ExistingID != 77 || result.Enabled || saved.MediaEnabled || saved.MediaRepositoryID != 0 {
		t.Fatal("existing repository adopted silently")
	}
	want.ExistingID = 77
	host.id = 88
	if _, err := s.SetMedia(ctx, 40, want); !errors.Is(err, ErrMediaChanged) {
		t.Fatal("replaced repository accepted")
	}
	host.id = 0
	if _, err := s.SetMedia(ctx, 40, want); !errors.Is(err, ErrMediaChanged) {
		t.Fatal("missing repository recreated")
	}
	host.id = 77
	if _, err := s.SetMedia(ctx, 41, want); !errors.Is(err, ErrMediaChanged) {
		t.Fatal("stale installation accepted")
	}
	result, err = s.SetMedia(ctx, 40, want)
	require(t, err)
	if !result.Enabled || host.creates != 0 {
		t.Fatal(result)
	}
	saved, err = s.Store.GitHubApp(ctx)
	require(t, err)
	useInstallation(&saved, Installation{ID: 99})
	if saved.MediaEnabled || saved.MediaRepositoryID != 0 {
		t.Fatal("media survived switching accounts")
	}
}

func TestMediaSetupFailuresLeaveUploadsOff(t *testing.T) {
	s, host := setupMedia(t)
	for _, tc := range []struct {
		host mediaHost
		want error
	}{
		{mediaHost{id: 3, visibility: "public"}, ErrMediaRepository},
		{mediaHost{id: 3, visibility: "internal"}, ErrMediaRepository},
		{mediaHost{accountType: "Organization", denyCreation: true}, ErrMediaPermission},
		{mediaHost{accountType: "Organization", collision: true}, ErrMediaCreate},
		{mediaHost{accountType: "Organization", visibility: "private", denyWrite: true}, ErrMediaRepository},
	} {
		*host = tc.host
		result, err := s.SetMedia(t.Context(), 40, MediaSettings{Enabled: true})
		if !errors.Is(err, tc.want) || result.Enabled {
			t.Fatal(result, err)
		}
		app, err := s.Store.GitHubApp(t.Context())
		require(t, err)
		if app.MediaEnabled || app.MediaRepositoryID != 0 {
			t.Fatal("failed setup changed upload destination")
		}
	}
}
