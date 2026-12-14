package config

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Config holds runtime configuration loaded from environment variables.
type Config struct {
	Host                   string
	Port                   string
	DataDir                string
	AdminPassword          string
	AuthSecret             string
	CORSOrigins            []string
	EnableMockNodes        bool
	MaxUploadMB            int64
	TelemetryRetentionDays int
	FaviconClientCert      string
	FaviconClientKey       string
	FaviconCACert          string
	GinMode                string
}

// Load parses environment variables and returns a validated Config.
func Load() *Config {
	host := getEnv("HOST", "0.0.0.0")
	port := getEnv("PORT", "8080")
	dataDir := resolveDataDir(os.Getenv("DATA_DIR"))
	adminPassword := strings.TrimSpace(os.Getenv("ADMIN_PASSWORD"))
	authSecret := strings.TrimSpace(os.Getenv("AUTH_SECRET"))
	enableMock := parseBool(os.Getenv("ENABLE_MOCK_NODES"))
	ginMode := getEnv("GIN_MODE", "debug")

	maxUploadMB := int64(15)
	if v := strings.TrimSpace(os.Getenv("MAX_UPLOAD_MB")); v != "" {
		if parsed, err := strconv.ParseInt(v, 10, 64); err == nil && parsed > 0 && parsed <= 100 {
			maxUploadMB = parsed
		}
	}

	retentionDays := 365
	if v := strings.TrimSpace(os.Getenv("TELEMETRY_RETENTION_DAYS")); v != "" {
		if parsed, err := strconv.Atoi(v); err == nil && parsed >= 7 && parsed <= 3650 {
			retentionDays = parsed
		}
	}

	faviconClientCert := strings.TrimSpace(os.Getenv("FAVICON_CLIENT_CERT"))
	faviconClientKey := strings.TrimSpace(os.Getenv("FAVICON_CLIENT_KEY"))
	faviconCACert := strings.TrimSpace(os.Getenv("FAVICON_CA_CERT"))

	corsRaw := strings.TrimSpace(os.Getenv("CORS_ORIGINS"))
	var corsOrigins []string
	if corsRaw == "" {
		corsOrigins = []string{"*"}
	} else {
		for _, item := range strings.Split(corsRaw, ",") {
			trimmed := strings.TrimSpace(item)
			if trimmed != "" {
				corsOrigins = append(corsOrigins, trimmed)
			}
		}
	}

	return &Config{
		Host:            host,
		Port:            port,
		DataDir:         dataDir,
		AdminPassword:   adminPassword,
		AuthSecret:      authSecret,
		CORSOrigins:     corsOrigins,
		EnableMockNodes:        enableMock,
		MaxUploadMB:            maxUploadMB,
		TelemetryRetentionDays: retentionDays,
		FaviconClientCert:      faviconClientCert,
		FaviconClientKey:       faviconClientKey,
		FaviconCACert:          faviconCACert,
		GinMode:                ginMode,
	}
}

func (c *Config) Addr() string {
	return c.Host + ":" + c.Port
}

func (c *Config) DBPath() string {
	return filepath.Join(c.DataDir, "focusguide.db")
}

func (c *Config) WallpapersDir() string {
	return filepath.Join(c.DataDir, "wallpapers")
}

func (c *Config) IconsDir() string {
	return filepath.Join(c.DataDir, "icons")
}

func (c *Config) CacheDir() string {
	return filepath.Join(c.DataDir, "cache")
}

func resolveDataDir(envVal string) string {
	if trimmed := strings.TrimSpace(envVal); trimmed != "" {
		return trimmed
	}
	// If running from server/ inside the Monorepo, use ../data automatically when present.
	if _, err := os.Stat("data"); os.IsNotExist(err) {
		if _, parentErr := os.Stat(filepath.Join("..", "data")); parentErr == nil {
			return filepath.Join("..", "data")
		}
	}
	return "data"
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func parseBool(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}
