// Package storage owns Flora's local durable records. It never submits runtime
// work, replays tools, or infers runtime liveness from a saved chat status.
package storage

import (
	"context"
	"crypto/rand"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	_ "modernc.org/sqlite"
)

const MaxMessageBytes = 128 * 1024

var (
	ErrNotFound = errors.New("record not found")
	ErrActive   = errors.New("chat has active work; follow-ups are not queued")
	ErrConflict = errors.New("identity already used with different data")
	ErrInvalid  = errors.New("invalid storage input")
	ErrStale    = errors.New("chat turn changed")
)

//go:embed migrations/*.sql
var migrations embed.FS

type Store struct {
	secretMu      sync.Mutex
	secrets       *secretBox
	db            *sql.DB
	root          string
	cleanupCancel context.CancelFunc
	cleanupDone   chan struct{}
}
type Paths struct{ Workspace, RuntimeState, Logs, Artifacts string }

// Open initializes private application-owned storage. The root must be on a
// local filesystem, owned by the application user, and not shared with agents.
func Open(ctx context.Context, root string) (*Store, error) {
	return OpenWithKeyFile(ctx, root, filepath.Clean(root)+".key")
}

// OpenWithKeyFile keeps the encryption key outside the data directory. The caller
// must exclude other application processes during migration and key rotation.
func OpenWithKeyFile(ctx context.Context, root, keyFile string) (*Store, error) {
	if root == "" {
		return nil, ErrInvalid
	}
	root, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	for _, dir := range []string{root, filepath.Join(root, "workspaces"), filepath.Join(root, "runtime-state"), filepath.Join(root, "logs"), filepath.Join(root, "artifacts")} {
		if err := privateDir(dir); err != nil {
			return nil, fmt.Errorf("initialize storage directory: %w", err)
		}
	}
	path := filepath.Join(root, "flora.db")
	if info, err := os.Lstat(path); err == nil && !info.Mode().IsRegular() {
		return nil, fmt.Errorf("storage database must be a regular file")
	} else if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	err = f.Chmod(0600)
	closeErr := f.Close()
	if err != nil {
		return nil, err
	}
	if closeErr != nil {
		return nil, closeErr
	}
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(path)}
	q := u.Query()
	q.Add("_pragma", "foreign_keys(1)")
	q.Add("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "journal_mode(WAL)")
	q.Add("_pragma", "synchronous(FULL)")
	q.Set("_txlock", "immediate")
	u.RawQuery = q.Encode()
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	s := &Store{db: db, root: root}
	if err := s.migrate(ctx); err != nil {
		db.Close()
		return nil, fmt.Errorf("initialize storage schema: %w", err)
	}
	if err := s.initializeSecrets(ctx, keyFile); err != nil {
		db.Close()
		return nil, err
	}
	if err := s.migrateProjectEnvironment(ctx); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrate project environment: %w", err)
	}
	if err := s.CleanupAttachments(ctx); err != nil {
		db.Close()
		return nil, err
	}
	cleanupCtx, cancel := context.WithCancel(context.Background())
	s.cleanupCancel, s.cleanupDone = cancel, make(chan struct{})
	go func() {
		defer close(s.cleanupDone)
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-cleanupCtx.Done():
				return
			case <-ticker.C:
				_ = s.CleanupAttachments(cleanupCtx)
			}
		}
	}()
	return s, nil
}

func privateDir(path string) error {
	if err := os.MkdirAll(path, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("owned path must be a directory, not a symlink")
	}
	return os.Chmod(path, 0700)
}

