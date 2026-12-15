package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	CookieName = "focusguide_token"
	tokenTTL   = 7 * 24 * time.Hour
)

var (
	ErrInvalidCredentials = errors.New("invalid password")
	ErrUnauthorized       = errors.New("unauthorized")
)

// Manager handles admin authentication for password-protected mode and passwordless single-user mode.
type Manager struct {
	password  string
	secret    []byte
	revokedMu sync.RWMutex
	revoked   map[string]int64 // sha256(token) -> exp unix timestamp
}

// NewManager initializes an auth Manager. When adminPassword is empty, passwordless mode is enabled.
func NewManager(adminPassword, explicitSecret, dataDir string) (*Manager, error) {
	secret, err := resolveSecret(explicitSecret, dataDir)
	if err != nil {
		return nil, err
	}
	return &Manager{
		password: adminPassword,
		secret:   secret,
		revoked:  make(map[string]int64),
	}, nil
}

// Required returns true when ADMIN_PASSWORD is configured.
func (m *Manager) Required() bool {
	return m.password != ""
}

// Mode returns "password" or "passwordless".
func (m *Manager) Mode() string {
	if m.Required() {
		return "password"
	}
	return "passwordless"
}

// Login validates the admin password and issues a signed session token.
func (m *Manager) Login(password string) (token string, expiresAt int64, err error) {
	if !m.Required() {
		exp := time.Now().Add(tokenTTL).Unix()
		return m.issueToken(exp), exp, nil
	}
	if subtle.ConstantTimeCompare([]byte(password), []byte(m.password)) != 1 {
		return "", 0, ErrInvalidCredentials
	}
	exp := time.Now().Add(tokenTTL).Unix()
	return m.issueToken(exp), exp, nil
}

// Verify checks whether the given token is valid and unexpired.
func (m *Manager) Verify(token string) bool {
	if !m.Required() {
		return true
	}
	token = strings.TrimSpace(token)
	parts := strings.Split(token, ".")
	if len(parts) != 4 || parts[0] != "v1" {
		return false
	}
	exp, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || time.Now().Unix() > exp {
		return false
	}
	payload := parts[0] + "." + parts[1] + "." + parts[2]
	expectedSig := m.sign(payload)
	if subtle.ConstantTimeCompare([]byte(parts[3]), []byte(expectedSig)) != 1 {
		return false
	}
	return !m.isRevoked(token)
}

// Revoke invalidates a previously issued token immediately until its natural expiry.
func (m *Manager) Revoke(token string) {
	token = strings.TrimSpace(token)
	if token == "" || !m.Required() {
		return
	}
	exp := time.Now().Add(tokenTTL).Unix()
	if parts := strings.Split(token, "."); len(parts) == 4 {
		if parsed, err := strconv.ParseInt(parts[1], 10, 64); err == nil && parsed > 0 {
			exp = parsed
		}
	}
	sum := sha256.Sum256([]byte(token))
	key := hex.EncodeToString(sum[:])

	now := time.Now().Unix()
	m.revokedMu.Lock()
	for k, e := range m.revoked {
		if e < now {
			delete(m.revoked, k)
		}
	}
	m.revoked[key] = exp
	m.revokedMu.Unlock()
}

func (m *Manager) isRevoked(token string) bool {
	sum := sha256.Sum256([]byte(token))
	key := hex.EncodeToString(sum[:])
	m.revokedMu.RLock()
	exp, found := m.revoked[key]
	m.revokedMu.RUnlock()
	if !found {
		return false
	}
	return time.Now().Unix() <= exp
}

// TokenTTLSeconds returns cookie max-age in seconds.
func (m *Manager) TokenTTLSeconds() int {
	return int(tokenTTL.Seconds())
}

func (m *Manager) issueToken(exp int64) string {
	nonceBytes := make([]byte, 12)
	_, _ = rand.Read(nonceBytes)
	nonce := hex.EncodeToString(nonceBytes)
	payload := fmt.Sprintf("v1.%d.%s", exp, nonce)
	return payload + "." + m.sign(payload)
}

func (m *Manager) sign(payload string) string {
	mac := hmac.New(sha256.New, m.secret)
	_, _ = mac.Write([]byte(payload))
	return hex.EncodeToString(mac.Sum(nil))
}

func resolveSecret(explicitSecret, dataDir string) ([]byte, error) {
	if explicitSecret != "" {
		sum := sha256.Sum256([]byte(explicitSecret))
		return sum[:], nil
	}
	if dataDir != "" {
		secretPath := filepath.Join(dataDir, ".auth_secret")
		if raw, err := os.ReadFile(secretPath); err == nil {
			trimmed := strings.TrimSpace(string(raw))
			if len(trimmed) >= 32 {
				return []byte(trimmed), nil
			}
		}
		if err := os.MkdirAll(dataDir, 0o755); err == nil {
			buf := make([]byte, 32)
			_, _ = rand.Read(buf)
			hexSecret := hex.EncodeToString(buf)
			_ = os.WriteFile(secretPath, []byte(hexSecret), 0o600)
			return []byte(hexSecret), nil
		}
	}
	buf := make([]byte, 32)
	_, _ = rand.Read(buf)
	return buf, nil
}
