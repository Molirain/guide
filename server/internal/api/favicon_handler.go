package api

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/service"
)

type FaviconHandler struct {
	favicon *service.FaviconService
}

func NewFaviconHandler(fav *service.FaviconService) *FaviconHandler {
	return &FaviconHandler{favicon: fav}
}

func (h *FaviconHandler) Get(c *gin.Context) {
	rawURL := c.Query("url")
	if rawURL == "" {
		fail(c, http.StatusBadRequest, "missing query parameter 'url'")
		return
	}
	res, err := h.favicon.Fetch(c.Request.Context(), rawURL)
	if err != nil {
		if errors.Is(err, service.ErrInvalidFaviconURL) {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		fail(c, http.StatusNotFound, "favicon unavailable")
		return
	}
	c.Header("Cache-Control", "public, max-age=604800")
	c.Data(http.StatusOK, res.ContentType, res.Data)
}
