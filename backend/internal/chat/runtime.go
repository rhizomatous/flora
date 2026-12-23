// Package chat submits accepted turns and captures runtime observations independently
// of browser connections. Saved request identities never authorize automatic resend.
package chat

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/rhizomatous/flora/backend/internal/provisioning"
	"github.com/rhizomatous/flora/backend/internal/storage"
	sse "github.com/tmaxmax/go-sse"
)

type runtime struct {
	endpoint provisioning.Endpoint
	client   *http.Client
}

type responseError struct{ status int }

func (e *responseError) Error() string {
	return fmt.Sprintf("agent rejected request (HTTP %d)", e.status)
}

func newRuntime(e provisioning.Endpoint) *runtime {
	return &runtime{endpoint: e, client: &http.Client{Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func (c *runtime) request(ctx context.Context, method, path string, in any) (*http.Response, error) {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(b)
	}
	r, err := http.NewRequestWithContext(ctx, method, c.endpoint.URL+path, body)
	if err != nil {
		return nil, errors.New("cannot prepare runtime request")
	}
	r.SetBasicAuth(c.endpoint.Username, c.endpoint.Password)
	r.Header.Set("Content-Type", "application/json")
	return c.client.Do(r)
}

func (c *runtime) raw(ctx context.Context, method, path string, in, out any) error {
	res, err := c.request(ctx, method, path, in)
	if err != nil {
		return errors.New("runtime connection lost; delivery may be uncertain")
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return &responseError{res.StatusCode}
	}
	if out == nil {
		_, err = io.Copy(io.Discard, res.Body)
		return err
	}
	if err := json.NewDecoder(res.Body).Decode(out); err != nil {
		return errors.New("runtime response was incomplete")
	}
	return nil
}

func sessionPath(id string) string { return "/session/" + url.PathEscape(id) }

type runtimeMessage = storage.RuntimeMessage
type runtimeEvent struct {
	Type string
	Data struct {
		SessionID, ID, InboxID, Title string
		Form                          v2Form
		Error                         json.RawMessage
	}
}

func (e runtimeEvent) session() string {
	if e.Type == "form.created" {
		return e.Data.Form.SessionID
	}
	return e.Data.SessionID
}

// stream uses a standards-compliant SSE decoder. Upstream has no replay cursor;
// the caller records a capture gap if this stream ends unexpectedly. Optional
// descendant handlers must verify ancestry before saving another session's events.
func (c *runtime) stream(ctx context.Context, session string, ready chan<- error, capture func(string, json.RawMessage) error, descendants ...func(string, string, json.RawMessage) error) error {
	streamClient := newRuntime(c.endpoint)
	streamClient.client.Transport.(*http.Transport).ResponseHeaderTimeout = 10 * time.Second
	defer streamClient.client.CloseIdleConnections()
	route := "/api/event"
	res, err := streamClient.request(ctx, "GET", route, nil)
	if err != nil {
		ready <- errors.New("runtime activity connection unavailable")
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		err = errors.New("runtime activity stream unavailable")
		ready <- err
		return err
	}
	ready <- nil
	for event, err := range sse.Read(res.Body, &sse.ReadConfig{MaxEventSize: 16 << 20}) {
		if err != nil {
			return err
		}
		var envelope runtimeEvent
		if err := json.Unmarshal([]byte(event.Data), &envelope); err != nil {
			return errors.New("invalid runtime event")
		}
		keep, err := envelope.capture()
		if err != nil {
			return err
		}
		if !keep {
			continue
		}
		if child := envelope.session(); child != session {
			if child != "" {
				for _, captureChild := range descendants {
					if err := captureChild(child, envelope.Type, json.RawMessage(event.Data)); err != nil {
						return err
					}
				}
			}
			continue
		}
		if err := capture(envelope.Type, json.RawMessage(event.Data)); err != nil {
			return err
		}
	}
	return io.ErrUnexpectedEOF
}
