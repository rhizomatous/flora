// Package projects validates GitHub configuration before saving projects.
package projects

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/githubapp"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type Input struct {
	Name          string                `json:"name"`
	Configuration storage.Configuration `json:"configuration"`
}

const MaxRepositories = 100

// MaxInputBytes allows 100 repository rows, including fully JSON-escaped names,
// URLs (300 bytes), branches (255 bytes), and an 8192-byte setup command.
const MaxInputBytes = 512 << 10

type ValidationError struct{ Message string }

func (e *ValidationError) Error() string { return e.Message }
func invalid(message string) error       { return &ValidationError{message} }

type Service struct {
	connection *githubapp.Service
	Store      *storage.Store
	Client     *http.Client
}

func New(store *storage.Store) *Service {
	return &Service{Store: store, connection: githubapp.New(store), Client: &http.Client{Timeout: 10 * time.Second}}
}

var ownerPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]{0,38}$`)
var repoPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,100}$`)

func repository(raw string) (string, error) {
	if strings.HasPrefix(raw, "https://") {
		u, err := url.Parse(raw)
		if err != nil || u.Scheme != "https" || u.Host != "github.com" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawPath != "" {
			return "", invalid("Enter owner/repository or an HTTPS github.com repository URL without credentials or query parameters.")
		}
		raw = strings.TrimPrefix(u.Path, "/")
	}
	raw = strings.TrimSuffix(strings.TrimSuffix(raw, "/"), ".git")
	parts := strings.Split(raw, "/")
	if len(parts) != 2 || !ownerPattern.MatchString(parts[0]) || !repoPattern.MatchString(parts[1]) || parts[1] == "." || parts[1] == ".." {
		return "", invalid("Enter a GitHub repository as owner/repository or its HTTPS URL.")
	}
	return raw, nil
}

func validBranch(branch string) bool {
	if branch == "" || len(branch) > 255 || branch == "@" || strings.HasPrefix(branch, "-") || strings.Contains(branch, "..") || strings.Contains(branch, "@{") || strings.ContainsAny(branch, " ~^:?*[\\") {
		return false
	}
	for _, r := range branch {
		if r < 32 || r == 127 {
			return false
		}
	}
	for _, part := range strings.Split(branch, "/") {
		if part == "" || strings.HasPrefix(part, ".") || strings.HasSuffix(part, ".") || strings.HasSuffix(part, ".lock") {
			return false
		}
	}
	return true
}

// Validate uses only GitHub's fixed API host. The token remains in host request
// headers, and redirects, remote bodies, and transport errors never reach users.
// A branch tip observed here is not the chat's starting commit; checkout records it.
func (s *Service) Validate(ctx context.Context, in Input) (Input, error) {
	if in.Configuration.Runtime != nil {
		return in, invalid("Edit agent defaults on Settings / Chat defaults.")
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" || len(in.Name) > 200 {
		return in, invalid("Enter a project name of at most 200 bytes.")
	}
	if len(in.Configuration.SetupCommand) > 8192 || strings.ContainsRune(in.Configuration.SetupCommand, 0) {
		return in, invalid("Setup command must be at most 8192 bytes and contain no NUL characters.")
	}
	if len(in.Configuration.Repositories) == 0 || len(in.Configuration.Repositories) > MaxRepositories {
		return in, invalid("Configure between 1 and 100 repositories for this project.")
	}
	seen := map[string]bool{}
	for i := range in.Configuration.Repositories {
		r := &in.Configuration.Repositories[i]
		if r.BuildCommit != "" {
			return in, invalid("A checkout commit cannot be supplied in project settings.")
		}
		if len(r.URL) > 300 || len(r.Name) > 140 {
			return in, invalid("Repository URL or name is too long.")
		}
		name, err := repository(r.URL)
		if err != nil {
			return in, err
		}
		r.Name, r.URL = name, "https://github.com/"+name+".git"
		if seen[strings.ToLower(name)] {
			return in, invalid("Configure each GitHub repository only once.")
		}
		seen[strings.ToLower(name)] = true
		if r.Role == "" {
			r.Role = "core"
		}
		if r.Role != "core" && r.Role != "extra" {
			return in, invalid(name + ": Repository role must be core or extra.")
		}
		if r.BaseBranch != "" && !validBranch(r.BaseBranch) {
			return in, invalid(name + ": Enter a valid Git branch name.")
		}
	}
	for i := range in.Configuration.Repositories {
		r := &in.Configuration.Repositories[i]
		name := r.Name

		var repo struct {
			DefaultBranch string `json:"default_branch"`
		}
		if err := s.githubGet(ctx, name, "", false, &repo); err != nil {
			return in, invalid(name + ": " + err.Error())
		}
		if r.BaseBranch == "" {
			r.BaseBranch = repo.DefaultBranch
		}
		if !validBranch(r.BaseBranch) {
			return in, invalid(name + ": Repository has no usable default branch. Create a branch on GitHub first.")
		}
		if err := s.githubGet(ctx, name, "/branches/"+url.PathEscape(r.BaseBranch), true, nil); err != nil {
			return in, invalid(name + ": " + err.Error())
		}
	}
	return in, nil
}

