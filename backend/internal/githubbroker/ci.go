package githubbroker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

var (
	createPath = regexp.MustCompile(`^/repos/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/pulls$`)
	createdURL = regexp.MustCompile(`^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[1-9][0-9]*$`)
	jobLogs    = regexp.MustCompile(`^/repos/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/actions/jobs/[1-9][0-9]*/logs$`)
	pushLine   = regexp.MustCompile(`^[0-9a-f]{40} ([0-9a-f]{40}) refs/heads/([^\x00\s]+)(?:\x00|\n|$)`)
)

type replayBody struct {
	io.Reader
	io.Closer
}

// Read only the first git-receive-pack command. Replay the original bytes,
// including unrecognized commands, and leave the pack itself streaming.
func pushTarget(r *http.Request) (string, string) {
	var buf bytes.Buffer
	reader := io.TeeReader(r.Body, &buf)
	defer func() { r.Body = replayBody{io.MultiReader(&buf, r.Body), r.Body} }()
	var header [4]byte
	if _, err := io.ReadFull(reader, header[:]); err != nil {
		return "", ""
	}
	n, err := strconv.ParseUint(string(header[:]), 16, 16)
	if err != nil || n < 4 || n > 4096 {
		return "", ""
	}
	if _, err = io.CopyN(io.Discard, reader, int64(n)-4); err != nil {
		return "", ""
	}
	match := pushLine.FindStringSubmatch(buf.String()[4:])
	if match == nil {
		return "", ""
	}
	return match[2], match[1]
}

// Only the GitHub response to a creation request can enroll a PR. Normal
// queries, transcript references and branch discovery never grant permission.
func (b *Broker) observeCreation(ctx context.Context, chatID, path string, resp *http.Response) error {
	rest := createPath.FindStringSubmatch(path)
	if !(rest != nil && resp.StatusCode == 201 || path == "/graphql" && resp.StatusCode == 200) {
		return nil
	}
	const limit = 1 << 20
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return err
	}
	resp.Body = replayBody{io.MultiReader(bytes.NewReader(body), resp.Body), resp.Body}
	if len(body) > limit {
		return nil
	}
	var result struct {
		HTMLURL string `json:"html_url"`
		Data    struct {
			CreatePullRequest struct{ PullRequest struct{ URL string } }
		}
	}
	if json.Unmarshal(body, &result) != nil {
		return nil
	}
	link := strings.ToLower(result.Data.CreatePullRequest.PullRequest.URL)
	if rest != nil {
		link = strings.ToLower(result.HTMLURL)
		if !strings.HasPrefix(link, "https://github.com/"+strings.ToLower(rest[1])+"/pull/") {
			return nil
		}
	}
	if createdURL.MatchString(link) {
		if err := b.store.WatchCreatedPull(ctx, chatID, link); err != nil {
			slog.Error("Could not start CI watch", "error", err)
		}
	}
	return nil
}

// GitHub returns a short-lived download URL for a job log. Follow only that
// endpoint's HTTPS redirect with a fresh, unauthenticated request. Neither
// the signed URL nor download response headers are sent to the machine.
func (b *Broker) downloadJobLog(ctx context.Context, resp *http.Response) error {
	target, err := resp.Location()
	if err != nil || target.Scheme != "https" || target.User != nil || target.Port() != "" ||
		!(strings.HasSuffix(target.Hostname(), ".blob.core.windows.net") || strings.HasSuffix(target.Hostname(), ".actions.githubusercontent.com")) {
		return errors.New("unexpected log destination")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return errors.New("invalid log destination")
	}
	req.Header.Set("Accept-Encoding", "identity")
	download, err := b.transport.RoundTrip(req)
	if err != nil {
		return errors.New("job log unavailable")
	}
	if download.StatusCode != 200 || download.Header.Get("Content-Encoding") != "" && download.Header.Get("Content-Encoding") != "identity" {
		download.Body.Close()
		return errors.New("job log unavailable")
	}
	resp.Body.Close()
	resp.Body = download.Body
	resp.StatusCode, resp.Status = http.StatusOK, "200 OK"
	resp.Header = http.Header{"Content-Type": {"text/plain; charset=utf-8"}}
	resp.ContentLength = -1
	return nil
}
