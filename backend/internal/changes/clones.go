package changes

import (
	"context"
	"io/fs"
	"strings"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

// Git creates the destination before contacting the broker. Its first HEAD
// reflog entry survives commits and branch switches made before this refresh.
func (s *Service) discoverClones(ctx context.Context, c storage.Chat) error {
	pending, err := s.Store.PendingFetches(ctx, c.ID)
	if err != nil || len(pending) == 0 {
		return err
	}
	core := map[string]bool{}
	for _, r := range c.Configuration.Repositories {
		if r.Role == "core" {
			if c.StartingCommits[r.Name] == "" {
				return nil
			}
			core[storage.RepositoryPath(c.Configuration, r)] = true
		}
	}
	out, err := s.command(ctx, c, `find . -name .git -prune -type d -exec sh -c '
for dir do
    root=${dir%/.git}
    url=$(git -C "$root" config --local --get remote.origin.url) || url=
    base=
    if test -f "$dir/index" && ! test -f "$dir/index.lock"; then
        first=$(git -C "$root" reflog show --format="%H %gs" HEAD | tail -n 1)
        case "$first" in
            *" clone: from "*) base=${first%% *}
                if test -z "$url"; then url=${first#* clone: from }; fi ;;
            *) continue ;;
        esac
    fi
    printf "%s\0%s\0%s\0" "$root" "$url" "$base"
done
' sh {} +
`)
	if err != nil {
		return err
	}
	fields := strings.Split(string(out), "\x00")
	if len(fields)%3 != 1 {
		return errCapture
	}
	var clones []storage.Clone
	var incomplete []string
	for len(fields) >= 3 {
		path := strings.TrimPrefix(fields[0], "./")
		repo := githubRepository(fields[1])
		base := fields[2]
		fields = fields[3:]
		if repo == "" && base == "" {
			continue
		}
		if pending[repo] == "" || !fs.ValidPath(path) || path == "." || strings.Contains(path, "\\") || core["/workspace/"+path] {
			continue
		}
		if !hash.MatchString(base) {
			incomplete = append(incomplete, repo)
			continue
		}
		clones = append(clones, storage.Clone{Path: path, Repository: repo, Base: base})
	}
	// Leave the hint for the next refresh if Git is still writing an index.
	for _, repo := range incomplete {
		delete(pending, repo)
	}
	return s.Store.RecordClones(ctx, c.ID, pending, clones)
}

// A reference checkout may have been removed since discovery.
func checkoutScript(r storage.WorkspaceRepository) string {
	if r.CheckoutPath == "/workspace" {
		return ""
	}
	cd := "cd " + quote(r.CheckoutPath) + "\n"
	if r.Role == "extra" {
		return "test -f " + quote(r.CheckoutPath+"/.git/index") + " || exit 0\n" + cd
	}
	return cd
}

// A nested clone is reviewed separately. Leave tracked files and submodules
// alone and exclude only untracked checkouts from the parent's private index.
func cloneExclusions(parent storage.WorkspaceRepository, repos []storage.WorkspaceRepository) string {
	var script strings.Builder
	for _, child := range repos {
		path, ok := strings.CutPrefix(child.CheckoutPath, parent.CheckoutPath+"/")
		if ok && child.Base != "" {
			script.WriteString("if test -d " + quote(path+"/.git") + " && ! git ls-files --error-unmatch -- " + quote(path) + " >/dev/null 2>&1; then set -- \"$@\" " + quote(":(exclude,literal)"+path) + "; fi\n")
		}
	}
	return script.String()
}
