package api

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/auth"
)

// SecurityHeadersMiddleware attaches baseline HTTP security headers to every response.
func SecurityHeadersMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "SAMEORIGIN")
		c.Header("Referrer-Policy", "strict-origin-when-cross-origin")
		c.Header("Permissions-Policy", "camera=(), microphone=(), geolocation=(self)")
		c.Next()
	}
}

// CORSMiddleware enforces strict credentialed CORS:
//   - Only explicitly whitelisted origins (or same-origin requests) receive Access-Control-Allow-Credentials: true.
//   - When CORS_ORIGINS contains "*", non-whitelisted cross-origin requests receive "*" WITHOUT credentials,
//     preventing arbitrary third-party websites from stealing authenticated data via credentialed fetch().
func CORSMiddleware(allowedOrigins []string) gin.HandlerFunc {
	allowAll := false
	originSet := make(map[string]struct{}, len(allowedOrigins))
	for _, o := range allowedOrigins {
		trimmed := strings.TrimSpace(o)
		if trimmed == "*" {
			allowAll = true
		} else if trimmed != "" {
			originSet[strings.ToLower(trimmed)] = struct{}{}
		}
	}

	return func(c *gin.Context) {
		origin := strings.TrimSpace(c.GetHeader("Origin"))
		if origin != "" {
			lowerOrigin := strings.ToLower(origin)
			_, explicitlyAllowed := originSet[lowerOrigin]
			if explicitlyAllowed || isSameOriginHost(origin, c.Request.Host) {
				c.Header("Access-Control-Allow-Origin", origin)
				c.Header("Vary", "Origin")
				c.Header("Access-Control-Allow-Credentials", "true")
			} else if allowAll {
				// Wildcard without credentials: safe for anonymous public reads, blocks credentialed CSRF/data-exfil.
				c.Header("Access-Control-Allow-Origin", "*")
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

func isSameOriginHost(originHeader, reqHost string) bool {
	if originHeader == "" || reqHost == "" {
		return false
	}
	u, err := url.Parse(originHeader)
	if err != nil || u.Host == "" {
		return false
	}
	return strings.EqualFold(u.Host, reqHost)
}

// isAllowedWSOrigin validates browser WebSocket Origin headers against same-origin or explicit CORS_ORIGINS.
// Non-browser clients (no Origin header) are permitted.
func isAllowedWSOrigin(r *http.Request, allowedOrigins []string) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	if isSameOriginHost(origin, r.Host) {
		return true
	}
	lowerOrigin := strings.ToLower(origin)
	for _, allowed := range allowedOrigins {
		trimmed := strings.TrimSpace(allowed)
		if trimmed != "" && trimmed != "*" && strings.ToLower(trimmed) == lowerOrigin {
			return true
		}
	}
	return false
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
