package devcontainer

import (
	"context"
	"strings"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

func TestCLIConfigs(t *testing.T) {
	for _, file := range []string{
		`{ // editor comment
		 "image":"debian:bookworm", "features":{"ghcr.io/devcontainers/features/python:1":{"version":"3.12"}}, }`,
		`{"build":{"dockerfile":"Dockerfile","args":{"VAR":"value"},"context":".."},"features":{"./tool":{}}}`,
		`{"dockerFile":"Dockerfile"}`,
	} {
		data := []byte(file)
		if err := checkConfig(data); err != nil {
			t.Fatal(err)
		}
		if string(data) != file {
			t.Fatal("validation changed the bytes used to verify the archive")
		}
	}
	for _, file := range []string{"", "{\"image\":\"\xff\"}", "null", "[]", "{}", `{"image":"ubuntu"} garbage`, `{"dockerComposeFile":"docker-compose.yml"}`, `{"build":{"dockerfile":"Dockerfile","options":["--push"]}}`} {
		if err := checkConfig([]byte(file)); err == nil {
			t.Errorf("accepted %s", file)
		}
	}
}

func TestResolveRequiresOneTrustedCore(t *testing.T) {
	core := storage.Repository{Name: "org/app", URL: "https://github.com/org/app.git", Role: "core", BaseBranch: "main"}
	extra := storage.Repository{Name: "org/lib", Role: "extra"}
	other := core
	other.URL = "https://github.com/another/app.git"
	reads := 0
	r := Resolver{
		Trusted: map[string]bool{"org/app@main": true},
		Head: func(_ context.Context, repo, branch string) (string, error) {
			reads++
			if repo != core.Name || branch != "main" {
				t.Fatal(repo, branch)
			}
			return strings.Repeat("a", 40), nil
		},
		Read: func(context.Context, string, string) ([]byte, error) { return nil, nil },
	}
	for _, repos := range [][]storage.Repository{{extra, core}, {extra}, {core, core}, {other}, nil} {
		if got, err := r.Resolve(t.Context(), repos, nil); err != nil || got != (Image{}) {
			t.Fatal(got, err)
		}
	}
	for _, branch := range []string{"Main", "main/fork", "other"} {
		if got, err := r.Resolve(t.Context(), []storage.Repository{core}, map[string]string{core.Name: branch}); err != nil || got != (Image{}) {
			t.Fatal(got, err)
		}
	}
	if reads != 1 {
		t.Fatal("unexpected discovery requests", reads)
	}
}
