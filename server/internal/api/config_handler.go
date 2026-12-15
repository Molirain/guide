package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/model"
	"focusguide/server/internal/store"
)

type ConfigHandler struct {
	store         *store.Store
	onConfigSaved func(model.AppConfig)
}

func NewConfigHandler(st *store.Store, onConfigSaved func(model.AppConfig)) *ConfigHandler {
	return &ConfigHandler{
		store:         st,
		onConfigSaved: onConfigSaved,
	}
}

func (h *ConfigHandler) GetConfig(c *gin.Context) {
	cfg, err := h.store.GetConfig(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, cfg)
}

func (h *ConfigHandler) UpdateConfig(c *gin.Context) {
	var cfg model.AppConfig
	if err := c.ShouldBindJSON(&cfg); err != nil {
		fail(c, http.StatusBadRequest, "invalid config payload: "+err.Error())
		return
	}
	saved, err := h.store.SaveConfig(c.Request.Context(), cfg)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	if h.onConfigSaved != nil {
		h.onConfigSaved(saved)
	}
	ok(c, saved)
}

func (h *ConfigHandler) Export(c *gin.Context) {
	bundle, err := h.store.ExportAll(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	if c.Query("download") == "1" || c.Query("download") == "true" {
		c.Header("Content-Disposition", `attachment; filename="focusguide-backup.json"`)
	}
	ok(c, bundle)
}

func (h *ConfigHandler) Import(c *gin.Context) {
	var bundle model.ExportBundle
	if err := c.ShouldBindJSON(&bundle); err != nil {
		fail(c, http.StatusBadRequest, "invalid import JSON: "+err.Error())
		return
	}
	if err := h.store.ImportAll(c.Request.Context(), bundle); err != nil {
		handleStoreErr(c, err)
		return
	}
	exported, err := h.store.ExportAll(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	if h.onConfigSaved != nil {
		h.onConfigSaved(exported.Config)
	}
	ok(c, exported)
}
