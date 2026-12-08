package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/model"
	"focusguide/server/internal/store"
)

type CountdownsHandler struct {
	store *store.Store
}

func NewCountdownsHandler(st *store.Store) *CountdownsHandler {
	return &CountdownsHandler{store: st}
}

func (h *CountdownsHandler) List(c *gin.Context) {
	items, err := h.store.ListCountdowns(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, items)
}

func (h *CountdownsHandler) Create(c *gin.Context) {
	var req model.Countdown
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid countdown payload: "+err.Error())
		return
	}
	item, err := h.store.CreateCountdown(c.Request.Context(), req)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	created(c, item)
}

func (h *CountdownsHandler) Update(c *gin.Context) {
	id := c.Param("id")
	var patch store.CountdownPatch
	if err := c.ShouldBindJSON(&patch); err != nil {
		fail(c, http.StatusBadRequest, "invalid countdown patch: "+err.Error())
		return
	}
	item, err := h.store.UpdateCountdown(c.Request.Context(), id, patch)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, item)
}

func (h *CountdownsHandler) Delete(c *gin.Context) {
	id := c.Param("id")
	if err := h.store.DeleteCountdown(c.Request.Context(), id); err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, gin.H{"id": id, "deleted": true})
}
