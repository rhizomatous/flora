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
//go:embed builder/Dockerfile image/Dockerfile image/cli/main.go image/entrypoint.sh image/instructions.txt image/opencode.json image/flora/bashrc image/flora/install.sh image/flora/devcontainer-feature.json
var files embed.FS

func BuildContext() (io.Reader, error)   { return contextArchive("image") }
func BuilderContext() (io.Reader, error) { return contextArchive("builder") }

func contextArchive(dir string) (io.Reader, error) {
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	root, err := fs.Sub(files, dir)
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
