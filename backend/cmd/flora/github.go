package main

import (
	"context"
	"net"
	"net/http"
	"os"

	"github.com/rhizomatous/flora/backend/internal/agentapi"
	"github.com/rhizomatous/flora/backend/internal/githubapp"
	"github.com/rhizomatous/flora/backend/internal/githubbroker"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

// The two private hosts share a TLS listener. Select the handler before
// authentication so neither service can forward the other’s requests.
func startPrivateAPI(ctx context.Context, store *storage.Store, engine githubbroker.Executor, cfg githubbroker.CheckoutConfig, addr string, option brokerListenerConfig) (*githubbroker.Access, net.Addr, error) {
	broker := githubbroker.New(store)
	access, err := githubbroker.NewAccess(store, engine, cfg)
	if err != nil {
		return nil, nil, err
	}
	media, err := githubapp.NewMediaRepository(githubapp.New(store), os.Getenv("FLORA_UPLOAD_GITHUB_REPOSITORY"))
	if err != nil {
		return nil, nil, err
	}
	api := agentapi.New(store, media)
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if name, port, err := net.SplitHostPort(host); err == nil && port == "443" {
			host = name
		}
		if r.TLS == nil || r.TLS.ServerName != host {
			http.Error(w, "Unexpected private host", http.StatusMisdirectedRequest)
			return
		}
		switch host {
		case agentapi.Host:
			api.ServeHTTP(w, r)
		case cfg.Host:
			broker.ServeHTTP(w, r)
		default:
			http.NotFound(w, r)
		}
	})
	listener, err := servePrivate(ctx, handler, addr, option)
	return access, listener, err
}