func (s *Store) migrate(ctx context.Context) error {
	return s.write(ctx, func(tx *sql.Tx) error {
		var version int
		if err := tx.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
			return err
		}
		entries, err := migrations.ReadDir("migrations")
		if err != nil {
			return err
		}
		if version > len(entries) {
			return fmt.Errorf("database schema %d is newer than supported schema %d", version, len(entries))
		}
		for i := version; i < len(entries); i++ {
			body, err := migrations.ReadFile("migrations/" + entries[i].Name())
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, string(body)); err != nil {
				return err
			}
			if entries[i].Name() == "040_native_messages.sql" {
				if err := migrateRuntimeMessages(ctx, tx); err != nil {
					return err
				}
			}
			if entries[i].Name() == "024_public_chat_ids.sql" {
				if err := backfillChatIdentities(ctx, tx); err != nil {
					return err
				}
			}
			if _, err := tx.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d", i+1)); err != nil {
				return err
			}
		}
		if version < 6 {
			if err := backfillUsage(ctx, tx); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Store) Close() error {
	if s.cleanupCancel != nil {
		s.cleanupCancel()
		<-s.cleanupDone
	}
	return s.db.Close()
}
func (s *Store) write(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}
func id() string  { return rand.Text() }
func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }
func found(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

type Repository struct {
	// BuildCommit ties the first checkout to the source used to build this chat.
	BuildCommit string `json:"buildCommit,omitempty"`
	Name        string `json:"name"`
	URL         string `json:"url"`
	BaseBranch  string `json:"baseBranch"`
	Role        string `json:"role"`
}
type Configuration struct {
	RequestedImage ImageChoice      `json:"requestedImage,omitempty"`
	Repositories   []Repository     `json:"repositories"`
	SetupCommand   string           `json:"setupCommand"`
	Runtime        *RuntimeDefaults `json:"runtime,omitempty"`
}
type Project struct {
	ID            string        `json:"id"`
	Name          string        `json:"name"`
	Configuration Configuration `json:"configuration"`
	CreatedAt     string        `json:"createdAt"`
}
type Status string

const (
	Working Status = "working"
	Waiting Status = "waiting"
	Failed  Status = "failed"
	Idle    Status = "idle"
	Stopped Status = "stopped"
)

type Chat struct {
	PostCreateCommand                                   string `json:"-"`
	ImagePending                                        bool   `json:"-"`
	ActivityRevision, LastViewedRevision                int64
	ExecutionRevision                                   int64
	Execution                                           Execution
	FolderID                                            string
	PinnedAt                                            string
	Archived                                            bool
	OrganizationRevision                                int64
	ID, PublicID, ProjectID, Title                      string
	Configuration                                       Configuration
	ImageDigest, HarnessVersion, ContainerID, SessionID string
	Status                                              Status
	StatusReason, ActiveMessageID, CreatedAt, UpdatedAt string
	StartingCommits                                     map[string]string
}

func configJSON(c Configuration) ([]byte, error) {
	if len(c.Repositories) == 0 || c.Runtime != nil || c.RequestedImage != "" {
		return nil, ErrInvalid
	}
	names := map[string]bool{}
	for _, r := range c.Repositories {
		u, err := url.Parse(r.URL)
		if r.BuildCommit != "" || r.Name == "" || names[r.Name] || r.BaseBranch == "" || (r.Role != "core" && r.Role != "extra") || err != nil || u.Scheme != "https" || u.Host != "github.com" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || strings.Trim(u.Path, "/") == "" {
			return nil, ErrInvalid
		}
		names[r.Name] = true
	}
	return json.Marshal(c)
}

func (s *Store) CreateProject(ctx context.Context, name string, c Configuration) (Project, error) {
	return s.createProject(ctx, name, c, false)
}

// CreateOnboardingProject reuses the selected or first saved project. Creating
// the first project and selecting it commit together, so concurrent submissions
// and retries after a lost response cannot create another project.
func (s *Store) CreateOnboardingProject(ctx context.Context, name string, c Configuration) (Project, error) {
	return s.createProject(ctx, name, c, true)
}

func (s *Store) createProject(ctx context.Context, name string, c Configuration, onboarding bool) (Project, error) {
	p := Project{ID: id(), Name: name, Configuration: c, CreatedAt: now()}
	b, err := configJSON(c)
	if err != nil || name == "" {
		return Project{}, ErrInvalid
	}
	err = s.write(ctx, func(tx *sql.Tx) error {
		if onboarding {
			var existing Project
			var config string
			err := tx.QueryRowContext(ctx, `SELECT id,name,config,created_at FROM projects ORDER BY CASE WHEN id=(SELECT project_id FROM onboarding WHERE id=1) THEN 0 ELSE 1 END,created_at,id LIMIT 1`).Scan(&existing.ID, &existing.Name, &config, &existing.CreatedAt)
			if err == nil {
				if err := json.Unmarshal([]byte(config), &existing.Configuration); err != nil {
					return err
				}
				p = existing
			} else if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			if err == nil {
				_, err = tx.ExecContext(ctx, `INSERT INTO onboarding(id,step,completed,project_id) VALUES(1,'project',0,?) ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id`, p.ID)
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO projects VALUES (?,?,?,?)", p.ID, p.Name, string(b), p.CreatedAt); err != nil {
			return err
		}
		if err := reserveProjectChatPrefix(ctx, tx, p.ID, p.Name); err != nil {
			return err
		}
		if onboarding {
			_, err := tx.ExecContext(ctx, `INSERT INTO onboarding(id,step,completed,project_id) VALUES(1,'project',0,?) ON CONFLICT(id) DO UPDATE SET step='project',completed=0,project_id=excluded.project_id`, p.ID)
			return err
		}
		return nil
	})
	return p, err
}

func (s *Store) Project(ctx context.Context, projectID string) (Project, error) {
	var p Project
	var b string
	err := s.db.QueryRowContext(ctx, "SELECT id,name,config,created_at FROM projects WHERE id=?", projectID).Scan(&p.ID, &p.Name, &b, &p.CreatedAt)
	if err != nil {
		return p, found(err)
	}
	err = json.Unmarshal([]byte(b), &p.Configuration)
	return p, err
}

func (s *Store) Projects(ctx context.Context) ([]Project, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT id,name,config,created_at FROM projects")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	projects := []Project{}
	created := map[string]time.Time{}
	for rows.Next() {
		var p Project
		var config string
		if err := rows.Scan(&p.ID, &p.Name, &config, &p.CreatedAt); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(config), &p.Configuration); err != nil {
			return nil, err
		}
		stamp, err := time.Parse(time.RFC3339Nano, p.CreatedAt)
		if err != nil {
			return nil, fmt.Errorf("parse project creation time: %w", err)
		}
		created[p.ID] = stamp
		projects = append(projects, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// RFC3339Nano omits trailing fractional zeros, so string order is not time
	// order. Compare parsed instants to retain nanosecond precision and offsets.
	sort.Slice(projects, func(i, j int) bool {
		a, b := created[projects[i].ID], created[projects[j].ID]
		if a.Equal(b) {
			return projects[i].ID < projects[j].ID
		}
		return a.After(b)
	})
	return projects, nil
}

// UpdateProject only affects snapshots taken by later CreateChat calls.
func (s *Store) UpdateProject(ctx context.Context, projectID, name string, c Configuration) error {
	b, err := configJSON(c)
	if err != nil || name == "" {
		return ErrInvalid
	}
	result, err := s.db.ExecContext(ctx, "UPDATE projects SET name=?,config=? WHERE id=?", name, string(b), projectID)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n == 0 {
		return ErrNotFound
	}
	return err
}

func (s *Store) CreateChat(ctx context.Context, projectID, title, imageDigest, harnessVersion string) (Chat, error) {
	return s.createChat(ctx, projectID, title, ChatImage{Digest: imageDigest, HarnessVersion: harnessVersion}, "", "", nil, nil, nil, nil, nil)
}

// CreateChatRequest reserves a creation identity with the immutable first input.
// A retry returns the same chat even if project settings have since changed.
func (s *Store) CreateChatRequest(ctx context.Context, projectID, title, imageDigest, harnessVersion, requestID, text string, attachments ...string) (Chat, error) {
	return s.CreateChatRequestWithExecution(ctx, projectID, title, imageDigest, harnessVersion, requestID, text, nil, attachments...)
}

func (s *Store) CreateChatRequestWithExecution(ctx context.Context, projectID, title, imageDigest, harnessVersion, requestID, text string, selection *Execution, attachments ...string) (Chat, error) {
	return s.CreateChatRequestWithBranches(ctx, projectID, title, imageDigest, harnessVersion, requestID, text, selection, nil, attachments...)
}

// CreateChatRequestWithBranches freezes validated repository overrides without changing the project.
// Branches are keyed by the canonical repository name and are part of the retry identity.
func (s *Store) CreateChatRequestWithBranches(ctx context.Context, projectID, title, imageDigest, harnessVersion, requestID, text string, selection *Execution, branches map[string]string, attachments ...string) (Chat, error) {
	return s.CreateChatRequestWithContext(ctx, projectID, title, imageDigest, harnessVersion, requestID, text, selection, branches, nil, attachments...)
}
func (s *Store) CreateChatRequestWithContext(ctx context.Context, projectID, title, imageDigest, harnessVersion, requestID, text string, selection *Execution, branches map[string]string, references []ContextReference, attachments ...string) (Chat, error) {
	return s.CreateChatRequestWithEnvironment(ctx, projectID, title, imageDigest, harnessVersion, requestID, text, selection, branches, references, nil, attachments...)
}
func (s *Store) CreateChatRequestWithEnvironment(ctx context.Context, projectID, title, imageDigest, harnessVersion, requestID, text string, selection *Execution, branches map[string]string, references []ContextReference, environment []EnvironmentChange, attachments ...string) (Chat, error) {
	return s.CreateChatRequestWithImage(ctx, projectID, title, ChatImage{Digest: imageDigest, HarnessVersion: harnessVersion}, requestID, text, selection, branches, references, environment, attachments...)
}

// An empty choice leaves selection to discovery after the first message.
type ImageChoice string

const (
	ImageDefault      ImageChoice = "default"
	ImageDevcontainer ImageChoice = "devcontainer"
)

// ChatImage supplies the default image and enables background preparation for manual chats.
type ChatImage struct {
	Choice                 ImageChoice
	Digest, HarnessVersion string
	Prepare, Discover      bool
}

func (s *Store) CreateChatRequestWithImage(ctx context.Context, projectID, title string, image ChatImage, requestID, text string, selection *Execution, branches map[string]string, references []ContextReference, environment []EnvironmentChange, attachments ...string) (Chat, error) {
	if err := ValidateChatRequest(requestID, text, attachments, references, environment); err != nil {
		return Chat{}, err
	}
	return s.createChat(ctx, projectID, title, image, requestID, text, attachments, selection, branches, references, environment)
}

// ValidateChatRequest checks the first input before any remote discovery or build.
func ValidateChatRequest(requestID, text string, attachments []string, references []ContextReference, environment []EnvironmentChange) error {
	if err := ValidateEnvironment(environment); err != nil {
		return err
	}

	if requestID == "" || len(requestID) > 200 || (strings.TrimSpace(text) == "" && len(attachments) == 0 && len(references) == 0) || !utf8.ValidString(text) || len(text) > MaxAllowedMessageBytes {
		return ErrInvalid
	}
	return nil
}

func (s *Store) createChat(ctx context.Context, projectID, title string, image ChatImage, requestID, text string, attachments []string, selection *Execution, branches map[string]string, references []ContextReference, environment []EnvironmentChange) (Chat, error) {
	s.secretMu.Lock()
	defer s.secretMu.Unlock()
	if image.Choice != "" && image.Choice != ImageDefault && image.Choice != ImageDevcontainer {
		return Chat{}, ErrInvalid
	}
	imageDigest, harnessVersion := image.Digest, image.HarnessVersion
	imageName, digest, pinned := strings.Cut(imageDigest, "@sha256:")
	if (title == "" && requestID == "") || imageName == "" || !pinned || !hexHash(digest, 64) || harnessVersion == "" {
		return Chat{}, ErrInvalid
	}
	chatID := id()
	err := s.write(ctx, func(tx *sql.Tx) error {
		if requestID != "" {
			var savedTitle, savedText, savedAttachments, savedSelection, savedBranches, savedReferences string
			var savedChoice ImageChoice
			err := tx.QueryRowContext(ctx, `SELECT r.chat_id,r.title,r.text,r.attachments,r.selection,r.branches,r.context_references,
 coalesce(json_extract(c.config,'$.requestedImage'),'')
 FROM chat_requests r JOIN chats c ON c.id=r.chat_id WHERE r.project_id=? AND r.request_id=?`, projectID, requestID).Scan(&chatID, &savedTitle, &savedText, &savedAttachments, &savedSelection, &savedBranches, &savedReferences, &savedChoice)
			if err == nil {
				var input string
				err := tx.QueryRowContext(ctx, "SELECT input FROM chat_environment_requests WHERE chat_id=?", chatID).Scan(&input)
				if errors.Is(err, sql.ErrNoRows) {
					if len(environment) != 0 {
						return ErrConflict
					}
				} else if err != nil {
					return err
				} else {
					saved, err := s.secrets.open(input, environmentIdentity("request", chatID, ""))
					if err != nil {
						return err
					}
					if saved != s.environmentRequestJSON(environment) {
						return ErrConflict
					}
				}
				var savedIDs []string
				_ = json.Unmarshal([]byte(savedAttachments), &savedIDs)
				if savedChoice != image.Choice || savedReferences != ReferencesJSON(references) {
					return ErrConflict
				}
				if savedBranches != branchesJSON(branches) || savedSelection != selectionJSON(selection) || title != savedTitle || text != savedText || !sameAttachmentIDs(savedIDs, attachments) {
					return ErrConflict
				}
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
		}
		var config string
		if err := tx.QueryRowContext(ctx, "SELECT config FROM projects WHERE id=?", projectID).Scan(&config); err != nil {
			return found(err)
		}
		prefs, err := readPreferences(ctx, tx)
		if err != nil {
			return err
		}
		if len(text) > prefs.MessageBytes {
			return ErrInvalid
		}
		var snapshot Configuration
		if err := json.Unmarshal([]byte(config), &snapshot); err != nil {
			return err
		}
		remaining := len(branches)
		for i := range snapshot.Repositories {
			r := &snapshot.Repositories[i]
			if branch, ok := branches[r.Name]; ok {
				if branch == "" || len(branch) > 255 {
					return ErrInvalid
				}
				r.BaseBranch = branch
				remaining--
			}
		}
		if remaining != 0 {
			return ErrInvalid
		}
		snapshot.RequestedImage = image.Choice
		snapshot.Runtime = &prefs.RuntimeDefaults
		encoded, err := json.Marshal(snapshot)
		if err != nil {
			return err
		}
		config = string(encoded)
		execution, err := resolveExecution(ctx, tx, "", selection)
		if err != nil {
			return err
		}
		stamp := now()
		// Keep the original title in chat_requests so retries still match after a rename.
		displayTitle := title
		if title == "" {
			displayTitle = chatTitlePreview(text, len(references) > 0)
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO chats (id,project_id,title,config,image_digest,harness_version,execution,status,status_reason,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'stopped','Not started',?,?)`, chatID, projectID, displayTitle, config, imageDigest, harnessVersion, selectionJSON(&execution), stamp, stamp)
		if err != nil {
			return err
		}
		if title == "" {
			if _, err = tx.ExecContext(ctx, "INSERT INTO chat_title_previews(chat_id) VALUES(?)", chatID); err != nil {
				return err
			}
		}
		if image.Prepare {
			discover := image.Choice == ImageDevcontainer || (image.Choice == "" && image.Discover)
			if _, err = tx.ExecContext(ctx, "INSERT INTO chat_preparation(chat_id,image) VALUES(?,CASE WHEN ? THEN NULL ELSE ? END)", chatID, discover, imageDigest); err != nil {
				return err
			}
		}
		if err := s.snapshotEnvironment(ctx, tx, projectID, chatID, environment); err != nil {
			return err
		}
		if requestID != "" {
			if err := validateReferences(ctx, tx, snapshot, "", text, references); err != nil {
				return err
			}
			if _, err := reserveAttachments(ctx, tx, projectID, chatID, "", attachments); err != nil {
				return err
			}
			encodedAttachments, _ := json.Marshal(append([]string{}, attachments...))
			if _, err := tx.ExecContext(ctx, "INSERT INTO chat_requests(project_id,request_id,chat_id,title,text,attachments,selection,branches,context_references) VALUES (?,?,?,?,?,?,?,?,?)", projectID, requestID, chatID, title, text, string(encodedAttachments), selectionJSON(selection), branchesJSON(branches), ReferencesJSON(references)); err != nil {
				return err
			}
		}
		return addActivity(ctx, tx, chatID, id(), "status", json.RawMessage(`{"status":"stopped","reason":"Not started"}`))
	})
	if err != nil {
		return Chat{}, err
	}
	return s.Chat(ctx, chatID)
}

func (s *Store) Chat(ctx context.Context, chatID string) (Chat, error) {
	var c Chat
	var config, execution string
	// Read the row and starting commits in one snapshot.
	err := s.write(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `SELECT id,(SELECT public_id FROM chat_public_ids WHERE chat_id=chats.id),project_id,title,config,image_digest,harness_version,coalesce(container_id,''),coalesce(session_id,''),status,status_reason,coalesce(active_message_id,''),created_at,updated_at,pinned_at,archived,organization_revision,coalesce(folder_id,''),execution,coalesce((SELECT max(sequence) FROM activity WHERE chat_id=chats.id AND kind IN ('model.choice','message.accepted')),0),coalesce((SELECT max(sequence) FROM activity WHERE chat_id=chats.id AND kind NOT IN ('organization','model.choice')),0),coalesce((SELECT revision FROM chat_read_state WHERE chat_id=chats.id),0) FROM chats WHERE id=? OR id=(SELECT chat_id FROM chat_public_ids WHERE public_id=?)`, chatID, chatID).Scan(&c.ID, &c.PublicID, &c.ProjectID, &c.Title, &config, &c.ImageDigest, &c.HarnessVersion, &c.ContainerID, &c.SessionID, &c.Status, &c.StatusReason, &c.ActiveMessageID, &c.CreatedAt, &c.UpdatedAt, &c.PinnedAt, &c.Archived, &c.OrganizationRevision, &c.FolderID, &execution, &c.ExecutionRevision, &c.ActivityRevision, &c.LastViewedRevision)
		if err != nil {
			return found(err)
		}
		_ = json.Unmarshal([]byte(execution), &c.Execution)
		if err := json.Unmarshal([]byte(config), &c.Configuration); err != nil {
			return err
		}
		var digest, commit string
		err = tx.QueryRowContext(ctx, "SELECT coalesce(image,''),build_commit,image IS NULL,coalesce(command,'') FROM chat_preparation LEFT JOIN chat_post_create USING(chat_id) WHERE chat_id=?", c.ID).Scan(&digest, &commit, &c.ImagePending, &c.PostCreateCommand)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if digest != "" {
			c.ImageDigest = digest
		}
		if commit != "" {
			for i := range c.Configuration.Repositories {
				r := &c.Configuration.Repositories[i]
				if r.Role == "core" {
					r.BuildCommit = commit
				}
			}
		}
		rows, err := tx.QueryContext(ctx, "SELECT repository,commit_sha FROM starting_commits WHERE chat_id=?", c.ID)
		if err != nil {
			return err
		}
		defer rows.Close()
		c.StartingCommits = map[string]string{}
		for rows.Next() {
			var repo, sha string
			if err := rows.Scan(&repo, &sha); err != nil {
				return err
			}
			c.StartingCommits[repo] = sha
		}
		return rows.Err()
	})
	return c, err
}

// Paths creates no runtime or container. Only the caller chooses which one of
// these directories to mount. Never mount the storage root into an agent.
func (s *Store) Paths(ctx context.Context, chatID string) (Paths, error) {
	p, err := s.SavedPaths(ctx, chatID)
	if err != nil {
		return Paths{}, err
	}
	for _, dir := range []string{p.Workspace, p.RuntimeState, p.Logs, p.Artifacts} {
		if err := privateDir(dir); err != nil {
			return Paths{}, err
		}
	}
	return p, nil
}

// SavedPaths returns a chat's storage locations without recreating missing
// directories. Read-only callers can distinguish lost storage from an empty folder.
func (s *Store) SavedPaths(ctx context.Context, chatID string) (Paths, error) {
	c, err := s.Chat(ctx, chatID)
	if err != nil {
		return Paths{}, err
	}
	chatID = c.ID
	// IDs are generated internally, but validate before joining any path.
	if filepath.Base(chatID) != chatID || chatID == "." || chatID == ".." || strings.ContainsAny(chatID, "/\\") {
		return Paths{}, ErrInvalid
	}
	p := Paths{filepath.Join(s.root, "workspaces", chatID), filepath.Join(s.root, "runtime-state", chatID), filepath.Join(s.root, "logs", chatID), filepath.Join(s.root, "artifacts", chatID)}
	return p, nil
}

// BindRuntime records the container and OpenCode session once. The session may
// be empty until OpenCode starts, so provisioning can save the container first.
// An identical retry succeeds; replacing either identity needs an explicit policy.
func (s *Store) BindRuntime(ctx context.Context, chatID, containerID, sessionID string) error {
	if containerID == "" {
		return ErrInvalid
	}
	return s.write(ctx, func(tx *sql.Tx) error {
		var container, session string
		if err := tx.QueryRowContext(ctx, "SELECT coalesce(container_id,''),coalesce(session_id,'') FROM chats WHERE id=?", chatID).Scan(&container, &session); err != nil {
			return found(err)
		}
		if (container != "" && container != containerID) || (session != "" && sessionID != "" && session != sessionID) {
			return ErrConflict
		}
		if sessionID == "" {
			sessionID = session
		}
		_, err := tx.ExecContext(ctx, "UPDATE chats SET container_id=?,session_id=? WHERE id=?", containerID, sessionID, chatID)
		return err
	})
}

// RecordStartingCommit is called after resolving checkout, not from a branch
// name. Extra repositories may be resolved later. A starting commit cannot move.
func (s *Store) RecordStartingCommit(ctx context.Context, chatID, repository, sha string) error {
	if !hexHash(sha, 40) && !hexHash(sha, 64) {
		return ErrInvalid
	}
	return s.write(ctx, func(tx *sql.Tx) error {
		var config string
		if err := tx.QueryRowContext(ctx, "SELECT config FROM chats WHERE id=?", chatID).Scan(&config); err != nil {
			return found(err)
		}
		var c Configuration
		if err := json.Unmarshal([]byte(config), &c); err != nil {
			return err
		}
		exists := false
		for _, r := range c.Repositories {
			if r.Name == repository {
				exists = true
			}
		}
		if !exists {
			return ErrInvalid
		}
		var existing string
		err := tx.QueryRowContext(ctx, "SELECT commit_sha FROM starting_commits WHERE chat_id=? AND repository=?", chatID, repository).Scan(&existing)
		if err == nil {
			if existing != sha {
				return ErrConflict
			}
			return nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO starting_commits VALUES (?,?,?)", chatID, repository, sha)
		return err
	})
}

func hexHash(value string, length int) bool {
	if len(value) != length {
		return false
	}
	for _, c := range value {
		if !strings.ContainsRune("0123456789abcdef", c) {
			return false
		}
	}
	return true
}

func branchesJSON(branches map[string]string) string {
	if len(branches) == 0 {
		return "{}"
	}
	data, _ := json.Marshal(branches)
	return string(data)
}
