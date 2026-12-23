package storage

import "encoding/json"

type Command struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

func MessageCommand(m Message) *Command {
	var payload struct {
		Command *Command `json:"command"`
	}
	_ = json.Unmarshal(m.Payload, &payload)
	return payload.Command
}
