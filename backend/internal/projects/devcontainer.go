package projects

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// Devcontainer reads the preferred file at the requested ref. Only
// a missing path permits trying the root file. Never follow a download URL.
func (s *Service) Devcontainer(ctx context.Context, repo, branch string) ([]byte, error) {
	name, err := repository(repo)
	if err != nil || !validBranch(branch) {
		return nil, invalid("Invalid repository or branch for devcontainer discovery.")
	}
	for _, path := range []string{".devcontainer/devcontainer.json", ".devcontainer.json"} {
		var file struct {
			Type, Encoding, Content string
		}
		endpoint := "/contents/" + path + "?ref=" + url.QueryEscape(branch)
		err := s.githubGet(ctx, name, endpoint, false, &file)
		if errors.Is(err, errRepositoryNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if file.Type != "file" || file.Encoding != "base64" {
			return nil, nil
		}
		content, err := base64.StdEncoding.DecodeString(file.Content)
		if err != nil {
			return nil, invalid("GitHub returned invalid devcontainer content.")
		}
		return content, nil
	}
	return nil, nil
}

// TrustedDevcontainers accepts an exact owner/repo@branch per entry. No
// wildcards or repository-wide permissions are implied by a branch name.
func TrustedDevcontainers(value string) (map[string]bool, error) {
	trusted := make(map[string]bool)
	for _, item := range strings.Fields(value) {
		repo, branch, ok := strings.Cut(item, "@")
		name, err := repository(repo)
		if !ok || err != nil || repo != name || !validBranch(branch) {
			return nil, invalid("Expected owner/repository@branch in FLORA_TRUSTED_DEVCONTAINERS.")
		}
		trusted[item] = true
	}
	return trusted, nil
}

var commitPattern = regexp.MustCompile(`^[0-9a-f]{40}$`)

func (s *Service) BranchCommit(ctx context.Context, repo, branch string) (string, error) {
	name, err := repository(repo)
	if err != nil || name != repo || !validBranch(branch) {
		return "", invalid("Invalid repository or branch.")
	}
	var result struct {
		Name   string
		Commit struct{ SHA string }
	}
	if err := s.githubGet(ctx, name, "/branches/"+url.PathEscape(branch), true, &result); err != nil {
		return "", err
	}
	if result.Name != branch || !commitPattern.MatchString(result.Commit.SHA) {
		return "", invalid("Invalid GitHub branch response.")
	}
	return result.Commit.SHA, nil
}

// Archive opens GitHub's short-lived download URL in a separate request.
// The API bearer token and any cookies must never go to the download host.
func (s *Service) Archive(ctx context.Context, repo, sha string) (io.ReadCloser, error) {
	name, err := repository(repo)
	if err != nil || name != repo || !commitPattern.MatchString(sha) {
		return nil, invalid("Invalid archive revision.")
	}
	res, err := s.githubResponse(ctx, name, "/tarball/"+sha)
	if err != nil {
		return nil, err
	}
	res.Body.Close()
	loc, err := res.Location()
	if res.StatusCode != http.StatusFound || err != nil ||
		loc.Scheme != "https" || loc.Host != "codeload.github.com" || loc.User != nil ||
		!strings.EqualFold(loc.Path, "/"+name+"/legacy.tar.gz/"+sha) {
		return nil, invalid("GitHub did not return a repository download.")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, loc.String(), nil)
	if err != nil {
		return nil, invalid("Invalid repository download.")
	}
	client := http.Client{Transport: s.Client.Transport, Timeout: 2 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	download, err := client.Do(req)
	if err != nil {
		return nil, invalid("Could not download the repository.")
	}
	if download.StatusCode != http.StatusOK {
		download.Body.Close()
		return nil, invalid("GitHub rejected the repository download.")
	}
	return download.Body, nil
}
