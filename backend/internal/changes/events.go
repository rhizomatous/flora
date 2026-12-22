package changes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

type eventDelivery func(storage.Automation, storage.AutomationRun) (storage.AutomationRun, error)

// RunGitHubAutomations scans on the host independently of machine availability.
// Scheduled work and CI refreshes do not wait for this polling loop.
func (s *Service) RunGitHubAutomations(ctx context.Context, deliver eventDelivery) {
	client := &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		s.pollEvents(ctx, client, time.Now(), deliver)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

var errMissingEvent = errors.New("GitHub resource unavailable")
var errTokenExpired = errors.New("GitHub token expired")

type eventReader struct {
	ctx    context.Context
	client *http.Client
	token  string
	cache  map[string][]byte
	budget int
	window time.Time
}

func (r *eventReader) get(path string, out any) error {
	if data, ok := r.cache[path]; ok {
		return json.Unmarshal(data, out)
	}
	// Pace large scans instead of repeatedly abandoning the same page.
	if r.budget <= 0 {
		select {
		case <-r.ctx.Done():
			return r.ctx.Err()
		case <-time.After(time.Until(r.window.Add(time.Minute))):
		}
		r.budget = 32
		r.window = time.Now()
		clear(r.cache)
	}
	if r.token == "" || githubDelayed(r.token, time.Now()) {
		return errors.New("GitHub unavailable")
	}
	r.budget--
	req, err := http.NewRequestWithContext(r.ctx, "GET", "https://api.github.com/repos/"+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+r.token)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	res, err := r.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == 429 || res.Header.Get("X-RateLimit-Remaining") == "0" || res.Header.Get("Retry-After") != "" {
		delayGitHub(r.token, res.Header, time.Now())
	}
	if res.StatusCode == http.StatusNotFound {
		return errMissingEvent
	}
	if res.StatusCode == http.StatusUnauthorized {
		return errTokenExpired
	}
	if res.StatusCode != 200 {
		return fmt.Errorf("GitHub status %d", res.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return err
	}
	if err = json.Unmarshal(data, out); err != nil {
		return err
	}
	r.cache[path] = data
	return nil
}

type actor struct {
	Login, Type string
	ID          int64
}
type observation struct {
	ID                    int64
	Number                int
	Event, State          string
	User, Actor, Assignee actor
	Assignees             []actor
	Label                 struct{ Name string }
	Labels                []struct{ Name string }
	Created               time.Time `json:"created_at"`
	Submitted             time.Time `json:"submitted_at"`
	Commit                string    `json:"commit_id"`
	Pull                  *struct {
		Merged *time.Time `json:"merged_at"`
	} `json:"pull_request"`
}

func (r *eventReader) list(path string) ([]observation, error) {
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	var all []observation
	for page := 1; ; page++ {
		var batch []observation
		if err := r.get(fmt.Sprintf("%s%sper_page=100&page=%d", path, sep, page), &batch); err != nil {
			return nil, err
		}
		all = append(all, batch...)
		if len(batch) < 100 {
			return all, nil
		}
	}
}

func (r *eventReader) observe(g storage.GitHubTrigger, since time.Time, base string) ([]storage.GitHubEvent, error) {
	if g.Kind == "check.completed" {
		return r.checks(g, since, base)
	}
	repo := g.Repository
	items, err := r.list(repo + "/issues?state=all&sort=updated&since=" + url.QueryEscape(since.UTC().Format(time.RFC3339)))
	if err != nil {
		return nil, err
	}
	var events []storage.GitHubEvent
	for _, item := range items {
		pr := item.Pull != nil
		if pr != strings.HasPrefix(g.Kind, "pr.") || item.Number <= 0 {
			continue
		}
		issue := fmt.Sprintf("%s/issues/%d", repo, item.Number)
		link := "https://github.com/" + issue
		if pr {
			link = pullURL(repo, item.Number)
		}
		var rows []observation
		switch g.Kind {
		case "issue.opened", "pr.opened":
			rows = []observation{item}
		case "pr.review":
			rows, err = r.list(fmt.Sprintf("%s/pulls/%d/reviews", repo, item.Number))
		case "pr.comment":
			rows, err = r.list(issue + "/comments")
		default:
			rows, err = r.list(issue + "/events")
		}
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			e := storage.GitHubEvent{Repository: repo, Number: item.Number, ID: row.ID, URL: link, At: row.Created, Kind: g.Kind}
			who := row.User
			switch g.Kind {
			case "pr.review":
				e.At, e.Head, e.Outcome = row.Submitted, row.Commit, row.State
				if row.State == "DISMISSED" || !hash.MatchString(row.Commit) {
					continue
				}
				e.URL += fmt.Sprintf("#pullrequestreview-%d", row.ID)
			case "pr.comment":
				e.URL += fmt.Sprintf("#issuecomment-%d", row.ID)
			case "issue.opened", "pr.opened":
			default:
				who = row.Actor
				if !strings.HasSuffix(g.Kind, "."+row.Event) || row.Event == "" {
					continue
				}
				if g.Kind == "pr.closed" && item.Pull.Merged != nil {
					continue
				}
				if row.Event == "labeled" {
					e.Outcome = row.Label.Name
				}
				if row.Event == "assigned" {
					e.Outcome = row.Assignee.Login
				}
			}
			if e.ID <= 0 || !e.At.After(since) || who.Type != "User" || who.ID <= 0 || !strings.EqualFold(who.Login, g.Actor) || g.Filter != "" && !strings.EqualFold(g.Filter, e.Outcome) {
				continue
			}
			e.Actor = who.Login
			e.ActorID = who.ID
			if pr {
				var p GitHubPull
				if err := r.get(fmt.Sprintf("%s/pulls/%d", repo, item.Number), &p); err != nil {
					return nil, err
				}
				e.Branch = p.Head.Ref
				if e.Head == "" {
					e.Head = p.Head.SHA
				}
			}
			events = append(events, e)
		}
	}
	return events, nil
}

func (r *eventReader) tip(repo, branch string) (string, error) {
	var ref struct{ Commit struct{ SHA string } }
	if err := r.get(repo+"/branches/"+url.PathEscape(branch), &ref); err != nil {
		return "", err
	}
	if !hash.MatchString(ref.Commit.SHA) {
		return "", errors.New("missing branch head")
	}
	return ref.Commit.SHA, nil
}

// Only observe GitHub Actions checks on the configured project branch.
// The PR watcher remains the sole source of automatic PR repairs.
func (r *eventReader) checks(g storage.GitHubTrigger, since time.Time, branch string) ([]storage.GitHubEvent, error) {
	head, err := r.tip(g.Repository, branch)
	if err != nil {
		return nil, err
	}
	var events []storage.GitHubEvent
	for page := 1; ; page++ {
		var checks struct {
			Runs []struct {
				ID         int64
				Head       string    `json:"head_sha"`
				Completed  time.Time `json:"completed_at"`
				Conclusion string
				App        struct{ Slug string }
			} `json:"check_runs"`
		}
		if err := r.get(fmt.Sprintf("%s/commits/%s/check-runs?status=completed&filter=all&per_page=100&page=%d", g.Repository, head, page), &checks); err != nil {
			return nil, err
		}
		for _, check := range checks.Runs {
			if check.App.Slug != "github-actions" || check.Head != head || check.ID <= 0 || !check.Completed.After(since) || g.Filter != "" && check.Conclusion != g.Filter {
				continue
			}
			events = append(events, storage.GitHubEvent{Kind: g.Kind, Repository: g.Repository, ID: check.ID, At: check.Completed, Head: head, Branch: branch, Outcome: check.Conclusion, URL: fmt.Sprintf("https://github.com/%s/runs/%d", g.Repository, check.ID)})
		}
		if len(checks.Runs) < 100 {
			return events, nil
		}
	}
}

func (r *eventReader) verify(e storage.GitHubEvent) (string, error) {
	if e.Kind == "check.completed" {
		tip, err := r.tip(e.Repository, e.Branch)
		if err != nil {
			return "", err
		}
		if tip != e.Head {
			return "Branch head changed.", nil
		}
		return "", nil
	}
	var permission struct {
		Permission string
		User       actor
	}
	if err := r.get(e.Repository+"/collaborators/"+url.PathEscape(e.Actor)+"/permission", &permission); err != nil {
		return "", err
	}
	if permission.User.ID != e.ActorID || permission.Permission != "admin" && permission.Permission != "write" && permission.Permission != "maintain" {
		return "Actor lacks write access.", nil
	}
	if strings.HasPrefix(e.Kind, "pr.") {
		path := fmt.Sprintf("%s/pulls/%d", e.Repository, e.Number)
		var p GitHubPull
		if err := r.get(path, &p); err != nil {
			return "", err
		}
		if !strings.EqualFold(p.Head.Repo.FullName, e.Repository) || !hash.MatchString(e.Head) || p.Head.SHA != e.Head || p.Head.Ref != e.Branch {
			return "PR branch or head changed.", nil
		}
		if e.Kind == "pr.merged" && p.Merged || e.Kind == "pr.closed" && p.State == "closed" && !p.Merged {
			return "", nil
		}
		if p.State != "open" || e.Kind == "pr.closed" || e.Kind == "pr.merged" {
			return "PR state changed.", nil
		}
		if e.Kind == "pr.comment" {
			var comment observation
			if err := r.get(fmt.Sprintf("%s/issues/comments/%d", e.Repository, e.ID), &comment); err != nil {
				return "", err
			}
			if comment.User.ID != e.ActorID || comment.ID != e.ID {
				return "Comment changed.", nil
			}
		}
		if e.Kind == "pr.review" {
			reviews, err := r.list(path + "/reviews")
			if err != nil {
				return "", err
			}
			for i := len(reviews) - 1; i >= 0; i-- {
				v := reviews[i]
				if v.User.ID != e.ActorID || v.Submitted.IsZero() {
					continue
				}
				if v.ID == e.ID && v.State == e.Outcome && v.Commit == e.Head {
					return "", nil
				}
				if v.State != "COMMENTED" {
					break
				}
			}
			return "Review dismissed or superseded.", nil
		}
		return "", nil
	}
	var issue observation
	if err := r.get(fmt.Sprintf("%s/issues/%d", e.Repository, e.Number), &issue); err != nil {
		return "", err
	}
	if e.Kind == "issue.closed" && issue.State == "closed" {
		return "", nil
	}
	if issue.State != "open" || e.Kind == "issue.closed" {
		return "Issue state changed.", nil
	}
	switch e.Kind {
	case "issue.labeled":
		for _, label := range issue.Labels {
			if strings.EqualFold(label.Name, e.Outcome) {
				return "", nil
			}
		}
		return "Label removed.", nil
	case "issue.assigned":
		for _, user := range issue.Assignees {
			if strings.EqualFold(user.Login, e.Outcome) {
				return "", nil
			}
		}
		return "Assignment changed.", nil
	}
	return "", nil
}

func (s *Service) pollEvents(ctx context.Context, client *http.Client, now time.Time, deliver eventDelivery) {
	rules, err := s.Store.Automations(ctx)
	if err != nil {
		slog.Error("Cannot read event automations", "error", err)
		return
	}
	r := eventReader{ctx: ctx, client: client, cache: map[string][]byte{}, budget: 32, window: time.Now()}
	// Rotate the first rule so a busy repository cannot monopolize the token.
	for i := range rules {
		a := rules[(i+int(now.Unix()/60)%len(rules))%len(rules)]
		if !a.Enabled || len(a.GitHub) == 0 || ctx.Err() != nil {
			continue
		}
		if r.token == "" {
			r.token, err = s.connection.TokenWithClient(ctx, client)
		}
		problem := ""
		if err != nil || r.token == "" {
			problem = "Check the GitHub connection."
		} else if scanErr := s.scanRule(&r, a, now, deliver); scanErr != nil && !errors.Is(scanErr, storage.ErrStale) {
			if errors.Is(scanErr, errTokenExpired) {
				s.connection.Invalidate()
				r.token = ""
				clear(r.cache)
			}
			problem = "Could not check GitHub. Retrying."
			slog.Warn("GitHub automation scan failed", "automation", a.ID, "error", scanErr)
		}
		if problem != "" {
			if err := s.Store.SaveEventScan(ctx, a, now, nil, problem); err != nil {
				slog.Warn("Could not save scan error", "error", err)
			}
		}
	}
}

func (s *Service) scanRule(r *eventReader, a storage.Automation, now time.Time, deliver eventDelivery) error {
	ctx := r.ctx
	project, err := s.Store.Project(ctx, a.ProjectID)
	if err != nil {
		return err
	}
	start, err := time.Parse(time.RFC3339Nano, a.Since)
	if err != nil {
		return err
	}
	// Include the previous polling interval for delayed updates and page changes.
	last, _ := time.Parse(time.RFC3339Nano, a.Checked)
	since := last.Add(-2 * time.Minute)
	if cutoff := now.Add(-2 * time.Hour); since.Before(cutoff) {
		since = cutoff
	}
	if since.Before(start) {
		since = start
	}
	var events []storage.GitHubEvent
	for _, g := range a.GitHub {
		g.Repository = strings.ToLower(g.Repository)
		var base string
		for _, repo := range project.Configuration.Repositories {
			if githubRepository(repo.URL) == g.Repository {
				base = repo.BaseBranch
				break
			}
		}
		if base == "" {
			return errors.New("repository no longer in project")
		}
		batch, err := r.observe(g, since, base)
		if err != nil {
			return err
		}
		events = append(events, batch...)
	}
	if err := s.Store.SaveEventScan(ctx, a, now, events, ""); err != nil {
		return err
	}
	pending, err := s.Store.PendingEvents(ctx, a)
	if err != nil {
		return err
	}
	var failed error
	for _, e := range pending {
		skip := ""
		if now.Sub(e.At) > 2*time.Hour {
			skip = "Event expired."
		} else {
			// A slow paginated scan or another delivery may have changed the head.
			clear(r.cache)
			skip, err = r.verify(e.GitHubEvent)
			if errors.Is(err, errMissingEvent) {
				skip = "GitHub resource or permission unavailable."
			} else if err != nil {
				failed = err
				continue
			}
		}
		chatID := a.ChatID
		if skip == "" && a.Mode == "origin" {
			chatID, err = s.Store.PullOrigin(ctx, a.ProjectID, e.GitHubEvent)
			if err != nil {
				return err
			}
			if chatID == "" {
				skip = "No verified opening chat at this commit."
			}
		}
		run, claimed, err := s.Store.ClaimEvent(ctx, a, e, chatID, skip, now)
		if err != nil {
			return err
		}
		if !claimed {
			continue
		}
		if _, err := deliver(a, run); err != nil {
			return err
		}
		if a.Mode == "same" && a.ChatID == "" {
			return failed
		}
	}
	return failed
}
