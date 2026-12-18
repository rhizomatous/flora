// Package devcontainer selects trusted repository snapshots for the CLI builder.
package devcontainer

import (
	"bytes"
	"encoding/json"
	"errors"
	"unicode/utf8"

	"github.com/distribution/reference"
	"github.com/tailscale/hujson"
)

// The CLI interprets images, Dockerfiles, Features and their options. Flora
// owns container startup. Do not delegate Compose or arbitrary Docker command
// line switches to the helper, which can access the installation daemon.
func checkConfig(data []byte) (reference.Named, string, error) {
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
		return nil, "", errors.New("Invalid devcontainer configuration.")
	}
	if config.Compose != nil || (config.Build != nil && config.Build.Options != nil) {
		return nil, "", errors.New("Flora does not support Docker Compose or build.options in devcontainers.")
	}
	if config.Image == "" && config.Dockerfile == "" && (config.Build == nil || config.Build.Dockerfile == "") {
		return nil, "", errors.New("The devcontainer needs an image or Dockerfile.")
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, "", errors.New("Invalid devcontainer configuration.")
	}
	command, err := postCreateCommand(fields["postCreateCommand"])
	if err != nil {
		return nil, "", err
	}
	return standaloneImage(fields), command, nil
}

// A Dockerfile can read its build context and Features can read lockfiles
// or local tools. Only share a literal image with known, self-contained
// settings. Match field names exactly as the CLI does.
func standaloneImage(fields map[string]json.RawMessage) reference.Named {
	for key := range fields {
		switch key {
		case "image", "name", "$schema", "customizations", "remoteUser", "containerUser",
			"forwardPorts", "portsAttributes", "postCreateCommand", "postStartCommand":
		case "features":
			var features map[string]json.RawMessage
			if json.Unmarshal(fields[key], &features) != nil || features == nil || len(features) > 0 {
				return nil
			}
		default:
			return nil
		}
	}
	var name string
	if json.Unmarshal(fields["image"], &name) != nil {
		return nil
	}
	image, err := reference.ParseNormalizedNamed(name)
	if err != nil {
		// The CLI can expand variables in image names.
		return nil
	}
	return image
}
