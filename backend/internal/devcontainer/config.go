// Package devcontainer recognizes image-only development environments.
package devcontainer

import (
	"strings"
	"unicode/utf8"

	"github.com/tailscale/hujson"
)

// The agent receives chat credentials. A repository may select a known base,
// but cannot supply a registry reference, Dockerfile, or runtime options.
var images = []string{
	"mcr.microsoft.com/devcontainers/typescript-node:22-bookworm@sha256:1496646b51a0aef4e76367a6bd5607a2b2bfeadfdd92026b9f2ec691bc0d25d9",
	"ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391",
}

// Base returns an empty string for invalid or unsupported JSONC. Ignoring a
// feature or lifecycle command would silently create an incomplete environment.
func Base(data []byte) string {
	if !utf8.Valid(data) {
		return ""
	}
	value, err := hujson.Parse(data)
	if err != nil {
		return ""
	}
	obj, ok := value.Value.(*hujson.Object)
	if !ok {
		return ""
	}
	seen := map[string]bool{}
	var image string
	for _, member := range obj.Members {
		key := member.Name.Value.(hujson.Literal).String()
		if seen[key] {
			return ""
		}
		seen[key] = true
		switch key {
		case "name", "$schema", "customizations":
		case "image":
			literal, ok := member.Value.Value.(hujson.Literal)
			if !ok || literal.Kind() != '"' {
				return ""
			}
			image = literal.String()
		default:
			return ""
		}
	}
	for _, pinned := range images {
		tag, _, _ := strings.Cut(pinned, "@")
		if image == tag || image == pinned {
			return pinned
		}
	}
	return ""
}
