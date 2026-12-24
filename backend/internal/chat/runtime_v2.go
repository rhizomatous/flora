package chat

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type object = map[string]any

// callV2 translates server responses at the boundary. Saved messages, usage,
// activity and recovery use the same representation across machine versions.
func (c *runtime) callV2(ctx context.Context, method, path string, in, out any) error {
	var result any
	switch {
	case path == "/global/health":
		var info struct{ Version string }
		if err := c.raw(ctx, method, "/api/info", nil, &info); err != nil {
			return err
		}
		result = object{"healthy": info.Version == "2.5.1", "version": info.Version}
	case path == "/config":
		var docs []struct {
			Info struct {
				Model      struct{ ProviderID, Model string }
				Compaction struct {
					Buffer *int64
					Auto   *bool
				}
			}
		}
		if err := c.raw(ctx, method, "/api/config", nil, &docs); err != nil {
			return err
		}
		var model string
		var buffer *int64
		var auto *bool
		for _, doc := range docs {
			if m := doc.Info.Model; m.ProviderID != "" {
				model = m.ProviderID + "/" + m.Model
			}
			if b := doc.Info.Compaction.Buffer; b != nil {
				buffer = b
			}
			if a := doc.Info.Compaction.Auto; a != nil {
				auto = a
			}
		}
		result = object{"model": model, "compaction": object{"reserved": buffer, "auto": auto}}
	case path == "/provider" || path == "/command":
		route := "/api/command"
		if path == "/provider" {
			route = "/api/model"
		}
		var raw json.RawMessage
		for {
			if err := c.raw(ctx, method, route, nil, &raw); err != nil {
				return err
			}
			if route != "/api/model" || provisioning.ModelSnapshotReady(raw, "") {
				break
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(100 * time.Millisecond):
			}
		}
		data, err := provisioning.MetadataV2(route, "", raw)
		if err != nil {
			return err
		}
		return json.Unmarshal(data, out)
	case path == "/session/status":
		var active struct {
			Data map[string]struct{ Type string }
		}
		if err := c.raw(ctx, method, "/api/session/active", nil, &active); err != nil {
			return err
		}
		if active.Data == nil {
			return errors.New("missing execution state")
		}
		statuses := object{}
		for id := range active.Data {
			statuses[id] = object{"type": "busy"}
		}
		result = statuses
	case path == "/mcp":
		var servers struct {
			Data []struct {
				Name   string
				Status json.RawMessage
			}
		}
		if err := c.raw(ctx, method, "/api/mcp", nil, &servers); err != nil {
			return err
		}
		statuses := object{}
		for _, s := range servers.Data {
			statuses[s.Name] = s.Status
		}
		result = statuses
	case strings.HasSuffix(path, "/children"):
		id := strings.TrimSuffix(strings.TrimPrefix(path, "/session/"), "/children")
		children, err := c.pages(ctx, "/api/session", "parentID="+url.QueryEscape(id))
		if err != nil {
			return err
		}
		result = children
	case strings.HasSuffix(path, "/message"):
		id := strings.TrimSuffix(strings.TrimPrefix(path, "/session/"), "/message")
		rows, err := c.pages(ctx, "/api"+path, "order=asc")
		if err != nil {
			return err
		}
		history, err := historyV2(id, rows)
		if err != nil {
			return err
		}
		result = history
	default:
		if out == nil {
			return c.raw(ctx, method, "/api"+path, in, nil)
		}
		return c.raw(ctx, method, "/api"+path, in, &struct{ Data any }{out})
	}
	raw, err := json.Marshal(result)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, out)
}

// A nonempty last page also has a cursor. Follow it to the empty page so a
// short first page never looks like a complete saved transcript.
func (c *runtime) pages(ctx context.Context, path, query string) ([]json.RawMessage, error) {
	rows := []json.RawMessage{}
	cursor := ""
	for {
		var page struct {
			Data   []json.RawMessage
			Cursor struct{ Next string }
		}
		if err := c.raw(ctx, "GET", path+"?limit=200&"+query, nil, &page); err != nil {
			return nil, err
		}
		if page.Data == nil {
			return nil, errors.New("incomplete runtime page")
		}
		rows = append(rows, page.Data...)
		if len(page.Data) == 0 || page.Cursor.Next == "" {
			return rows, nil
		}
		if page.Cursor.Next == cursor {
			return nil, errors.New("repeated runtime cursor")
		}
		cursor = page.Cursor.Next
		query = "cursor=" + url.QueryEscape(cursor)
	}
}

