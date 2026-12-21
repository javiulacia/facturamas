package middleware

import (
	"crypto/subtle"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// The instance identifier returned by /health is public. Each unlock creates
// a separate random credential which is never sent back to the renderer.
func DesktopSession(token string) gin.HandlerFunc {
	return func(c *gin.Context) {
		provided := c.GetHeader("X-Facturamas-Token")
		if token == "" || subtle.ConstantTimeCompare([]byte(token), []byte(provided)) != 1 {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "Desbloquea Facturamas para continuar."})
			return
		}
		c.Request.Header.Del("X-Facturamas-Token")
		c.Next()
	}
}

func RequestLimits() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Cache-Control", "no-store")
		if strings.HasPrefix(c.FullPath(), "/api/settings/reset-") && strings.TrimSpace(c.GetHeader("X-Profile-Id")) == "" {
			c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "Selecciona un perfil antes de eliminar datos."})
			return
		}
		limit := int64(4 << 20)
		if c.Request.Method == http.MethodPut && c.FullPath() == "/api/settings" {
			// A 5 MiB logo takes just under 7 MiB in base64. As with receipts,
			// the handler enforces the original limit on the remaining fields.
			limit += 7 << 20
		}
		if (c.Request.Method == http.MethodPost && c.FullPath() == "/api/expenses") ||
			(c.Request.Method == http.MethodPut && c.FullPath() == "/api/expenses/:id") {
			// A 6 MiB attachment expands to 8 MiB in JSON. The handler also
			// limits the record metadata separately after removing the file.
			limit += 8 << 20
		}
		if c.FullPath() == "/api/settings/import-backup" {
			// Includes base64 attachments. Do not buffer the request in middleware.
			limit = 512 << 20
		}
		if c.Request.ContentLength > limit {
			c.AbortWithStatusJSON(http.StatusRequestEntityTooLarge, gin.H{"error": "El archivo o la petición supera el tamaño permitido."})
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		c.Next()
	}
}
