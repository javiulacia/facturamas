package handlers

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type SettingsHandler struct {
	service *services.SettingsService
}

func NewSettingsHandler(service *services.SettingsService) *SettingsHandler {
	return &SettingsHandler{
		service: service,
	}
}

// GetSettings retrieves current settings
func (h *SettingsHandler) GetSettings(c *gin.Context) {
	settings, err := h.service.GetSettings(c.Request.Context(), getProfileID(c))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, settings)
}

// UpdateSettings updates settings
func (h *SettingsHandler) UpdateSettings(c *gin.Context) {
	// The upload is request-only. Only the resulting local URL belongs in
	// the profile, response, issuer snapshots and backup metadata.
	var input struct {
		domain.Settings
		LogoData json.RawMessage `json:"logoData"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Revisa los datos de configuración."})
		return
	}
	if metadata, err := json.Marshal(input.Settings); err != nil || len(metadata) > 4<<20 {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "La configuración supera los 4 MiB."})
		return
	}
	profileID := getProfileID(c)
	var logo []byte
	if input.LogoData != nil {
		id, err := primitive.ObjectIDFromHex(strings.TrimSpace(c.GetHeader(profileHeader)))
		if err != nil || id.IsZero() || len(c.Request.Header.Values(profileHeader)) != 1 || (!input.ID.IsZero() && input.ID != id) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Selecciona un perfil válido para guardar el logotipo."})
			return
		}
		var encoded string
		if err := json.Unmarshal(input.LogoData, &encoded); err != nil || encoded == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Selecciona un archivo de logotipo válido."})
			return
		}
		logo, err = base64.StdEncoding.Strict().DecodeString(encoded)
		if err != nil || len(logo) == 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "No se pudo leer el archivo de logotipo."})
			return
		}
	}
	if err := h.service.UpdateSettings(c.Request.Context(), profileID, &input.Settings, logo); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, input.Settings)
}

// ResetInvoices clears the invoices collection and resets numbering.
func (h *SettingsHandler) ResetInvoices(c *gin.Context) {
	if err := h.service.ResetInvoices(c.Request.Context(), getProfileID(c)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "invoices reset completed"})
}

// ResetClients clears the clients collection.
func (h *SettingsHandler) ResetClients(c *gin.Context) {
	if err := h.service.ResetClients(c.Request.Context(), getProfileID(c)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "clients reset completed"})
}

// ResetContacts clears the contacts collection.
func (h *SettingsHandler) ResetContacts(c *gin.Context) {
	if err := h.service.ResetContacts(c.Request.Context(), getProfileID(c)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "contacts reset completed"})
}

func (h *SettingsHandler) ExportBackup(c *gin.Context) {
	var backup *domain.BackupData
	var err error
	switch scope, present := c.GetQuery("scope"); {
	case !present:
		backup, err = h.service.ExportBackup(c.Request.Context())
	case scope == "profile":
		backup, err = h.service.ExportProfileBackup(c.Request.Context(), strings.TrimSpace(c.GetHeader(profileHeader)))
		if err == services.ErrInvalidProfile {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Selecciona un perfil válido para la copia."})
			return
		}
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "Tipo de copia no válido."})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	filename := fmt.Sprintf("facturamas-backup-%s.json", backup.ExportedAt.Format("2006-01-02"))
	if backup.Scope == "profile" {
		c.Header("Access-Control-Expose-Headers", "X-Facturamas-Profile-Id, X-Facturamas-Profile-Name, X-Facturamas-Backup-Version")
		c.Header("X-Facturamas-Profile-Id", backup.ProfileID)
		c.Header("X-Facturamas-Profile-Name", url.PathEscape(backup.Profiles[0].Name))
		filename = fmt.Sprintf("facturamas-%s-%s.json", backup.ProfileID, backup.ExportedAt.Format("2006-01-02-150405"))
	}
	c.Header("X-Facturamas-Backup-Version", fmt.Sprint(backup.Version))
	c.Header("Cache-Control", "no-store")
	c.Header("Content-Type", "application/json")
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s\"", filename))
	c.JSON(http.StatusOK, backup)
}

func (h *SettingsHandler) ImportBackup(c *gin.Context) {
	var backup domain.BackupData
	if err := c.ShouldBindJSON(&backup); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Match the exact scope confirmed by the user, even for malformed JSON
	// where multiple property names decode into the same Go field.
	if scope, present := c.GetQuery("scope"); present &&
		(scope != "profile" || backup.Scope != scope || c.Query("profileId") != backup.ProfileID) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "La copia no corresponde al perfil seleccionado."})
		return
	}

	if err := h.service.ImportBackup(c.Request.Context(), &backup); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "backup imported successfully"})
}