func (c *runtime) promptQueued(ctx context.Context, session, promptID string) (bool, error) {
	var inbox struct{ Data []struct{ ID, Type string } }
	if err := c.raw(ctx, "GET", "/api"+sessionPath(session)+"/inbox", nil, &inbox); err != nil {
		return false, err
	}
	for _, item := range inbox.Data {
		if item.Type == "user" && item.ID == promptID {
			return true, nil
		}
	}
	return false, nil
}

// Prompt and command acknowledge enqueueing only. Wait for execution and
// background subagents before the caller checks the saved terminal snapshot.
func (c *runtime) submitV2(ctx context.Context, id string, e storage.Execution, message storage.Message, parts []map[string]string) error {
	path := "/api" + sessionPath(id)
	model := object{"providerID": e.Provider, "id": e.Model}
	if e.Variant != "" {
		model["variant"] = e.Variant
	}
	if err := c.raw(ctx, "POST", path+"/model", object{"model": model}, nil); err != nil {
		return err
	}
	text := ""
	files := []object{}
	body := object{}
	route := "/prompt"
	cmd := storage.MessageCommand(message)
	if cmd != nil {
		route = "/command"
		body["name"] = cmd.Name
		text = cmd.Arguments
	} else {
		body["id"] = message.PromptID()
	}
	for _, p := range parts {
		if p["type"] == "file" {
			files = append(files, object{"uri": p["url"], "name": p["filename"]})
			continue
		}
		if cmd != nil {
			text += "\n\n"
		}
		text += p["text"]
	}
	body["text"] = text
	body["files"] = files
	if err := c.raw(ctx, "POST", path+route, body, nil); err != nil {
		return err
	}
	if err := c.waitV2(ctx, id); err != nil {
		// A rejection from the wait endpoint cannot undo an accepted prompt.
		return errors.New("could not confirm completion of the accepted request")
	}
	return nil
}

func (c *runtime) waitV2(ctx context.Context, id string) error {
	for {
		if err := c.raw(ctx, "POST", "/api/experimental"+sessionPath(id)+"/wait", nil, nil); err != nil {
			return err
		}
		var statuses map[string]any
		if err := c.call(ctx, "GET", "/session/status", nil, &statuses); err != nil {
			return err
		}
		if len(statuses) == 0 {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
}

func (c *runtime) interruptV2(ctx context.Context, id string) error {
	var active map[string]any
	if err := c.call(ctx, "GET", "/session/status", nil, &active); err != nil {
		return err
	}
	// A machine belongs to one chat. Background sessions may outlive the parent.
	active[id] = true
	for session := range active {
		if err := c.raw(ctx, "POST", "/api"+sessionPath(session)+"/interrupt", nil, nil); err != nil {
			return err
		}
	}
	if err := c.waitV2(ctx, id); err != nil {
		return err
	}
	return c.raw(ctx, "POST", "/api/location/reload", nil, nil)
}

type v2Form struct {
	ID, SessionID string
	Metadata      struct{ Kind string }
	Fields        []struct {
		Key, Type, Title, Description string
		Custom                        *bool
		Options                       []struct {
			Label       string `json:"label"`
			Description string `json:"description"`
		}
	}
}

func (f v2Form) question() (Question, error) {
	q := Question{ID: f.ID, SessionID: f.SessionID}
	if len(f.Fields) == 0 {
		return q, errors.New("empty question")
	}
	for i, field := range f.Fields {
		if field.Key != "q"+strconv.Itoa(i) || (field.Type != "multiselect" && field.Type != "string") {
			return q, errors.New("invalid question field")
		}
		q.Questions = append(q.Questions, questionField{Question: field.Description, Header: field.Title, Custom: field.Custom, Multiple: field.Type == "multiselect", Options: field.Options})
	}
	return q, nil
}
