package projects

import (
	"context"
	"encoding/base64"
	"errors"
	"net/url"
)

// Devcontainer reads the preferred file at the chat's effective branch. Only
// a missing path permits trying the root file. Never follow a download URL.
func (s *Service) Devcontainer(ctx context.Context, repo, branch string) ([]byte, error) {
	name, err := repository(repo)
	if err != nil || !validBranch(branch) {
		return nil, invalid("Invalid repository or branch for devcontainer discovery.")
	}
	for _, path := range []string{".devcontainer/devcontainer.json", ".devcontainer.json"} {
		var file struct {
			Type, Encoding, Content string
		}
		endpoint := "/contents/" + path + "?ref=" + url.QueryEscape(branch)
		err := s.githubGet(ctx, name, endpoint, false, &file)
		if errors.Is(err, errRepositoryNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if file.Type != "file" || file.Encoding != "base64" {
			return nil, nil
		}
		content, err := base64.StdEncoding.DecodeString(file.Content)
		if err != nil {
			return nil, invalid("GitHub returned invalid devcontainer content.")
		}
		return content, nil
	}
	return nil, nil
}
