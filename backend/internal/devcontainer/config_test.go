package devcontainer

import (
	"context"
	"strings"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestBase(t *testing.T) {
	for _, pinned := range images {
		tag, _, _ := strings.Cut(pinned, "@")
		for _, ref := range []string{pinned, tag} {
			file := `{
				// editor metadata
				"name":"test", "$schema":"https://example.org/schema",
				"customizations":{"vscode":{"extensions":[]}},
				"image":"` + ref + `",
			}`
			if got := Base([]byte(file)); got != pinned {
				t.Errorf("got %q for %s", got, ref)
			}
		}
	}
	for _, file := range []string{
		"", "null", "[]", `{"image":"ubuntu:24.04"} garbage`, `{"image":42}`,
		`{"image":"ubuntu:24.04","\u0069mage":"ubuntu:24.04"}`,
		`{"image":"other.example/ubuntu:24.04"}`,
		`{"image":"ubuntu:24.04@sha256:` + strings.Repeat("f", 64) + `"}`,
		`{"image":"ubuntu:24.04","features":{}}`,
		`{"image":"ubuntu:24.04","initializeCommand":"sh"}`,
		`{"image":"ubuntu:24.04","mounts":["source=/"]}`,
		`{"image":"ubuntu:24.04","build":{"dockerfile":"Dockerfile"}}`,
		`{"dockerComposeFile":"docker-compose.yml"}`,
	} {
		if got := Base([]byte(file)); got != "" {
			t.Errorf("accepted %s", file)
		}
	}
}

func TestResolveOnlyUnambiguousCore(t *testing.T) {
	core := storage.Repository{Name: "org/app", URL: "https://github.com/org/app.git", Role: "core", BaseBranch: "main"}
	extra := storage.Repository{Name: "org/lib", Role: "extra"}
	reads := 0
	r := Resolver{Read: func(_ context.Context, repo, branch string) ([]byte, error) {
		reads++
		if repo != core.URL || branch != "main" {
			t.Fatal(repo, branch)
		}
		return []byte(`{"image":"unsupported"}`), nil
	}}
	for _, repos := range [][]storage.Repository{{extra, core}, {extra}, {core, core}, nil} {
		if got, err := r.Resolve(context.Background(), repos, nil); err != nil || got != "" {
			t.Fatal(got, err)
		}
	}
	if reads != 1 {
		t.Fatal("expected one discovery request", reads)
	}
}
