package devcontainer

import (
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"
)

var errPostCreate = errors.New("Invalid devcontainer postCreateCommand. Use a shell command, an argument array, or an object of named commands.")

// Compile only the trusted file read at the build commit. Never re-read the
// writable checkout or expand variables from the host environment.
func postCreateCommand(raw json.RawMessage) (string, error) {
	if raw == nil {
		return "", nil
	}
	var value any
	if json.Unmarshal(raw, &value) != nil {
		return "", errPostCreate
	}
	var script strings.Builder
	if group, ok := value.(map[string]any); ok {
		if len(group) == 0 {
			return "", nil
		}
		// Save each PID immediately. A bare wait would mask a failed child.
		script.WriteString("pids=\n")
		for _, key := range slices.Sorted(maps.Keys(group)) {
			command, err := commandLine(group[key])
			if err != nil {
				return "", err
			}
			script.WriteString("( " + command + " ) &\npids=\"$pids $!\"\n")
		}
		script.WriteString("status=0\nfor pid in $pids; do wait \"$pid\" || status=$?; done\nexit \"$status\"")
	} else {
		command, err := commandLine(value)
		if err != nil {
			return "", err
		}
		script.WriteString(command)
	}
	// The script travels in one environment entry and one sh argument.
	if script.Len() > 32768 || strings.ContainsRune(script.String(), 0) {
		return "", errors.New("The devcontainer postCreateCommand exceeds 32 KiB after quoting or contains a null byte.")
	}
	return script.String(), nil
}

func commandLine(value any) (string, error) {
	switch cmd := value.(type) {
	case string:
		return "exec /bin/sh -c " + quote(cmd), nil
	case []any:
		if len(cmd) == 0 || cmd[0] == "" {
			return "", errPostCreate
		}
		var line strings.Builder
		line.WriteString("exec")
		for _, part := range cmd {
			arg, ok := part.(string)
			if !ok {
				return "", errPostCreate
			}
			line.WriteString(" " + quote(arg))
		}
		return line.String(), nil
	}
	return "", errPostCreate
}

// Quote each argument separately so the setup shell cannot interpret array
// arguments as substitutions, redirections or additional commands.
func quote(s string) string { return "'" + strings.ReplaceAll(s, "'", "'\"'\"'") + "'" }
