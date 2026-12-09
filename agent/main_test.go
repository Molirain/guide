package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func generateTestPKI(t *testing.T, dir string) (caPath, serverCertPath, serverKeyPath, clientCertPath, clientKeyPath string) {
	t.Helper()

	writePEM := func(name, blockType string, der []byte) string {
		p := filepath.Join(dir, name)
		data := pem.EncodeToMemory(&pem.Block{Type: blockType, Bytes: der})
		if err := os.WriteFile(p, data, 0o600); err != nil {
			t.Fatalf("write %s: %v", p, err)
		}
		return p
	}

	// Root CA
	caKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	caTmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "FocusGuide Test CA"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(24 * time.Hour),
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
		BasicConstraintsValid: true,
		IsCA:                  true,
	}
	caDER, err := x509.CreateCertificate(rand.Reader, caTmpl, caTmpl, &caKey.PublicKey, caKey)
	if err != nil {
		t.Fatal(err)
	}
	caCert, err := x509.ParseCertificate(caDER)
	if err != nil {
		t.Fatal(err)
	}
	caPath = writePEM("ca.crt", "CERTIFICATE", caDER)

	issue := func(prefix string, serial int64, dnsName string, extUsage x509.ExtKeyUsage) (string, string) {
		key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		tmpl := &x509.Certificate{
			SerialNumber: big.NewInt(serial),
			Subject:      pkix.Name{CommonName: prefix},
			NotBefore:    time.Now().Add(-time.Hour),
			NotAfter:     time.Now().Add(24 * time.Hour),
			KeyUsage:     x509.KeyUsageDigitalSignature,
			ExtKeyUsage:  []x509.ExtKeyUsage{extUsage},
		}
		if dnsName != "" {
			tmpl.DNSNames = []string{dnsName}
		}
		der, err := x509.CreateCertificate(rand.Reader, tmpl, caCert, &key.PublicKey, caKey)
		if err != nil {
			t.Fatal(err)
		}
		keyDER, err := x509.MarshalECPrivateKey(key)
		if err != nil {
			t.Fatal(err)
		}
		return writePEM(prefix+".crt", "CERTIFICATE", der), writePEM(prefix+".key", "EC PRIVATE KEY", keyDER)
	}

	serverCertPath, serverKeyPath = issue("server", 2, "guide.test.local", x509.ExtKeyUsageServerAuth)
	clientCertPath, clientKeyPath = issue("client", 3, "", x509.ExtKeyUsageClientAuth)
	return
}

func TestBuildTLSConfigValidation(t *testing.T) {
	if _, err := buildTLSConfig(agentConfig{ClientCert: "/nonexistent/client.crt"}); err == nil {
		t.Fatal("expected error when client-cert is set without client-key")
	}
	if _, err := buildTLSConfig(agentConfig{ClientKey: "/nonexistent/client.key"}); err == nil {
		t.Fatal("expected error when client-key is set without client-cert")
	}
}

func TestBuildTLSConfigMTLSHandshake(t *testing.T) {
	dir := t.TempDir()
	caPath, srvCertPath, srvKeyPath, cliCertPath, cliKeyPath := generateTestPKI(t, dir)

	caPEM, err := os.ReadFile(caPath)
	if err != nil {
		t.Fatal(err)
	}
	caPool := x509.NewCertPool()
	caPool.AppendCertsFromPEM(caPEM)

	srvCert, err := tls.LoadX509KeyPair(srvCertPath, srvKeyPath)
	if err != nil {
		t.Fatal(err)
	}

	serverTLS := &tls.Config{
		MinVersion:   tls.VersionTLS12,
		Certificates: []tls.Certificate{srvCert},
		ClientCAs:    caPool,
		ClientAuth:   tls.RequireAndVerifyClientCert,
	}

	clientTLS, err := buildTLSConfig(agentConfig{
		ClientCert: cliCertPath,
		ClientKey:  cliKeyPath,
		CACert:     caPath,
	})
	if err != nil {
		t.Fatalf("buildTLSConfig failed: %v", err)
	}
	clientTLS.ServerName = "guide.test.local"

	c1, c2 := net.Pipe()
	defer func() {
		_ = c1.Close()
		_ = c2.Close()
	}()

	srvConn := tls.Server(c1, serverTLS)
	cliConn := tls.Client(c2, clientTLS)

	srvErrCh := make(chan error, 1)
	go func() {
		srvErrCh <- srvConn.Handshake()
	}()

	if err := cliConn.Handshake(); err != nil {
		t.Fatalf("mTLS client handshake failed: %v", err)
	}
	if err := <-srvErrCh; err != nil {
		t.Fatalf("mTLS server handshake failed: %v", err)
	}

	if len(srvConn.ConnectionState().PeerCertificates) == 0 {
		t.Fatal("expected server to receive verified client certificate")
	}
}

