package storage

import (
	"context"
	"database/sql"
	"io/fs"
	"regexp"
	"strings"
)

var githubName = regexp.MustCompile("^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$")

// ObserveFetch records a hint, never a review base. A concurrent fetch replaces
// the revision so a scan already in progress cannot consume a newer request.
func (s *Store) ObserveFetch(ctx context.Context, chatID, repo string) error {
	if !githubName.MatchString(repo) || !fs.ValidPath(repo) {
		return ErrInvalid
	}
	_, err := s.db.ExecContext(ctx, "INSERT INTO git_fetches(chat_id,repository,revision) VALUES(?,?,?) ON CONFLICT(chat_id,repository) DO UPDATE SET revision=excluded.revision", chatID, strings.ToLower(repo), id())
	return err
}

func (s *Store) PendingFetches(ctx context.Context, chatID string) (map[string]string, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT repository,revision FROM git_fetches WHERE chat_id=?", chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	pending := map[string]string{}
	for rows.Next() {
		var name, revision string
		if err := rows.Scan(&name, &revision); err != nil {
			return nil, err
		}
		pending[name] = revision
	}
	return pending, rows.Err()
}

type Clone struct {
	Path, Repository, Base string
}

// RecordClones saves the initial commit per checkout path. Repeated fetches
// never move the base. Paths come from the machine and must stay workspace-relative.
func (s *Store) RecordClones(ctx context.Context, chatID string, pending map[string]string, clones []Clone) error {
	return s.write(ctx, func(tx *sql.Tx) error {
		for _, c := range clones {
			if !fs.ValidPath(c.Path) || c.Path == "." || strings.ContainsAny(c.Path, "\\\x00") || !githubName.MatchString(c.Repository) || !fs.ValidPath(c.Repository) || (!hexHash(c.Base, 40) && !hexHash(c.Base, 64)) {
				return ErrInvalid
			}
			_, err := tx.ExecContext(ctx, "INSERT INTO workspace_clones(chat_id,path,repository,commit_sha) VALUES(?,?,?,?) ON CONFLICT(chat_id,path) DO UPDATE SET repository=excluded.repository,commit_sha=excluded.commit_sha WHERE workspace_clones.repository!=excluded.repository", chatID, c.Path, c.Repository, c.Base)
			if err != nil {
				return err
			}
		}
		for name, revision := range pending {
			if _, err := tx.ExecContext(ctx, "DELETE FROM git_fetches WHERE chat_id=? AND repository=? AND revision=?", chatID, name, revision); err != nil {
				return err
			}
		}
		return nil
	})
}

type WorkspaceRepository struct {
	Repository
	CheckoutPath string `json:"-"`
	Base         string `json:"-"`
}

// WorkspaceRepositories adds discovered checkouts to the review and file browser
// without changing the project's repository list or moving a single core checkout.
func (s *Store) WorkspaceRepositories(ctx context.Context, c Chat) ([]WorkspaceRepository, error) {
	repos := make([]WorkspaceRepository, 0, len(c.Configuration.Repositories))
	for _, r := range c.Configuration.Repositories {
		repos = append(repos, WorkspaceRepository{r, RepositoryPath(c.Configuration, r), c.StartingCommits[r.Name]})
	}
	rows, err := s.db.QueryContext(ctx, "SELECT path,repository,commit_sha FROM workspace_clones WHERE chat_id=? ORDER BY rowid", c.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var clone Clone
		if err := rows.Scan(&clone.Path, &clone.Repository, &clone.Base); err != nil {
			return nil, err
		}
		r := WorkspaceRepository{Repository: Repository{Name: clone.Repository, Role: "extra", URL: "https://github.com/" + clone.Repository + ".git"}, CheckoutPath: "/workspace/" + clone.Path, Base: clone.Base}
		slot := len(repos)
		for i, existing := range repos {
			if strings.EqualFold(existing.Name, clone.Repository) {
				if existing.Role == "extra" && existing.Base == "" {
					slot = i
					r.Name, r.BaseBranch = existing.Name, existing.BaseBranch
				} else {
					r.Name = existing.Name + " (" + clone.Path + ")"
				}
				break
			}
		}
		if slot == len(repos) {
			repos = append(repos, r)
		} else {
			repos[slot] = r
		}
	}
	return repos, rows.Err()
}
