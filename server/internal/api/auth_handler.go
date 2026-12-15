package api

import (
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/auth"
)

const (
	loginMaxFailures   = 10
	loginFailureWindow = 5 * time.Minute
)

type loginRateLimiter struct {
	mu       sync.Mutex
	failures map[string][]time.Time
}

func newLoginRateLimiter() *loginRateLimiter {
	return &loginRateLimiter{
		failures: make(map[string][]time.Time),
	}
}

func (l *loginRateLimiter) check(ip string, now time.Time) (allowed bool, retryAfterSec int) {
	l.mu.Lock()
	defer l.mu.Unlock()

	cutoff := now.Add(-loginFailureWindow)
	times := pruneTimes(l.failures[ip], cutoff)
	if len(times) == 0 {
		delete(l.failures, ip)
		return true, 0
	}
	l.failures[ip] = times
	if len(times) >= loginMaxFailures {
		retry := int(time.Until(times[0].Add(loginFailureWindow)).Seconds()) + 1
		if retry < 1 {
			retry = 1
		}
		return false, retry
	}
	return true, 0
}

func (l *loginRateLimiter) recordFailure(ip string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()

	cutoff := now.Add(-loginFailureWindow)
	if len(l.failures) > 1024 {
		for k, v := range l.failures {
			if len(pruneTimes(v, cutoff)) == 0 {
				delete(l.failures, k)
			}
		}
	}
	times := pruneTimes(l.failures[ip], cutoff)
	l.failures[ip] = append(times, now)
}

func (l *loginRateLimiter) reset(ip string) {
	l.mu.Lock()
	delete(l.failures, ip)
	l.mu.Unlock()
}

func pruneTimes(in []time.Time, cutoff time.Time) []time.Time {
	out := in[:0]
	for _, t := range in {
		if t.After(cutoff) {
			out = append(out, t)
		}
	}
	return out
}

type AuthHandler struct {
	authMgr     *auth.Manager
	privateMode bool
	limiter     *loginRateLimiter
}

func NewAuthHandler(authMgr *auth.Manager, privateMode bool) *AuthHandler {
	return &AuthHandler{
		authMgr:     authMgr,
		privateMode: privateMode,
		limiter:     newLoginRateLimiter(),
	}
}

func (h *AuthHandler) Status(c *gin.Context) {
	token := extractAuthToken(c)
	authenticated := !h.authMgr.Required() || h.authMgr.Verify(token)
	ok(c, gin.H{
		"auth_required": h.authMgr.Required(),
		"authenticated": authenticated,
		"private_mode":  h.privateMode && h.authMgr.Required(),
		"mode":          h.authMgr.Mode(),
	})
}

func (h *AuthHandler) Login(c *gin.Context) {
	clientIP := c.ClientIP()
	now := time.Now()
	if allowed, retrySec := h.limiter.check(clientIP, now); !allowed {
		c.Header("Retry-After", fmt.Sprintf("%d", retrySec))
		fail(c, http.StatusTooManyRequests, fmt.Sprintf("too many failed login attempts; retry in %d seconds", retrySec))
		return
	}

	var req struct {
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid login payload")
		return
	}

	token, expiresAt, err := h.authMgr.Login(req.Password)
	if err != nil {
		h.limiter.recordFailure(clientIP, now)
		fail(c, http.StatusUnauthorized, "invalid admin password")
		return
	}
	h.limiter.reset(clientIP)

	secure := isHTTPSRequest(c)
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(auth.CookieName, token, h.authMgr.TokenTTLSeconds(), "/", "", secure, true)

	ok(c, gin.H{
		"token":      token,
		"expires_at": expiresAt,
		"mode":       h.authMgr.Mode(),
	})
}

func (h *AuthHandler) Logout(c *gin.Context) {
	h.authMgr.Revoke(extractAuthToken(c))
	secure := isHTTPSRequest(c)
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(auth.CookieName, "", -1, "/", "", secure, true)
	ok(c, gin.H{"logged_out": true})
}

func isHTTPSRequest(c *gin.Context) bool {
	return c.Request.TLS != nil || c.GetHeader("X-Forwarded-Proto") == "https"
}
