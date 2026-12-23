package storage

import "encoding/json"

// RuntimeMessage reads the fields Flora indexes from a redacted OpenCode message.
// The saved payload also retains native tool inputs, output and model metadata.
type RuntimeMessage struct {
	ID, SessionID, ParentID, Type, Text, Finish, Status, Summary, Outcome string
	Model                                                                 struct{ ProviderID, ID, Variant string }
	Time                                                                  struct{ Created, Completed int64 }
	Error, Tokens, Cost                                                   json.RawMessage
	Files                                                                 []struct{ Name, Mime, Data string }
	Content                                                               []struct {
		ID, Type, Name, Text string
		Time                 struct{ Created, Completed int64 }
		State                struct {
			Status   string
			Metadata struct{ SessionID string }
		}
	}
}
