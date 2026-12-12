// Package agent supplies the same build inputs to Flora and release builds.
package agent

import (
	"archive/tar"
	"bytes"
	"embed"
	"io"
	"io/fs"
)

// Keep the build context independent of the server's working directory.
//
//go:embed image/Dockerfile image/entrypoint.sh image/instructions.txt image/opencode.json image/flora/install.sh image/flora/devcontainer-feature.json
var files embed.FS

func BuildContext() (io.Reader, error) {
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	root, err := fs.Sub(files, "image")
	if err != nil {
		return nil, err
	}
	if err := tw.AddFS(root); err != nil {
		return nil, err
	}
	if err := tw.Close(); err != nil {
		return nil, err
	}
	return &buf, nil
}
