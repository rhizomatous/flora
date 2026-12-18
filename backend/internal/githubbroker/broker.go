// Package githubbroker authenticates container credentials and forwards ordinary
// git/gh traffic. GitHub alone enforces repository and operation permissions.
package githubbroker

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"log"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/githubapp"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

type Broker struct {
	connection *githubapp.Service
	store      *storage.Store
	transport  http.RoundTripper
}

func New(store *storage.Store) *Broker {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.DisableCompression = true
	return &Broker{store: store, transport: transport, connection: githubapp.New(store)}
}

func (b *Broker) Revoke(ctx context.Context, chatID string) error {
	return b.store.RevokeGitHubCapability(ctx, chatID)
}

var gitPath = regexp.MustCompile("^/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/(info/refs|git-upload-pack|git-receive-pack)$")

func (b *Broker) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	credential := ""
	if user, password, ok := r.BasicAuth(); ok {
		credential = user
		if password != "" && password != "x-oauth-basic" {
			credential = password
		}
	} else {
		kind, value, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		if strings.EqualFold(kind, "bearer") || strings.EqualFold(kind, "token") {
			credential = value
		}
	}
	if credential == "" {
		unauthorized(w)
		return
	}
	chatID, err := b.store.GitHubCapability(r.Context(), credential, time.Now())
	if err != nil {
		unauthorized(w)
		return
	}
	if r.Method == http.MethodConnect || r.URL.IsAbs() || r.URL.User != nil || r.URL.Opaque != "" || r.Header.Get("Upgrade") != "" {
		http.Error(w, "invalid destination", http.StatusBadRequest)
		return
	}
	path, escaped := r.URL.Path, r.URL.EscapedPath()
	if strings.HasPrefix(path, "/api/v3/flora/chats/") && escaped == path {
		b.readChat(w, r, chatID, credential)
		return
	}
	if path == "/api/v3/flora/repositories" {
		http.NotFound(w, r)
		return
	}
	gitRoute := gitPath.FindStringSubmatch(path)
	origin := "https://api.github.com"
	git := false
	switch {
	case path == escaped && gitRoute != nil && fs.ValidPath(gitRoute[1]) && !strings.HasPrefix(path, "/api/v3/"):
		// Git accepts HTTPS clone URLs with or without the .git suffix.
		if !strings.HasSuffix(gitRoute[1], ".git") {
			path = "/" + gitRoute[1] + ".git/" + gitRoute[2]
			escaped = path
		}
		origin, git = "https://github.com", true
	case path == "/api/graphql" && escaped == path:
		path, escaped = "/graphql", "/graphql"
	case strings.HasPrefix(path, "/api/v3/") && strings.HasPrefix(escaped, "/api/v3/"):
		path, escaped = strings.TrimPrefix(path, "/api/v3"), strings.TrimPrefix(escaped, "/api/v3")
	default:
		http.NotFound(w, r)
		return
	}
	// Read the saved token for each request so credential rotation takes effect
	// without restarting containers or replacing their broker credentials.
	upstreamToken, err := b.connection.Token(r.Context())
	if err != nil || upstreamToken == "" {
		http.Error(w, "GitHub connection unavailable; check the Connections page", http.StatusServiceUnavailable)
		return
	}
	upstream, _ := url.Parse(origin)
	var branch, head string
	if git && r.Method == http.MethodPost && strings.HasSuffix(path, "/git-receive-pack") {
		branch, head = pushTarget(r)
	}
	proxy := &httputil.ReverseProxy{
		Transport: &authenticatedTransport{base: b.transport, token: upstreamToken, origin: origin, git: git},
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(upstream)
			p.Out.Host = upstream.Host
			p.Out.URL.Path, p.Out.URL.RawPath = path, escaped
			p.Out.URL.RawQuery, p.Out.URL.ForceQuery = p.In.URL.RawQuery, p.In.URL.ForceQuery
			for _, header := range []string{"Authorization", "Cookie", "Proxy-Authorization", "Connection", "Upgrade", "Te"} {
				p.Out.Header.Del(header)
			}
			p.Out.Trailer = nil
			p.Out.Header.Set("Accept-Encoding", "identity")
		},
		ModifyResponse: func(resp *http.Response) error {
			if resp.StatusCode == http.StatusFound && r.Method == http.MethodGet && jobLogs.MatchString(path) && path == escaped && r.URL.RawQuery == "" {
				if err := b.downloadJobLog(r.Context(), resp); err != nil {
					return err
				}
			}
			if resp.StatusCode == http.StatusUnauthorized {
				b.connection.Invalidate()
			}
			if encoding := resp.Header.Get("Content-Encoding"); encoding != "" && encoding != "identity" {
				resp.Body.Close()
				return errors.New("unexpected upstream content encoding")
			}
			// Never let a client follow an authenticated redirect, or receive
			// upstream cookies, auth challenges or response trailers.
			for _, header := range []string{"Location", "Refresh", "Set-Cookie", "WWW-Authenticate", "Proxy-Authenticate", "Trailer"} {
				resp.Header.Del(header)
			}
			resp.Trailer = nil
			if resp.StatusCode >= 300 && resp.StatusCode < 400 {
				resp.Body.Close()
				return errors.New("upstream redirect denied")
			}
			secrets := credentialForms(upstreamToken)
			for key, values := range resp.Header {
				for i := range values {
					values[i] = redact(values[i], secrets)
				}
				resp.Header[key] = values
			}
			resp.Header.Del("Content-Length")
			resp.ContentLength = -1
			resp.Body = &noTrailerBody{ReadCloser: newRedactedBody(resp.Body, secrets), response: resp}
			if r.Method == http.MethodPost {
				if git && resp.StatusCode == http.StatusOK && strings.HasSuffix(path, "/git-upload-pack") {
					// The client still has to receive the pack and check out the files.
					// Never wait on Docker here or treat this request as a completed clone.
					repo := strings.TrimSuffix(strings.TrimPrefix(path, "/"), ".git/git-upload-pack")
					if err := b.store.ObserveFetch(r.Context(), chatID, repo); err != nil {
						slog.Warn("Could not record Git fetch", "chat", chatID, "error", err)
					}
				}
				if branch != "" && resp.StatusCode == 200 {
					repo := strings.ToLower(strings.TrimSuffix(strings.TrimPrefix(path, "/"), ".git/git-receive-pack"))
					if err := b.store.RecordCIPush(r.Context(), chatID, repo, branch, head); err != nil {
						slog.Error("Could not record CI push", "error", err)
					}
				}
				return b.observeCreation(r.Context(), chatID, path, resp)
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, "GitHub upstream unavailable or redirected; check repository and host network", http.StatusBadGateway)
		},
		ErrorLog: log.New(io.Discard, "", 0),
	}
	proxy.ServeHTTP(w, r)
}

func unauthorized(w http.ResponseWriter) {
	w.Header().Set("WWW-Authenticate", `Basic realm="flora-github"`)
	http.Error(w, "GitHub broker credential expired or revoked; restart the chat to renew access", http.StatusUnauthorized)
}

type authenticatedTransport struct {
	base          http.RoundTripper
	token, origin string
	git           bool
}

func (t *authenticatedTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Scheme+"://"+r.URL.Host != t.origin || r.URL.User != nil || r.Host != r.URL.Host {
		return nil, errors.New("upstream destination denied")
	}
	out := r.Clone(r.Context())
	if t.git {
		out.SetBasicAuth("x-access-token", t.token)
	} else {
		out.Header.Set("Authorization", "Bearer "+t.token)
	}
	return t.base.RoundTrip(out)
}
