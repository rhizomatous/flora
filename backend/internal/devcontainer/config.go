// Package devcontainer selects trusted repository snapshots for the CLI builder.
package devcontainer

import (
	"bytes"
	"encoding/json"
	"errors"
	"unicode/utf8"

	"github.com/tailscale/hujson"
)

// The CLI interprets images, Dockerfiles, Features and their options. Flora
// owns container startup. Do not delegate Compose or arbitrary Docker command
// line switches to the helper, which can access the installation daemon.
func checkConfig(data []byte) error {
	// Standardize edits comments in place. Keep the original archive digest intact.
	raw, err := hujson.Standardize(bytes.Clone(data))
	var config struct {
		Image      string          `json:"image"`
		Dockerfile string          `json:"dockerFile"`
		Compose    json.RawMessage `json:"dockerComposeFile"`
		Build      *struct {
			Dockerfile string          `json:"dockerfile"`
			Options    json.RawMessage `json:"options"`
		} `json:"build"`
	}
	if err != nil || !utf8.Valid(data) || json.Unmarshal(raw, &config) != nil {
		return errors.New("Invalid devcontainer configuration.")
	}
	if config.Compose != nil || (config.Build != nil && config.Build.Options != nil) {
		return errors.New("Flora does not support Docker Compose or build.options in devcontainers.")
	}
	if config.Image == "" && config.Dockerfile == "" && (config.Build == nil || config.Build.Dockerfile == "") {
		return errors.New("The devcontainer needs an image or Dockerfile.")
	}
	return nil
}