var errRepositoryNotFound = invalid("Repository was not found or the GitHub connection cannot access it. Check the repository and connection's selected repositories.")

// githubResponse confines credentials to the API host. The caller closes the response body.
func (s *Service) githubResponse(ctx context.Context, name, endpoint string) (*http.Response, error) {
	token, err := s.connection.TokenWithClient(ctx, s.Client)
	if errors.Is(err, storage.ErrNotFound) || (err == nil && token == "") {
		return nil, invalid("Connect GitHub on the Connections page before connecting a project.")
	}
	if err != nil {
		return nil, err
	}
	client := *s.Client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.github.com/repos/"+name+endpoint, nil)
	if err != nil {
		return nil, invalid("Unable to prepare GitHub repository validation.")
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	res, err := client.Do(req)
	if err != nil {
		return nil, invalid("Cannot reach GitHub. Check the host network and try again.")
	}
	return res, nil
}

func (s *Service) githubGet(ctx context.Context, name, endpoint string, branch bool, out any) error {
	res, err := s.githubResponse(ctx, name, endpoint)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 200:
		if out != nil && json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(out) != nil {
			return invalid("GitHub returned an invalid repository response. Try again.")
		}
		return nil
	case 401:
		s.connection.Invalidate()
		return invalid("GitHub rejected the connection credential. Check the App installation on the Connections page.")
	case 403:
		return invalid("GitHub denied access or rate limited the request. Check connection permissions and try again later.")
	case 404:
		if branch {
			return invalid("Base branch was not found. Check the branch name and repository access.")
		}
		return errRepositoryNotFound
	default:
		return invalid("GitHub validation is unavailable. Try again later.")
	}
}

// ValidateBranches checks every effective starting branch before a new chat is
// reserved. Checkout records the commit it actually resolves, which may move later.
func (s *Service) ValidateBranches(ctx context.Context, projectID string, branches map[string]string) error {
	p, err := s.Store.Project(ctx, projectID)
	if err != nil {
		return err
	}
	known := map[string]bool{}
	for _, r := range p.Configuration.Repositories {
		known[r.Name] = true
	}
	for name, branch := range branches {
		if !known[name] {
			return invalid("Choose a repository configured in this project.")
		}
		if !validBranch(branch) {
			return invalid(name + ": Enter a valid Git branch name.")
		}
	}
	for _, repo := range p.Configuration.Repositories {
		branch := repo.BaseBranch
		if selected, ok := branches[repo.Name]; ok {
			branch = selected
		}
		name := repo.Name
		if !validBranch(branch) {
			return invalid(name + ": Enter a valid Git branch name.")
		}
		if err := s.githubGet(ctx, name, "/branches/"+url.PathEscape(branch), true, nil); err != nil {
			return invalid(name + ": " + err.Error())
		}
	}
	return nil
}

type BranchPage struct {
	Branches []string `json:"branches"`
	NextPage int      `json:"nextPage"`
}

// Branches reads one bounded GitHub page for a configured repository. Clients
// request subsequent pages explicitly; upstream pagination URLs are never followed.
func (s *Service) Branches(ctx context.Context, projectID, name string, page int) (BranchPage, error) {
	result := BranchPage{Branches: []string{}}
	p, err := s.Store.Project(ctx, projectID)
	if err != nil {
		return result, err
	}
	known := false
	for _, r := range p.Configuration.Repositories {
		if r.Name == name {
			known = true
		}
	}
	if !known {
		return result, invalid("Choose a repository configured in this project.")
	}
	if page < 1 || page > 10000 {
		return result, invalid("Invalid branch page.")
	}
	var rows []struct {
		Name string `json:"name"`
	}
	if err := s.githubGet(ctx, name, fmt.Sprintf("/branches?per_page=100&page=%d", page), false, &rows); err != nil {
		return result, invalid(name + ": " + err.Error())
	}
	if rows == nil || len(rows) > 100 {
		return result, invalid("GitHub returned an invalid branch response. Try again.")
	}
	for _, row := range rows {
		if !validBranch(row.Name) {
			return result, invalid("GitHub returned an invalid branch response. Try again.")
		}
		result.Branches = append(result.Branches, row.Name)
	}
	if len(rows) == 100 {
		result.NextPage = page + 1
	}
	return result, nil
}
