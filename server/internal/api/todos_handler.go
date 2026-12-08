package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/model"
	"focusguide/server/internal/store"
)

type TodosHandler struct {
	store *store.Store
}

func NewTodosHandler(st *store.Store) *TodosHandler {
	return &TodosHandler{store: st}
}

func (h *TodosHandler) List(c *gin.Context) {
	items, err := h.store.ListTodos(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, items)
}

func (h *TodosHandler) Create(c *gin.Context) {
	var req model.Todo
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid todo payload: "+err.Error())
		return
	}
	item, err := h.store.CreateTodo(c.Request.Context(), req)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	created(c, item)
}

func (h *TodosHandler) Update(c *gin.Context) {
	id := c.Param("id")
	var patch store.TodoPatch
	if err := c.ShouldBindJSON(&patch); err != nil {
		fail(c, http.StatusBadRequest, "invalid todo patch: "+err.Error())
		return
	}
	item, err := h.store.UpdateTodo(c.Request.Context(), id, patch)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, item)
}

func (h *TodosHandler) Delete(c *gin.Context) {
	id := c.Param("id")
	if err := h.store.DeleteTodo(c.Request.Context(), id); err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, gin.H{"id": id, "deleted": true})
}
