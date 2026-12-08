package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/model"
	"focusguide/server/internal/store"
)

type BookmarksHandler struct {
	store *store.Store
}

func NewBookmarksHandler(st *store.Store) *BookmarksHandler {
	return &BookmarksHandler{store: st}
}

func (h *BookmarksHandler) List(c *gin.Context) {
	items, err := h.store.ListBookmarks(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, items)
}

func (h *BookmarksHandler) Create(c *gin.Context) {
	var req model.Bookmark
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid bookmark payload: "+err.Error())
		return
	}
	item, err := h.store.CreateBookmark(c.Request.Context(), req)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	created(c, item)
}

func (h *BookmarksHandler) Update(c *gin.Context) {
	id := c.Param("id")
	var req model.Bookmark
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid bookmark payload: "+err.Error())
		return
	}
	item, err := h.store.UpdateBookmark(c.Request.Context(), id, req)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, item)
}

func (h *BookmarksHandler) Delete(c *gin.Context) {
	id := c.Param("id")
	deleteChildren := c.Query("delete_children") == "true" || c.Query("delete_children") == "1"
	if err := h.store.DeleteBookmark(c.Request.Context(), id, deleteChildren); err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, gin.H{"id": id, "deleted": true})
}

func (h *BookmarksHandler) Reorder(c *gin.Context) {
	var req struct {
		Items []model.BookmarkReorderItem `json:"items"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid reorder payload: "+err.Error())
		return
	}
	if err := h.store.ReorderBookmarks(c.Request.Context(), req.Items); err != nil {
		handleStoreErr(c, err)
		return
	}
	items, err := h.store.ListBookmarks(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, items)
}
