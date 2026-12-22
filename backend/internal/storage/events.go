package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"
)

type GitHubTrigger struct {
	Repository string `json:"repository"`
	Kind       string `json:"kind"`
	Actor      string `json:"actor,omitempty"`
	Filter     string `json:"filter,omitempty"`
}

var loginPattern = regexp.MustCompile("^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$")
var repoPattern = regexp.MustCompile("^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$")

func (c AutomationConfig) validTriggers() bool {
	if len(c.GitHub) > 8 || c.EventsOnly && len(c.GitHub) == 0 || c.Mode == "origin" && !c.EventsOnly {
		return false
	}
	if len(c.GitHub) > 0 && (c.DailyLimit < 1 || c.DailyLimit > 100) {
		return false
	}
	for _, g := range c.GitHub {
		if strings.HasPrefix(g.Repository, "./") || strings.HasPrefix(g.Repository, "../") || !repoPattern.MatchString(g.Repository) || strings.HasSuffix(g.Repository, "/..") || strings.HasSuffix(g.Repository, "/.") {
			return false
		}
		if c.Mode == "origin" && !strings.HasPrefix(g.Kind, "pr.") {
			return false
		}
		if g.Kind != "check.completed" && !loginPattern.MatchString(g.Actor) {
			return false
		}
		switch g.Kind {
		case "pr.review":
			if g.Filter != "" && g.Filter != "CHANGES_REQUESTED" && g.Filter != "APPROVED" && g.Filter != "COMMENTED" {
				return false
			}
		case "issue.labeled", "issue.assigned":
			if strings.TrimSpace(g.Filter) == "" || len(g.Filter) > 100 {
				return false
			}
		case "check.completed":
			if g.Actor != "" || g.Filter != "" && g.Filter != "failure" && g.Filter != "success" {
				return false
			}
		case "pr.opened", "pr.closed", "pr.merged", "pr.comment", "issue.opened", "issue.closed":
			if g.Filter != "" {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func (c AutomationConfig) matchesProject(cfg Configuration) bool {
	for _, g := range c.GitHub {
		found := false
		for _, r := range cfg.Repositories {
			name := strings.TrimSuffix(strings.TrimSuffix(strings.TrimPrefix(r.URL, "https://github.com/"), "/"), ".git")
			if strings.EqualFold(name, g.Repository) {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}

func resetScan(ctx context.Context, tx *sql.Tx, a Automation, at time.Time) error {
	if _, err := tx.ExecContext(ctx, "UPDATE automation_runs SET status='skipped',reason='Automation changed or was disabled.' WHERE automation_id=? AND status='pending'", a.ID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM automation_scans WHERE automation_id=?", a.ID); err != nil {
		return err
	}
	if len(a.GitHub) == 0 || !a.Enabled {
		return nil
	}
	_, err := tx.ExecContext(ctx, "INSERT INTO automation_scans(automation_id,since) VALUES(?,?)", a.ID, at.UTC().Format(time.RFC3339Nano))
	return err
}

// GitHubEvent contains identifiers from GitHub, never issue bodies or instructions.
type GitHubEvent struct {
	Kind, Repository, Actor, Head, Branch, URL, Outcome string
	Number                                              int
	ID, ActorID                                         int64
	At                                                  time.Time
}

func (e GitHubEvent) Summary() string {
	kind := strings.ReplaceAll(e.Kind, ".", " ")
	kind = strings.Replace(kind, "pr ", "PR ", 1)
	text := kind + " · " + e.Repository
	if e.Number > 0 {
		text += fmt.Sprintf("#%d", e.Number)
	}
	if e.Actor != "" {
		text += " · @" + e.Actor
	}
	if e.Outcome != "" {
		text += " · " + e.Outcome
	}
	if len(e.Head) >= 7 {
		text += " · " + e.Head[:7]
	}
	return text
}

// Save the observations before advancing the cursor. Overlapping pages and
// multiple matching triggers within a rule must produce only one run.
func (s *Store) SaveEventScan(ctx context.Context, a Automation, at time.Time, events []GitHubEvent, problem string) error {
	return s.write(ctx, func(tx *sql.Tx) error {
		stamp := at.UTC().Format(time.RFC3339Nano)
		if err := changedWatch(tx.ExecContext(ctx, `UPDATE automation_scans SET error=?,checked=CASE WHEN ?='' THEN ? ELSE checked END
 WHERE automation_id=? AND EXISTS(SELECT 1 FROM automations WHERE id=? AND enabled AND revision=?)`, problem, problem, stamp, a.ID, a.ID, a.Revision)); err != nil {
			return err
		}
		for _, e := range events {
			key := fmt.Sprintf("event:%x", sha256.Sum256([]byte(fmt.Sprintf("%s/%s/%s/%d", a.ID, strings.ToLower(e.Repository), e.Kind, e.ID))))
			data, err := json.Marshal(e)
			if err != nil {
				return err
			}
			if _, err = tx.ExecContext(ctx, `INSERT INTO automation_runs(id,automation_id,scheduled_at,status,mode,revision)
 VALUES(?,?,?,'pending',?,?) ON CONFLICT(id) DO NOTHING`, key, a.ID, e.At.UTC().Format(time.RFC3339Nano), a.Mode, a.Revision); err != nil {
				return err
			}
			if _, err = tx.ExecContext(ctx, "INSERT INTO automation_events(run_id,summary,url,occurrence) VALUES(?,?,?,?) ON CONFLICT(run_id) DO NOTHING", key, e.Summary(), e.URL, string(data)); err != nil {
				return err
			}
		}
		return nil
	})
}

type PendingEvent struct {
	RunID string
	GitHubEvent
}

func (s *Store) PendingEvents(ctx context.Context, a Automation) ([]PendingEvent, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT id,occurrence FROM automation_runs JOIN automation_events ON run_id=id WHERE automation_id=? AND revision=? AND status='pending' ORDER BY automation_runs.rowid LIMIT 20", a.ID, a.Revision)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var events []PendingEvent
	for rows.Next() {
		var e PendingEvent
		var data string
		if err = rows.Scan(&e.RunID, &data); err != nil {
			return nil, err
		}
		if err = json.Unmarshal([]byte(data), &e.GitHubEvent); err != nil {
			return nil, err
		}
		events = append(events, e)
	}
	return events, rows.Err()
}

// An origin must be unique in the project and the latest broker-observed
// push on this branch must still match GitHub.
func (s *Store) PullOrigin(ctx context.Context, project string, e GitHubEvent) (string, error) {
	var chat string
	err := s.db.QueryRowContext(ctx, `SELECT coalesce(CASE WHEN count(*)=1 THEN min(o.chat_id) END,'') FROM pull_origins o JOIN chats c ON c.id=o.chat_id
 WHERE c.project_id=? AND o.url=?`, project, fmt.Sprintf("https://github.com/%s/pull/%d", strings.ToLower(e.Repository), e.Number)).Scan(&chat)
	if err != nil || chat == "" {
		return "", err
	}
	var ok bool
	err = s.db.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM ci_pushes WHERE chat_id=? AND lower(repository)=lower(?) AND branch=? AND head=?)", chat, e.Repository, e.Branch, e.Head).Scan(&ok)
	if !ok {
		return "", err
	}
	return chat, err
}

// ClaimEvent reserves a pending event once. Working chats retain their pending
// events until the next scan can revalidate them. Only release machines the
// automation woke when continuing a PR in its original chat.
func (s *Store) ClaimEvent(ctx context.Context, a Automation, e PendingEvent, chatID, skip string, at time.Time) (AutomationRun, bool, error) {
	var r AutomationRun
	err := s.write(ctx, func(tx *sql.Tx) error {
		var config string
		if err := tx.QueryRowContext(ctx, `SELECT p.config FROM projects p JOIN automations a ON p.id=a.project_id WHERE a.id=? AND a.enabled AND a.revision=?`, a.ID, a.Revision).Scan(&config); err != nil {
			return err
		}
		var cfg Configuration
		if err := json.Unmarshal([]byte(config), &cfg); err != nil {
			return err
		}
		if e.Kind == "check.completed" {
			var pushed bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ci_pushes WHERE lower(repository)=lower(?) AND branch=? AND head=?)`, e.Repository, e.Branch, e.Head).Scan(&pushed); err != nil {
				return err
			}
			if pushed {
				skip = "This commit was pushed by an agent."
			}
		}
		if !a.matchesProject(cfg) {
			skip = "Repository removed from project."
		}
		var count int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM automation_runs WHERE automation_id=? AND id IN (SELECT run_id FROM automation_events WHERE claimed_at>?)`, a.ID, at.Add(-24*time.Hour).Unix()).Scan(&count); err != nil {
			return err
		}
		if a.Mode == "same" && skip == "" {
			// A schedule or manual run may have bound a standing chat since this scan began.
			var bound string
			var busy bool
			if err := tx.QueryRowContext(ctx, `SELECT chat_id,EXISTS(SELECT 1 FROM automation_runs WHERE automation_id=? AND status IN ('starting','working','waiting')) FROM automations WHERE id=?`, a.ID, a.ID).Scan(&bound, &busy); err != nil {
				return err
			}
			if busy || bound != chatID {
				return nil
			}
		}
		if count >= a.DailyLimit {
			skip = "Daily GitHub run limit reached."
		}
		status := "starting"
		if skip != "" {
			status = "skipped"
		} else if chatID != "" {
			var state Status
			var archived, active bool
			if err := tx.QueryRowContext(ctx, "SELECT status,archived,active_message_id IS NOT NULL FROM chats WHERE id=? AND project_id=?", chatID, a.ProjectID).Scan(&state, &archived, &active); err != nil {
				return err
			}
			if archived || state == Failed {
				status, skip = "skipped", "Chat is archived or failed."
			} else if active || state == Working || state == Waiting {
				status, skip = "pending", "Waiting for this chat."
			}
		}
		if err := changedWatch(tx.ExecContext(ctx, `UPDATE automation_runs SET status=?,reason=?,chat_id=?,
 released=CASE WHEN mode='origin' AND EXISTS(SELECT 1 FROM chats WHERE id=? AND status='idle') THEN 1 ELSE 0 END
 WHERE id=? AND automation_id=? AND revision=? AND status='pending'`, status, skip, chatID, chatID, e.RunID, a.ID, a.Revision)); err != nil {
			return err
		}
		if status == "starting" {
			if _, err := tx.ExecContext(ctx, "UPDATE automation_events SET claimed_at=? WHERE run_id=?", at.Unix(), e.RunID); err != nil {
				return err
			}
		}
		var err error
		r, err = scanRun(tx.QueryRowContext(ctx, runSelect+" WHERE id=?", e.RunID))
		return err
	})
	return r, err == nil && r.Status == "starting", err
}

// Recheck the rule in the message transaction so disabling it wins against
// a worker that has already reserved a chat but has not submitted the turn.
func admitEvent(ctx context.Context, tx *sql.Tx, chatID, runID, text string) (json.RawMessage, error) {
	var data string
	err := tx.QueryRowContext(ctx, `SELECT e.occurrence FROM automation_runs r
 JOIN automation_events e ON e.run_id=r.id
 JOIN automations a ON a.id=r.automation_id JOIN chats c ON c.project_id=a.project_id
 WHERE r.id=? AND r.status='starting' AND a.enabled AND r.revision=a.revision AND c.id=? AND c.archived=0 AND c.status IN ('idle','stopped')
 AND json_extract(a.config,'$.instructions')=?
 AND (r.chat_id=c.id OR (r.chat_id='' AND EXISTS(SELECT 1 FROM chat_requests WHERE request_id=r.id AND chat_id=c.id)))`, runID, chatID, text).Scan(&data)
	if err == sql.ErrNoRows {
		return nil, ErrStale
	}
	return json.RawMessage(data), err
}
