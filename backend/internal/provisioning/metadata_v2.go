package provisioning

import (
	"encoding/json"
	"slices"
)

// MetadataV2 projects the public fields used by both disposable discovery and
// running machines. Never forward model settings, which can contain API keys.
func MetadataV2(route, provider string, raw []byte) (json.RawMessage, error) {
	if route == "/api/command" {
		var list struct {
			Data []struct{ Name, Description string }
		}
		if err := json.Unmarshal(raw, &list); err != nil {
			return nil, err
		}
		// Goal and automation manage autonomous work outside Flora's accepted turn.
		items := []map[string]string{}
		for _, cmd := range list.Data {
			if cmd.Name == "goal" || cmd.Name == "automation" {
				continue
			}
			items = append(items, map[string]string{"name": cmd.Name, "description": cmd.Description, "source": "command"})
		}
		return json.Marshal(items)
	}
	var list struct {
		Data []struct {
			ID, ProviderID, Name, Status, Type string
			Enabled                            bool
			Limit                              struct{ Context, Input, Output int64 }
			Cost                               []struct{ Input, Output *float64 }
			Variants                           []struct{ ID string }
			Capabilities                       struct {
				Tools bool
				Input []string
			}
		}
	}
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, err
	}
	providers := map[string]map[string]any{}
	for _, m := range list.Data {
		if !m.Enabled || m.Type != "chat" || (provider != "" && m.ProviderID != provider) {
			continue
		}
		if providers[m.ProviderID] == nil {
			providers[m.ProviderID] = map[string]any{}
		}
		variants := map[string]any{}
		for _, v := range m.Variants {
			variants[v.ID] = struct{}{}
		}
		input := map[string]bool{"image": slices.Contains(m.Capabilities.Input, "image"), "pdf": slices.Contains(m.Capabilities.Input, "pdf")}
		model := map[string]any{"name": m.Name, "status": m.Status, "limit": m.Limit, "variants": variants, "capabilities": map[string]any{"toolcall": m.Capabilities.Tools, "input": input}}
		if len(m.Cost) > 0 {
			model["cost"] = m.Cost[0]
		}
		providers[m.ProviderID][m.ID] = model
	}
	all := []any{}
	connected := []string{}
	for id, models := range providers {
		connected = append(connected, id)
		all = append(all, map[string]any{"id": id, "models": models})
	}
	return json.Marshal(map[string]any{"all": all, "connected": connected})
}

// OpenCode can report free models before the configured provider is ready.
func ModelSnapshotReady(raw []byte, provider string) bool {
	var list struct {
		Data []struct {
			ProviderID string
			Enabled    bool
		}
	}
	if json.Unmarshal(raw, &list) != nil {
		return false
	}
	for _, model := range list.Data {
		if model.Enabled && (model.ProviderID == provider || provider == "" && slices.Contains([]string{"anthropic", "google", "openai"}, model.ProviderID)) {
			return true
		}
	}
	return false
}
