package api

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/auth"
)

// CORSMiddleware permits cross-origin requests for local frontend dev servers and configured origins.
func CORSMiddleware(allowedOrigins []string) gin.HandlerFunc {
	allowAll := false
	originSet := make(map[string]struct{}, len(allowedOrigins))
	for _, o := range allowedOrigins {
		if o == "*" {
			allowAll = true
		} else {
			originSet[o] = struct{}{}
		}
	}

	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" {
			if allowAll {
				// Echo explicit origin so cookies / credentials work smoothly during Vite dev.
				c.Header("Access-Control-Allow-Origin", origin)
				c.Header("Vary", "Origin")
				c.Header("Access-Control-Allow-Credentials", "true")
			} else if _, ok := originSet[origin]; ok {
				c.Header("Access-Control-Allow-Origin", origin)
				c.Header("Vary", "Origin")
				c.Header("Access-Control-Allow-Credentials", "true")
			}
		} else if allowAll {
			c.Header("Access-Control-Allow-Origin", "*")
		}

		c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		c.Header("Access-Control-Allow-Headers", "Origin, Content-Type, Accept, Authorization, X-Agent-Token, If-None-Match")
		c.Header("Access-Control-Expose-Headers", "ETag")
		c.Header("Access-Control-Max-Age", "43200")

		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// RequireAdmin verifies Bearer Token or HttpOnly Cookie when ADMIN_PASSWORD is enabled.
func RequireAdmin(authMgr *auth.Manager) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !authMgr.Required() {
			c.Next()
			return
		}
		token := extractAuthToken(c)
		if !authMgr.Verify(token) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, Envelope{
				Code:    http.StatusUnauthorized,
				Message: "authentication required",
				Data:    nil,
			})
			return
		}
		c.Next()
	}
}

func extractAuthToken(c *gin.Context) string {
	authHeader := strings.TrimSpace(c.GetHeader("Authorization"))
	if len(authHeader) > 7 && strings.EqualFold(authHeader[:7], "Bearer ") {
		return strings.TrimSpace(authHeader[7:])
	}
	if cookie, err := c.Cookie(auth.CookieName); err == nil && strings.TrimSpace(cookie) != "" {
		return strings.TrimSpace(cookie)
	}
	return ""
}
