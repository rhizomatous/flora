package devcontainer

import (
	"context"
	"io"
	"strings"
	"testing"
	"testing/synctest"
	"time"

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
		if _, _, err := checkConfig(data); err != nil {
			t.Fatal(err)
		}
		if string(data) != file {
			t.Fatal("validation changed the bytes used to verify the archive")
		}
	}
	for _, file := range []string{"", "{\"image\":\"\xff\"}", "null", "[]", "{}", `{"image":"ubuntu"} garbage`, `{"dockerComposeFile":"docker-compose.yml"}`, `{"build":{"dockerfile":"Dockerfile","options":["--push"]}}`} {
		if _, _, err := checkConfig([]byte(file)); err == nil {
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

func TestAvailableOnlyReadsTrustedConfig(t *testing.T) {
	core := storage.Repository{Name: "org/app", URL: "https://github.com/org/app.git", Role: "core", BaseBranch: "main"}
	var data []byte
	r := Resolver{
		Trusted: map[string]bool{"org/app@release/v1": true},
		Head: func(_ context.Context, repo, branch string) (string, error) {
			if repo != core.Name || branch != "release/v1" {
				t.Fatalf("unexpected lookup %s@%s", repo, branch)
			}
			return "head", nil
		},
		Read: func(_ context.Context, repo, commit string) ([]byte, error) {
			if repo != core.Name || commit != "head" {
				t.Fatal(repo, commit)
			}
			return data, nil
		},
	}
	repos := []storage.Repository{core}
	branches := map[string]string{core.Name: "release/v1"}
	if ok, err := r.Available(t.Context(), repos, nil); err != nil || ok {
		t.Fatal(ok, err)
	}
	if ok, err := r.Available(t.Context(), repos, branches); err != nil || ok {
		t.Fatal(ok, err)
	}
	for _, config := range []string{`{"image":"debian"}`, "invalid"} {
		data = []byte(config)
		if ok, err := r.Available(t.Context(), repos, branches); err != nil || !ok {
			t.Fatal(ok, err)
		}
	}
}

func TestBuildTimeout(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		core := storage.Repository{Name: "org/app", URL: "https://github.com/org/app.git", Role: "core", BaseBranch: "main"}
		r := Resolver{
			Trusted: map[string]bool{"org/app@main": true},
			Head:    func(context.Context, string, string) (string, error) { return strings.Repeat("a", 40), nil },
			Read:    func(context.Context, string, string) ([]byte, error) { return []byte(`{"image":"ubuntu"}`), nil },
			Build: func(ctx context.Context, _ Source, _ func() (io.ReadCloser, error)) (string, error) {
				<-ctx.Done()
				return "", ctx.Err()
			},
		}
		start := time.Now()
		_, err := r.Resolve(t.Context(), []storage.Repository{core}, nil)
		if elapsed := time.Since(start); elapsed != 10*time.Minute || err == nil || err.Error() != "The devcontainer build timed out after 10 minutes." {
			t.Fatalf("build stopped after %s with %v", elapsed, err)
		}
	})
}

func TestImageOnlyConfig(t *testing.T) {
	for _, file := range []string{
		`{"image":"debian:bookworm"}`,
		`{"image":"ubuntu","features":{}}`,
		`{ // tools are in the base image
			"name":"App","image":"ghcr.io/example/app:2", "customizations":{"vscode":{}}, }`,
	} {
		if image, _, err := checkConfig([]byte(file)); err != nil || image == nil {
			t.Fatalf("%s: %v, %v", file, image, err)
		}
	}
	for _, file := range []string{
		`{"image":"debian","features":{"./cli":{}}}`,
		`{"image":"debian","features":{"ghcr.io/devcontainers/features/python:1":{}}}`,
		`{"image":"debian","build":{"dockerfile":"Dockerfile"}}`,
		`{"dockerFile":"Dockerfile"}`,
		`{"image":"${localEnv:BASE}"}`,
		`{"image":"debian","unknownInput":true}`,
		`{"image":"debian","Image":"ubuntu"}`,
	} {
		if image, _, err := checkConfig([]byte(file)); err != nil || image != nil {
			t.Fatalf("%s: %v, %v", file, image, err)
		}
	}
}
