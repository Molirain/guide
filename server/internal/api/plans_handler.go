package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/model"
	"focusguide/server/internal/store"
)

type PlansHandler struct {
	store *store.Store
}

func NewPlansHandler(st *store.Store) *PlansHandler {
	return &PlansHandler{store: st}
}

func (h *PlansHandler) List(c *gin.Context) {
	items, err := h.store.ListPlans(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, items)
}

func (h *PlansHandler) Create(c *gin.Context) {
	var req model.Plan
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid plan payload: "+err.Error())
		return
	}
	item, err := h.store.CreatePlan(c.Request.Context(), req)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	created(c, item)
}

func (h *PlansHandler) Update(c *gin.Context) {
	id := c.Param("id")
	var patch store.PlanPatch
	if err := c.ShouldBindJSON(&patch); err != nil {
		fail(c, http.StatusBadRequest, "invalid plan patch: "+err.Error())
		return
	}
	item, err := h.store.UpdatePlan(c.Request.Context(), id, patch)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, item)
}

func (h *PlansHandler) Delete(c *gin.Context) {
	id := c.Param("id")
	if err := h.store.DeletePlan(c.Request.Context(), id); err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, gin.H{"id": id, "deleted": true})
}

func (h *PlansHandler) ClearCompleted(c *gin.Context) {
	deletedCount, err := h.store.ClearCompletedPlans(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, gin.H{"deleted_count": deletedCount})
}
