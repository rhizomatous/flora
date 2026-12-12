// Package testrepo creates a GitHub-style archive for Docker integration tests.
package testrepo

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"io"
)

// Archive includes a Dockerfile, a build input outside .devcontainer and a
// local Feature. The image-only fixture ignores these extra files.
func Archive(config string) func() (io.ReadCloser, error) {
	return func() (io.ReadCloser, error) {
		var buf bytes.Buffer
		gz := gzip.NewWriter(&buf)
		tw := tar.NewWriter(gz)
		for name, content := range map[string]string{
			".devcontainer/devcontainer.json": config,
			".devcontainer/Dockerfile": `FROM mcr.microsoft.com/devcontainers/typescript-node:22-bookworm@sha256:1496646b51a0aef4e76367a6bd5607a2b2bfeadfdd92026b9f2ec691bc0d25d9
COPY message /opt/message
`,
			"message": "repo-tool-ok",
			".devcontainer/tool/devcontainer-feature.json": `{"id":"tool","name":"Test CLI","version":"1.0.0"}`,
			".devcontainer/tool/install.sh": `#!/bin/sh
set -eu
printf '%s\n' '#!/bin/sh' 'cat /opt/message' > /usr/local/bin/repo-tool
chmod +x /usr/local/bin/repo-tool
`,
		} {
			if err := tw.WriteHeader(&tar.Header{Name: "example-core-abc/" + name, Mode: 0755, Size: int64(len(content))}); err != nil {
				return nil, err
			}
			if _, err := io.WriteString(tw, content); err != nil {
				return nil, err
			}
		}
		if err := tw.Close(); err != nil {
			return nil, err
		}
		if err := gz.Close(); err != nil {
			return nil, err
		}
		return io.NopCloser(&buf), nil
	}
}
