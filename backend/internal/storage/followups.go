package storage

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

type browserZoneKey struct{}

// WithBrowserZone marks a turn submitted through the authenticated chat API.
// Background work never inherits the browser's scheduling authority.
func WithBrowserZone(ctx context.Context, zone string) context.Context {
	if zone == "" || zone == "Local" {
		zone = "UTC"
	}
	if _, err := time.LoadLocation(zone); err != nil {
		zone = "UTC"
	}
	return context.WithValue(ctx, browserZoneKey{}, zone)
}

type FollowUpRequest struct {
	Delay        string `json:"delay"`
	At           string `json:"at"`
	TimeZone     string `json:"timeZone"`
	Instructions string `json:"instructions"`
}

func (in FollowUpRequest) due(now time.Time) (time.Time, error) {
	zone, err := time.LoadLocation(in.TimeZone)
	if err != nil || in.TimeZone == "" || in.TimeZone == "Local" || (in.Delay == "") == (in.At == "") {
		return time.Time{}, ErrInvalid
	}
	if in.Delay != "" {
		d, err := time.ParseDuration(in.Delay)
		if err != nil || d < time.Second {
			return time.Time{}, ErrInvalid
		}
		return now.Add(d), nil
	}
	// Local input uses the browser zone. Check both sides of an offset
	// change so an ambiguous wall time needs an explicit offset.
	const wall = "2006-01-02T15:04"
	if local, err := time.ParseInLocation(wall, in.At, zone); err == nil {
		if local.Format(wall) != in.At || !local.After(now) {
			return time.Time{}, ErrInvalid
		}
		_, offset := local.Zone()
		for _, delta := range []time.Duration{-24 * time.Hour, 24 * time.Hour} {
			_, other := local.Add(delta).Zone()
			if other != offset && local.Add(time.Duration(offset-other)*time.Second).Format(wall) == in.At {
				return time.Time{}, ErrInvalid
			}
		}
		return local, nil
	}
	at, err := time.Parse(time.RFC3339, in.At)
	if err != nil || !at.After(now) {
		return time.Time{}, ErrInvalid
	}
	_, given := at.Zone()
	_, expected := at.In(zone).Zone()
	if given != expected {
		return time.Time{}, ErrInvalid
	}
	return at, nil
}

// ScheduleFollowUp binds the request to the credential's active browser turn.
// Deduplicate identical requests within a turn, including after cancellation.
func (s *Store) ScheduleFollowUp(ctx context.Context, chatID string, in FollowUpRequest, now time.Time) (Automation, error) {
	var a Automation
	err := s.write(ctx, func(tx *sql.Tx) error {
		var source, project, zone string
		err := tx.QueryRowContext(ctx, `SELECT m.id,c.project_id,json_extract(m.payload,'$.browserZone')
 FROM chats c JOIN messages m ON c.active_message_id=m.id AND m.chat_id=c.id
 WHERE c.id=? AND c.status='working' AND m.role='user' AND json_extract(m.payload,'$.browserZone') IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM automation_runs WHERE message_id=m.id)`, chatID).Scan(&source, &project, &zone)
		if err != nil {
			return found(err)
		}
		raw, _ := json.Marshal(in)
		hash := sha256.Sum256(raw)
		a, err = scanAutomation(tx.QueryRowContext(ctx, automationSelect+" WHERE id=(SELECT automation_id FROM followups WHERE source_message_id=? AND request_hash=?)", source, hash[:]))
		if err == nil {
			if !a.Enabled {
				return ErrConflict
			}
			return nil
		}
		if !errors.Is(err, ErrNotFound) {
			return err
		}
		if in.TimeZone == "" {
			in.TimeZone = zone
		}
		due, err := in.due(now)
		if err != nil {
			return err
		}
		prefs, err := readPreferences(ctx, tx)
		if err != nil {
			return err
		}
		if strings.TrimSpace(in.Instructions) == "" || len(in.Instructions) > prefs.MessageBytes {
			return ErrInvalid
		}
		a = Automation{ID: id(), ChatID: chatID, ProjectID: project, SourceMessageID: source, Enabled: true, Revision: 1, NextRun: due.UTC().Format(time.RFC3339Nano),
			AutomationConfig: AutomationConfig{Name: "Follow-up", Mode: "same", Frequency: "once", TimeZone: in.TimeZone, Instructions: in.Instructions}}
		config, _ := json.Marshal(a.AutomationConfig)
		if _, err = tx.ExecContext(ctx, "INSERT INTO automations(id,project_id,config,enabled,next_run,chat_id) VALUES(?,?,?,1,?,?)", a.ID, project, string(config), a.NextRun, chatID); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "INSERT INTO followups(automation_id,source_message_id,request_hash) VALUES(?,?,?)", a.ID, source, hash[:]); err != nil {
			return err
		}
		return addActivity(ctx, tx, chatID, id(), "followup", json.RawMessage("{}"))
	})
	return a, err
}

// EditFollowUp races the scheduler using the revision observed by the browser.
// A missed run can be rescheduled only while it is still the most recent claim.
func (s *Store) EditFollowUp(ctx context.Context, key string, revision int, cancel bool, at, zone string, now time.Time) (Automation, error) {
	err := s.write(ctx, func(tx *sql.Tx) error {
		a, err := scanAutomation(tx.QueryRowContext(ctx, automationSelect+" WHERE id=? AND id IN (SELECT automation_id FROM followups)", key))
		if err != nil {
			return err
		}
		if a.Revision != revision {
			return ErrStale
		}
		if !a.Enabled {
			// A claim saves its current revision and advances the schedule by one.
			var missed bool
			if err := tx.QueryRowContext(ctx, "SELECT coalesce((SELECT status='missed' FROM automation_runs WHERE automation_id=? AND revision=? ORDER BY rowid DESC LIMIT 1),0)", key, revision-1).Scan(&missed); err != nil {
				return err
			}
			if !missed || cancel {
				return ErrStale
			}
		}
		if !cancel {
			due, err := (FollowUpRequest{At: at, TimeZone: zone}).due(now)
			if err != nil {
				return err
			}
			a.NextRun = due.UTC().Format(time.RFC3339Nano)
			a.TimeZone = zone
		}
		config, _ := json.Marshal(a.AutomationConfig)
		if _, err = tx.ExecContext(ctx, "UPDATE automations SET next_run=?,enabled=?,config=?,revision=revision+1 WHERE id=?", a.NextRun, !cancel, string(config), key); err != nil {
			return err
		}
		return addActivity(ctx, tx, a.ChatID, id(), "followup", json.RawMessage("{}"))
	})
	if err != nil {
		return Automation{}, err
	}
	return s.Automation(ctx, key)
}
