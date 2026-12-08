package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/auth"
)

type AuthHandler struct {
	authMgr *auth.Manager
}

func NewAuthHandler(authMgr *auth.Manager) *AuthHandler {
	return &AuthHandler{authMgr: authMgr}
}

func (h *AuthHandler) Status(c *gin.Context) {
	token := extractAuthToken(c)
	authenticated := !h.authMgr.Required() || h.authMgr.Verify(token)
	ok(c, gin.H{
		"auth_required": h.authMgr.Required(),
		"authenticated": authenticated,
		"mode":          h.authMgr.Mode(),
	})
}

func (h *AuthHandler) Login(c *gin.Context) {
	var req struct {
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid login payload")
		return
	}

	token, expiresAt, err := h.authMgr.Login(req.Password)
	if err != nil {
		fail(c, http.StatusUnauthorized, "invalid admin password")
		return
	}

	secure := c.Request.TLS != nil || c.GetHeader("X-Forwarded-Proto") == "https"
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(auth.CookieName, token, h.authMgr.TokenTTLSeconds(), "/", "", secure, true)

	ok(c, gin.H{
		"token":      token,
		"expires_at": expiresAt,
		"mode":       h.authMgr.Mode(),
	})
}

func (h *AuthHandler) Logout(c *gin.Context) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(auth.CookieName, "", -1, "/", "", false, true)
	ok(c, gin.H{"logged_out": true})
}
