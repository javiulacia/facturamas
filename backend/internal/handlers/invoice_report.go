package handlers

import (
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

var reportMinimum = regexp.MustCompile(`^-?[0-9]{1,14}(\.[0-9]{1,2})?$`)

func parseReportFilter(raw string) (services.ReportFilter, bool) {
	var filter services.ReportFilter
	q, err := url.ParseQuery(raw)
	if err != nil {
		return filter, false
	}
	for name, values := range q {
		if len(values) != 1 || strings.TrimSpace(values[0]) == "" {
			return filter, false
		}
		value := values[0]
		switch name {
		case "from", "to":
			if _, err := time.Parse(time.DateOnly, value); err != nil {
				return filter, false
			}
		case "status":
			if value != "paid" && value != "issued" && value != "overdue" {
				return filter, false
			}
		case "metric":
			switch value {
			case "total", "base", "vat", "withholding":
				filter.Metric = value
			default:
				return filter, false
			}
		case "client":
			if !utf8.ValidString(value) || utf8.RuneCountInString(value) > 250 || services.ReportSearchText(value) == "" {
				return filter, false
			}
		case "min":
			if !reportMinimum.MatchString(value) {
				return filter, false
			}
			units, decimals, _ := strings.Cut(value, ".")
			cents, err := strconv.ParseInt(units+(decimals + "00")[:2], 10, 64)
			if err != nil {
				return filter, false
			}
			filter.MinCents = &cents
		default:
			return filter, false
		}
	}
	filter.From, filter.To = q.Get("from"), q.Get("to")
	filter.Status, filter.Client = q.Get("status"), strings.TrimSpace(q.Get("client"))
	return filter, filter.To == "" || filter.From <= filter.To
}

// Report deliberately bypasses ListInvoices, whose normal UI workflow issues
// due schedules. The profile must always be explicit, even on a single Mac.
func (h *InvoiceHandler) Report(c *gin.Context) {
	id, err := primitive.ObjectIDFromHex(strings.TrimSpace(c.GetHeader(profileHeader)))
	if err != nil || id.IsZero() || len(c.Request.Header.Values(profileHeader)) != 1 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Selecciona un perfil para consultar sus facturas."})
		return
	}
	filter, ok := parseReportFilter(c.Request.URL.RawQuery)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Revisa las fechas, el cliente, el estado y los importes del informe."})
		return
	}
	report, err := h.service.Report(c.Request.Context(), id, filter, time.Now())
	if errors.Is(err, domain.ErrProfileNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "El perfil no está disponible."})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "No se pudo calcular el informe de facturas."})
		return
	}
	c.JSON(http.StatusOK, report)
}
