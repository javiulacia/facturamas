package handlers

import (
	"errors"
	"mime"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
)

func (h *InvoiceHandler) DownloadInvoiceZIP(c *gin.Context) {
	var request struct {
		IDs        []string `json:"ids"`
		ClientName string   `json:"clientName"`
		TaxID      string   `json:"taxId"`
	}
	profileID := strings.TrimSpace(c.GetHeader(profileHeader))
	if err := c.ShouldBindJSON(&request); err != nil || profileID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Selecciona un perfil y las facturas de un cliente."})
		return
	}

	// Do not start the download until every document and the central directory
	// are complete. A failed request must never leave the user a partial ZIP.
	file, err := os.CreateTemp("", "facturamas-*.zip")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "No se pudo crear el archivo temporal."})
		return
	}
	defer os.Remove(file.Name())
	defer file.Close()

	name, err := h.service.WriteInvoiceZIP(c.Request.Context(), file, profileID, request.ClientName, request.TaxID, request.IDs)
	if errors.Is(err, services.ErrInvoiceSelection) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Revisa la selección. Todas las facturas deben pertenecer al mismo cliente y perfil."})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "No se pudieron preparar todos los PDF. Vuelve a intentarlo."})
		return
	}
	c.Header("Content-Type", "application/zip")
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	c.Header("Cache-Control", "no-store")
	c.Header("X-Archive-Name", url.PathEscape(name))
	c.Header("Access-Control-Expose-Headers", "X-Archive-Name, Content-Disposition")
	http.ServeContent(c.Writer, c.Request, name, time.Time{}, file)
}
