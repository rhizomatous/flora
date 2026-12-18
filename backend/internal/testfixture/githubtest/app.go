// Package githubtest provides a local installation for tests with stubbed GitHub APIs.
package githubtest

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"testing"

	"github.com/rhizomatous/flora/backend/internal/storage"
)

func Installation(t *testing.T) storage.GitHubApp {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	return storage.GitHubApp{ID: 12, Slug: "flora", Account: "org", Enabled: true, InstallationID: 40, PrivateKey: string(pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)}))}
}
