package devcontainer

import (
	"context"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func TestPostCreateCommands(t *testing.T) {
	for _, tc := range []struct {
		name, command, output string
		exit                  int
	}{
		{"string", `"printf '%s' shell | tr a-z A-Z"`, "SHELL", 0},
		{"argv", `["printf", "<%s>", "a b", "it's", "$HOME", "$(echo bad)", "", "; exit 9"]`, "<a b><it's><$HOME><$(echo bad)><><; exit 9>", 0},
		{"parallel", `{"read":"cat < pipe","write":["sh","-c","printf done > pipe"]}`, "done", 0},
		{"failure", `{"first":"exit 17","last":"printf done"}`, "done", 17},
	} {
		t.Run(tc.name, func(t *testing.T) {
			file := []byte(`{ // repository setup
     "image":"debian","postCreateCommand":` + tc.command + `,"postStartCommand":"exit 1",}`)
			base, script, err := checkConfig(file)
			if err != nil || base == nil {
				t.Fatal(base, err)
			}
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, "sh", "-c", script)
			cmd.Dir = t.TempDir()
			if tc.name == "parallel" {
				fifo := exec.Command("mkfifo", "pipe")
				fifo.Dir = cmd.Dir
				if err := fifo.Run(); err != nil {
					t.Fatal(err)
				}
			}
			cmd.WaitDelay = time.Second
			out, err := cmd.CombinedOutput()
			if string(out) != tc.output || cmd.ProcessState.ExitCode() != tc.exit {
				t.Fatalf("output %q, error %v", out, err)
			}
		})
	}
}

func TestInvalidPostCreateCommand(t *testing.T) {
	for _, bad := range []string{`null`, `12`, `true`, `[]`, `[""]`, `[null]`, `["echo",false]`, `{"a":{},"b":"echo"}`, `{"a":null}`, `"a\u0000b"`, `"` + strings.Repeat("a", 32769) + `"`} {
		if _, _, err := checkConfig([]byte(`{"image":"debian","postCreateCommand":` + bad + `}`)); err == nil || !strings.Contains(err.Error(), "postCreateCommand") {
			t.Fatalf("invalid hook: %.40s: %v", bad, err)
		}
	}
}
