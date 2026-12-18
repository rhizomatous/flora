package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/rhizomatous/flora/backend/internal/agentapi"
	"github.com/rhizomatous/flora/backend/internal/auth"
	"github.com/rhizomatous/flora/backend/internal/docker"
	"github.com/rhizomatous/flora/backend/internal/storage"
)

const brokerName = "flora-github.internal"

// A failed first startup may leave an empty database. Populated application data
// must retain its deployment identity, so startup cannot replace saved trust.
func requireDeploymentIdentity(ctx context.Context, store *storage.Store, dir string) error {
	chats, chatErr := store.Chats(ctx)
	projects, projectErr := store.Projects(ctx)
	_, adminErr := store.AdministratorHash(ctx)
	_, credentialErr := store.Credentials(ctx)
	if chatErr != nil || projectErr != nil || adminErr != nil && !errors.Is(adminErr, storage.ErrNotFound) || credentialErr != nil && !errors.Is(credentialErr, storage.ErrNotFound) {
		return errors.New("cannot inspect saved application data before checking deployment identity")
	}
	if len(chats) > 0 || len(projects) > 0 || adminErr == nil || credentialErr == nil {
		b, err := privateRead(filepath.Join(dir, "deployment.json"))
		var d deployment
		if err != nil || json.Unmarshal(b, &d) != nil || len(d.Owner) != 48 || d.NetworkID == "" || d.Gateway == "" || d.CAHash == "" || d.AgentUID <= 0 || d.AgentGID <= 0 {
			return errors.New("existing application data has no complete managed deployment identity; restore the saved deployment directory before starting Flora")
		}
	}
	return nil
}

type deployment struct {
	Owner     string
	NetworkID string
	Gateway   string
	CAHash    string
	AgentUID  int
	AgentGID  int
}

// prepareDeployment saves the app's bridge and numeric agent
// identity. Missing recorded networks fail closed, since saved containers still
// refer to their original ID.
// Docker allocates the subnet from its configured address pools. No daemon,
// host DNS, firewall, package or service settings are changed.
func prepareDeployment(ctx context.Context, engine *docker.Client, dir string) (deployment, string, error) {
	var d deployment
	if runtime.GOOS != "linux" {
		return d, "", errors.New("Flora requires Linux and a local rootful Docker Engine")
	}
	if err := engine.Ping(ctx); err != nil {
		return d, "", fmt.Errorf("Docker must already be installed and accessible at the configured local socket (API %s): %w", docker.APIVersion, err)
	}
	if err := engine.CheckLocalRuntime(ctx); err != nil {
		return d, "", fmt.Errorf("Docker runtime prerequisite: %w", err)
	}
	if err := privateDir(dir); err != nil {
		return d, "", err
	}
	statePath := filepath.Join(dir, "deployment.json")
	data, err := privateRead(statePath)
	if err == nil {
		if err := json.Unmarshal(data, &d); err != nil || len(d.Owner) != 48 {
			return d, "", errors.New("saved deployment is invalid; restore it rather than replacing saved network/trust")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return d, "", err
	} else {
		d.AgentUID, d.AgentGID = os.Geteuid(), os.Getegid()
		if d.AgentUID == 0 {
			// Only per-chat bind mounts use this identity. The storage root and
			// all host credentials remain private to the application process.
			d.AgentUID, d.AgentGID = 1000, 1000
		} else if d.AgentGID == 0 {
			d.AgentGID = d.AgentUID
		}
		d.Owner, err = docker.NewPassword()
		if err != nil {
			return d, "", err
		}
		if err := saveJSON(statePath, d); err != nil {
			return d, "", err
		}
	}
	if d.AgentUID <= 0 || d.AgentGID <= 0 {
		return d, "", errors.New("saved deployment has no non-root agent identity; restore it before starting chats")
	}
	name := "flora-" + d.Owner[:12]
	lookup := d.NetworkID
	if lookup == "" {
		lookup = name
	}
	n, err := engine.NetworkInspect(ctx, lookup)
	if docker.IsNotFound(err) && d.NetworkID == "" {
		id, e := engine.NetworkCreate(ctx, name, d.Owner)
		if e != nil {
			return d, "", fmt.Errorf("create owned Docker bridge: %w", e)
		}
		n, err = engine.NetworkInspect(ctx, id)
	}
	if err != nil {
		return d, "", fmt.Errorf("restore the recorded Docker bridge; it will not be recreated under saved chats: %w", err)
	}
	if n.Name != name || n.Labels["flora.deployment"] != d.Owner || n.Driver != "bridge" || n.Internal || len(n.Gateways) != 1 || net.ParseIP(n.Gateways[0]).To4() == nil || n.Bridge == "" || d.Gateway != "" && d.Gateway != n.Gateways[0] {
		return d, "", errors.New("owned bridge identity/configuration differs; refusing to adopt a foreign network")
	}
	d.NetworkID, d.Gateway = n.ID, n.Gateways[0]
	if err := saveJSON(statePath, d); err != nil {
		return d, "", err
	}
	return d, n.Bridge, nil
}

func saveJSON(path string, value any) error {
	b, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return privateWrite(path, b)
}

func privateDir(path string) error {
	if err := os.MkdirAll(path, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode().Perm() != 0700 {
		return fmt.Errorf("%s must be a private 0700 directory", filepath.Clean(path))
	}
	return nil
}

func privateWrite(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".flora-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(f.Name(), path); err != nil {
		return err
	}
	dir, err := os.Open(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}

func privateRead(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm() != 0600 {
		return nil, fmt.Errorf("%s must be a private regular 0600 file", path)
	}
	return os.ReadFile(path)
}

// Only the public CA leaves this private directory. Saved trust is never rotated
// automatically because retained containers still use that CA.
func brokerAuthority(dir string) ([]byte, *x509.Certificate, *ecdsa.PrivateKey, error) {
	path := filepath.Join(dir, "broker-ca.pem")
	data, err := privateRead(path)
	if errors.Is(err, os.ErrNotExist) {
		key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return nil, nil, nil, err
		}
		template := &x509.Certificate{SerialNumber: serial(), Subject: pkix.Name{CommonName: "Flora private broker CA"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().AddDate(10, 0, 0), IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign}
		der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
		if err != nil {
			return nil, nil, nil, err
		}
		keyDER, err := x509.MarshalECPrivateKey(key)
		if err != nil {
			return nil, nil, nil, err
		}
		data = append(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})...)
		if err := privateWrite(path, data); err != nil {
			return nil, nil, nil, err
		}
	} else if err != nil {
		return nil, nil, nil, err
	}
	pair, err := tls.X509KeyPair(data, data)
	if err != nil {
		return nil, nil, nil, errors.New("private broker CA damaged; restore saved trust, do not generate a replacement")
	}
	ca, err := x509.ParseCertificate(pair.Certificate[0])
	if err != nil || !ca.IsCA || time.Until(ca.NotAfter) < 90*24*time.Hour {
		return nil, nil, nil, errors.New("broker CA invalid or expires within 90 days; retained chats need an explicit trust migration")
	}
	key, ok := pair.PrivateKey.(*ecdsa.PrivateKey)
	if !ok {
		return nil, nil, nil, errors.New("invalid broker CA key")
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: ca.Raw}), ca, key, nil
}

