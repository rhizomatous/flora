package projects

import (
	"context"
	"strconv"

	"github.com/rhizomatous/flora/backend/internal/changes"
)

type PullContext struct {
	Number   int     `json:"number"`
	Title    string  `json:"title"`
	State    string  `json:"state"`
	Draft    bool    `json:"draft"`
	MergedAt *string `json:"merged_at"`
}

// ContextPulls discovers PR identities for the picker. The agent reads their current content through gh.
func (s *Service) ContextPulls(ctx context.Context, repo string) ([]PullContext, error) {
	if _, err := repository(repo); err != nil {
		return nil, err
	}
	var pulls []PullContext
	err := s.githubGet(ctx, repo, "/pulls?state=all&sort=updated&direction=desc&per_page=30", false, &pulls)
	return pulls, err
}

func (p PullContext) Status() string {
	if p.MergedAt != nil && *p.MergedAt != "" {
		return "merged"
	}
	if p.State == "closed" {
		return "closed"
	}
	if p.State == "open" {
		if p.Draft {
			return "draft"
		}
		return "open"
	}
	return "unknown"
}

// ContextPull loads a single mentioned PR without linking it to the chat.
func (s *Service) ContextPull(ctx context.Context, repo string, number int) (changes.Pull, error) {
	name, err := repository(repo)
	if err != nil || number < 1 {
		return changes.Pull{}, invalid("Choose a valid pull request.")
	}
	var remote changes.GitHubPull
	if err := s.githubGet(ctx, name, "/pulls/"+strconv.Itoa(number), false, &remote); err != nil {
		if err == errRepositoryNotFound {
			return changes.Pull{}, invalid("Pull request not found. Check the number and repository access.")
		}
		return changes.Pull{}, err
	}
	pull, ok := remote.Detail(name, number)
	if !ok {
		return changes.Pull{}, invalid("GitHub returned an unexpected pull request.")
	}
	return pull, nil
}
