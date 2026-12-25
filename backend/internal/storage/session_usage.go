package storage

import (
	"context"
	"database/sql"
)

// SessionUsage is OpenCode's cumulative reading for one session. Pointers
// distinguish an explicit zero from a missing counter in a partial response.
type SessionUsage struct {
	ID, ParentID, Title string
	Time                struct{ Created int64 }
	Cost                *float64
	Tokens              struct {
		Input, Output, Reasoning *float64
		Cache                    struct{ Read, Write *float64 }
	}
}

// SaveSessionUsage requires a verified root or descendant. Reject a regressing
// snapshot as a unit so a stale read cannot erase previously observed spending.
func (s *Store) SaveSessionUsage(ctx context.Context, chatID string, u SessionUsage) error {
	cost := estimatedCost(u.Cost)
	input, output, reasoning := tokenCount(u.Tokens.Input), tokenCount(u.Tokens.Output), tokenCount(u.Tokens.Reasoning)
	read, write := tokenCount(u.Tokens.Cache.Read), tokenCount(u.Tokens.Cache.Write)
	if u.ID == "" || u.Time.Created <= 0 || cost == nil || input == nil || output == nil || reasoning == nil || read == nil || write == nil {
		return ErrInvalid
	}
	return s.write(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO session_usage VALUES(?,?,?,?,?,?,?,?,?,?)
 ON CONFLICT(chat_id,session_id) DO UPDATE SET
 pending_title=min(pending_title,excluded.pending_title),
 cost_nanos=excluded.cost_nanos,input_tokens=excluded.input_tokens,
 output_tokens=excluded.output_tokens,reasoning_tokens=excluded.reasoning_tokens,
 cache_read_tokens=excluded.cache_read_tokens,cache_write_tokens=excluded.cache_write_tokens
 WHERE created_ms=excluded.created_ms AND cost_nanos<=excluded.cost_nanos
 AND input_tokens<=excluded.input_tokens AND output_tokens<=excluded.output_tokens
 AND reasoning_tokens<=excluded.reasoning_tokens AND cache_read_tokens<=excluded.cache_read_tokens
 AND cache_write_tokens<=excluded.cache_write_tokens`, chatID, u.ID, u.Time.Created, u.ParentID == "" && u.Title == "", cost, input, output, reasoning, read, write)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err == nil && n == 0 {
			return ErrInvalid
		}
		return err
	})
}

// A session includes its own calls. Report only the excess alongside those
// calls, even when detail arrives after the total. OpenCode gives no time
// or model for this remainder, so use session creation and no turn or model.
// Callers select sessions first. Subtract all their steps before filtering
// detail by time, including steps outside the requested reporting period.
const reportedUsage = `, reported_usage AS (
 SELECT m.chat_id,m.created_ms,m.provider,m.model,1 AS steps,s.cost_nanos,
        s.input_tokens,s.output_tokens,s.reasoning_tokens,s.cache_read_tokens,s.cache_write_tokens
 FROM usage_messages m JOIN usage_steps s USING(chat_id,session_id,message_id)
 UNION ALL
 SELECT chat_id,created_ms,NULL,NULL,0,cost,input,output,reasoning,reads,writes
 FROM (
   SELECT u.chat_id,u.created_ms,
     max(0,u.cost_nanos-coalesce(sum(s.cost_nanos),0)) AS cost,
     max(0,u.input_tokens-coalesce(sum(s.input_tokens),0)) AS input,
     max(0,u.output_tokens-coalesce(sum(s.output_tokens),0)) AS output,
     max(0,u.reasoning_tokens-coalesce(sum(s.reasoning_tokens),0)) AS reasoning,
     max(0,u.cache_read_tokens-coalesce(sum(s.cache_read_tokens),0)) AS reads,
     max(0,u.cache_write_tokens-coalesce(sum(s.cache_write_tokens),0)) AS writes,
     count(s.cost_nanos) AS priced
   FROM sessions u LEFT JOIN usage_steps s USING(chat_id,session_id)
   GROUP BY u.chat_id,u.session_id
 ) WHERE cost+input+output+reasoning+reads+writes>0 OR priced=0
) `