func serial() *big.Int {
	n, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	return n
}

// Issue short-lived leaves under the same persisted CA without a timer, helper
// process or application restart. Containers retain the same public CA trust.
func brokerTLS(ca *x509.Certificate, key *ecdsa.PrivateKey) *tls.Config {
	var cert *tls.Certificate
	// GetCertificate may run concurrently for different containers.
	var lock sync.Mutex
	return &tls.Config{MinVersion: tls.VersionTLS12, GetCertificate: func(hello *tls.ClientHelloInfo) (*tls.Certificate, error) {
		if hello.ServerName != brokerName && hello.ServerName != agentapi.Host {
			return nil, errors.New("unrecognized broker SNI")
		}
		lock.Lock()
		defer lock.Unlock()
		if cert != nil && time.Until(cert.Leaf.NotAfter) > 24*time.Hour {
			return cert, nil
		}
		leafKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return nil, err
		}
		leaf := &x509.Certificate{SerialNumber: serial(), DNSNames: []string{brokerName, agentapi.Host}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(7 * 24 * time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
		der, err := x509.CreateCertificate(rand.Reader, leaf, ca, &leafKey.PublicKey, key)
		if err != nil {
			return nil, err
		}
		parsed, err := x509.ParseCertificate(der)
		if err != nil {
			return nil, err
		}
		cert = &tls.Certificate{Certificate: [][]byte{der}, PrivateKey: leafKey, Leaf: parsed}
		return cert, nil
	}}
}

// deploymentSetup retains the host-only link across restarts. Only an explicit
// replacement resets expired access. Publish the file before SQLite
// so interrupted publication can never resurrect the previously valid link.
func deploymentSetup(ctx context.Context, store *storage.Store, dir, origin string, replace bool) (string, error) {
	if _, err := store.AdministratorHash(ctx); err == nil {
		return "", nil
	} else if !errors.Is(err, storage.ErrNotFound) {
		return "", err
	}
	path := filepath.Join(dir, "setup-link")
	raw, err := privateRead(path)
	if replace || errors.Is(err, os.ErrNotExist) {
		raw = []byte(origin + "/#setup/" + auth.NewSetupToken())
		if err := privateWrite(path, raw); err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	prefix := origin + "/#setup/"
	link := string(raw)
	if !strings.HasPrefix(link, prefix) || len(link) != len(prefix)+43 {
		return "", errors.New("saved setup link damaged or public address changed; replace the setup link")
	}
	secret := strings.TrimPrefix(link, prefix)
	if err := store.SaveSetupLink(ctx, auth.TokenHash(secret), time.Now().Add(auth.SetupLinkLifetime), replace); err != nil {
		return "", err
	}
	valid, err := store.SetupLinkValid(ctx, auth.TokenHash(secret), time.Now())
	if err != nil {
		return "", err
	}
	if !valid {
		return "", nil
	}
	return link, nil
}