func TestTLSManagerHotReloadNewCAAndClientCert(t *testing.T) {
	dir1 := t.TempDir()
	ca1, srv1Cert, srv1Key, cli1Cert, cli1Key := generateTestPKI(t, dir1)

	dir2 := t.TempDir()
	ca2, srv2Cert, srv2Key, cli2Cert, cli2Key := generateTestPKI(t, dir2)

	// Active runtime paths on disk that we will rotate in place.
	liveDir := t.TempDir()
	liveCA := filepath.Join(liveDir, "ca.crt")
	liveCert := filepath.Join(liveDir, "client.crt")
	liveKey := filepath.Join(liveDir, "client.key")

	copyFile := func(src, dst string) {
		t.Helper()
		b, err := os.ReadFile(src)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(dst, b, 0o600); err != nil {
			t.Fatal(err)
		}
	}

	copyFile(ca1, liveCA)
	copyFile(cli1Cert, liveCert)
	copyFile(cli1Key, liveKey)

	mgr, err := newTLSManager(agentConfig{
		ClientCert: liveCert,
		ClientKey:  liveKey,
		CACert:     liveCA,
	})
	if err != nil {
		t.Fatalf("newTLSManager: %v", err)
	}

	verifyHandshake := func(caPath, serverCertPath, serverKeyPath string) error {
		caPEM, err := os.ReadFile(caPath)
		if err != nil {
			return err
		}
		caPool := x509.NewCertPool()
		caPool.AppendCertsFromPEM(caPEM)

		srvCert, err := tls.LoadX509KeyPair(serverCertPath, serverKeyPath)
		if err != nil {
			return err
		}
		serverTLS := &tls.Config{
			MinVersion:   tls.VersionTLS12,
			Certificates: []tls.Certificate{srvCert},
			ClientCAs:    caPool,
			ClientAuth:   tls.RequireAndVerifyClientCert,
		}
		clientTLS := mgr.TLSConfig()
		clientTLS.ServerName = "guide.test.local"

		c1, c2 := net.Pipe()
		defer func() {
			_ = c1.Close()
			_ = c2.Close()
		}()
		srvConn := tls.Server(c1, serverTLS)
		cliConn := tls.Client(c2, clientTLS)
		errCh := make(chan error, 1)
		go func() { errCh <- srvConn.Handshake() }()
		if err := cliConn.Handshake(); err != nil {
			return err
		}
		return <-errCh
	}

	// 1. Initial CA-1 + Client-1 handshake succeeds.
	if err := verifyHandshake(ca1, srv1Cert, srv1Key); err != nil {
		t.Fatalf("initial CA-1 handshake failed: %v", err)
	}

	// 2. No file changes -> ReloadIfChanged is a no-op.
	if reloaded, err := mgr.ReloadIfChanged(false); err != nil || reloaded {
		t.Fatalf("expected no-op reload, got reloaded=%v err=%v", reloaded, err)
	}

	// 3. Dual-CA transition bundle (CA-1 + CA-2 in liveCA) while still using Client-1.
	ca1Bytes, _ := os.ReadFile(ca1)
	ca2Bytes, _ := os.ReadFile(ca2)
	if err := os.WriteFile(liveCA, append(ca1Bytes, ca2Bytes...), 0o600); err != nil {
		t.Fatal(err)
	}
	if reloaded, err := mgr.ReloadIfChanged(false); err != nil || !reloaded {
		t.Fatalf("expected dual-CA reload, got reloaded=%v err=%v", reloaded, err)
	}
	// Drain signal channel
	select {
	case <-mgr.ReloadSignal():
	default:
		t.Fatal("expected reload signal notification")
	}

	// 4. Full cutover to CA-2 + Client-2 without restarting agent.
	copyFile(ca2, liveCA)
	copyFile(cli2Cert, liveCert)
	copyFile(cli2Key, liveKey)
	if reloaded, err := mgr.ReloadIfChanged(false); err != nil || !reloaded {
		t.Fatalf("expected CA-2 cutover reload, got reloaded=%v err=%v", reloaded, err)
	}
	if err := verifyHandshake(ca2, srv2Cert, srv2Key); err != nil {
		t.Fatalf("post-rotation CA-2 handshake failed: %v", err)
	}
}
