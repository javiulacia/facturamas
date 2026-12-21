package handlers

import (
	"errors"
	"net/http"

	"facturamas-api/internal/domain"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// History has no query or default scope. Its only profile selector is the
// canonical header on an authenticated read, never a renderer-supplied filter.
func (h *InvoiceHandler) History(c *gin.Context) {
	raw := c.GetHeader(profileHeader)
	id, err := primitive.ObjectIDFromHex(raw)
	if err != nil || id.IsZero() || id.Hex() != raw || len(c.Request.Header.Values(profileHeader)) != 1 || c.Request.URL.RawQuery != "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Selecciona un perfil para consultar el historial."})
		return
	}
	history, err := h.service.History(c.Request.Context(), id)
	if errors.Is(err, domain.ErrProfileNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "El perfil no está disponible."})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "No se pudo consultar el historial del perfil."})
		return
	}
	c.JSON(http.StatusOK, history)
}
