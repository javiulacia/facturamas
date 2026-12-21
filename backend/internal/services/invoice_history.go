package services

import (
	"context"
	"errors"
	"math"
	"strings"
	"time"

	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type HistoryClient struct {
	ID    string `json:"id,omitempty"`
	Name  string `json:"name"`
	TaxID string `json:"taxId"`
}

type HistoryLine struct {
	Description string  `json:"description"`
	Quantity    float64 `json:"quantity"`
	UnitPrice   float64 `json:"unitPrice"`
}

// This response is intentionally independent of the full invoice, emitter,
// customer and line structs. New private fields must not be exposed by default.
type HistoryInvoice struct {
	ID          string               `json:"id"`
	ProfileID   string               `json:"profileId"`
	Number      string               `json:"number"`
	IssueDate   string               `json:"issueDate"`
	Status      domain.InvoiceStatus `json:"status"`
	Currency    string               `json:"currency"`
	BillingUnit domain.BillingUnit   `json:"billingUnit"`
	Client      HistoryClient        `json:"client"`
	Lines       []HistoryLine        `json:"lines"`
}

func (s *InvoiceService) History(ctx context.Context, id primitive.ObjectID) ([]HistoryInvoice, error) {
	if err := s.checkReportProfile(ctx, id); err != nil {
		return nil, err
	}
	rows, err := s.invoiceRepo.ListForHistory(ctx, id.Hex())
	if err != nil {
		return nil, err
	}
	history := make([]HistoryInvoice, 0, len(rows))
	for i := range rows {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		row := &rows[i]
		if row.ProfileID != id.Hex() || (row.Emitter.ProfileID != "" && row.Emitter.ProfileID != row.ProfileID) {
			return nil, errors.New("perfil de origen incorrecto")
		}
		if row.Status != domain.InvoiceIssued && row.Status != domain.InvoicePaid {
			continue
		}
		// Never guess a unit or currency for an old price.
		switch row.BillingUnit {
		case domain.BillingUnitHours, domain.BillingUnitDays, domain.BillingUnitService:
		default:
			continue
		}
		currency := strings.ToUpper(strings.TrimSpace(row.Currency))
		if len(currency) != 3 || strings.Trim(currency, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") != "" ||
			row.ID.IsZero() || row.IssueDate.IsZero() || strings.TrimSpace(row.Number) == "" {
			return nil, errors.New("factura de origen incorrecta")
		}
		lines := make([]HistoryLine, 0, len(row.Lines))
		for _, line := range row.Lines {
			if math.IsNaN(line.Quantity) || math.IsNaN(line.UnitPrice) || math.Abs(line.Quantity) > 1e10 ||
				line.UnitPrice < 0 || line.UnitPrice > 1e10 {
				return nil, errors.New("importe del historial incorrecto")
			}
			if strings.TrimSpace(line.Description) == "" || line.Quantity == 0 {
				continue
			}
			lines = append(lines, HistoryLine{
				Description: line.Description, Quantity: line.Quantity, UnitPrice: line.UnitPrice,
			})
		}
		if len(lines) > 0 {
			history = append(history, HistoryInvoice{
				ID: row.ID.Hex(), ProfileID: row.ProfileID, Number: row.Number,
				IssueDate: row.IssueDate.Format(time.DateOnly), Status: row.Status,
				Currency: currency, BillingUnit: row.BillingUnit,
				Client: HistoryClient{ID: row.Client.ID, Name: row.Client.Name, TaxID: row.Client.TaxID},
				Lines:  lines,
			})
		}
	}
	return history, nil
}
