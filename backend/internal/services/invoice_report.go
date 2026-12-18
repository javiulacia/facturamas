package services

import (
	"cmp"
	"context"
	"errors"
	"math"
	"slices"
	"strings"
	"time"

	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type ReportFilter struct {
	From, To, Status, Client string
	MinCents                 *int64
}

type ReportClient struct {
	Name  string `json:"name"`
	TaxID string `json:"taxId"`
}

type ReportItem struct {
	ID         string               `json:"id"`
	Number     string               `json:"number"`
	ProfileID  string               `json:"profileId"`
	Client     ReportClient         `json:"client"`
	IssueDate  string               `json:"issueDate"`
	DueDate    string               `json:"dueDate"`
	Status     domain.InvoiceStatus `json:"status"`
	Currency   string               `json:"currency"`
	GrandTotal float64              `json:"grandTotal"`
}

type ReportTotal struct {
	Currency string  `json:"currency"`
	Count    int     `json:"count"`
	Amount   float64 `json:"amount"`
	cents    int64
}

type ReportRank struct {
	ReportTotal
	Client ReportClient `json:"client"`
}

type InvoiceReport struct {
	Items   []ReportItem  `json:"items"`
	Totals  []ReportTotal `json:"totals"`
	Ranking []ReportRank  `json:"ranking"`
}

// Only present amounts for which adjacent cents remain distinguishable in
// the renderer. Accumulate in integers, never by summing floating point euros.
const maxReportCents = (1 << 52) - 1

func (sum *ReportTotal) add(cents int64) bool {
	sum.Count++
	sum.cents += cents
	sum.Amount = float64(sum.cents) / 100
	return sum.cents >= -maxReportCents && sum.cents <= maxReportCents
}

func reportClientKey(client domain.ClientData) string {
	if taxID := normalizedTaxID(client.TaxID); taxID != "" {
		return "tax:" + taxID
	}
	if client.ID != "" {
		return "id:" + client.ID
	}
	return "name:" + strings.ToLower(strings.Join(strings.Fields(client.Name), " "))
}

func (s *InvoiceService) Report(ctx context.Context, id primitive.ObjectID, filter ReportFilter, now time.Time) (*InvoiceReport, error) {
	if id.IsZero() {
		return nil, domain.ErrProfileNotFound
	}
	profile, err := s.profileRepo.GetByID(ctx, id.Hex())
	if err != nil {
		return nil, err
	}
	if profile == nil || profile.ID != id {
		return nil, domain.ErrProfileNotFound
	}
	rows, err := s.invoiceRepo.ListForReport(ctx, id.Hex())
	if err != nil {
		return nil, err
	}

	type group struct{ currency, client string }
	totals := make(map[string]*ReportTotal)
	ranking := make(map[group]*ReportRank)
	report := &InvoiceReport{Items: []ReportItem{}, Totals: []ReportTotal{}, Ranking: []ReportRank{}}
	today := now.Format(time.DateOnly)
	needle := strings.ToLower(filter.Client)
	for i := range rows {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		inv := &rows[i]
		if inv.ProfileID != id.Hex() {
			return nil, errors.New("factura de otro perfil")
		}
		issued := inv.IssueDate.Format(time.DateOnly)
		if issued < filter.From || (filter.To != "" && issued > filter.To) {
			continue
		}
		due := ""
		if !inv.DueDate.IsZero() {
			due = inv.DueDate.Format(time.DateOnly)
		}
		status := normalizeInvoiceStatus(inv.Status)
		if filter.Status == "overdue" {
			if status != domain.InvoiceIssued || due == "" || due >= today {
				continue
			}
		} else if filter.Status != "" && string(status) != filter.Status {
			continue
		}
		if needle != "" && !strings.Contains(strings.ToLower(inv.Client.Name), needle) &&
			!strings.Contains(strings.ToLower(inv.Client.TaxID), needle) {
			continue
		}
		rounded := math.Round(inv.GrandTotal * 100)
		if math.IsNaN(rounded) || math.Abs(rounded) > maxReportCents {
			return nil, errors.New("importe fuera de rango")
		}
		cents := int64(rounded)
		if filter.MinCents != nil && cents <= *filter.MinCents {
			continue
		}
		currency := strings.ToUpper(strings.TrimSpace(inv.Currency))
		if len(currency) != 3 || strings.Trim(currency, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") != "" {
			return nil, errors.New("moneda no válida")
		}
		client := ReportClient{Name: inv.Client.Name, TaxID: inv.Client.TaxID}
		key := group{currency, reportClientKey(inv.Client)}
		if totals[currency] == nil {
			totals[currency] = &ReportTotal{Currency: currency}
		}
		if ranking[key] == nil {
			// Rows are newest first. Show the most recent matching name.
			ranking[key] = &ReportRank{ReportTotal: ReportTotal{Currency: currency}, Client: client}
		}
		if !totals[currency].add(cents) || !ranking[key].add(cents) {
			return nil, errors.New("total fuera de rango")
		}
		report.Items = append(report.Items, ReportItem{
			ID: inv.ID.Hex(), Number: inv.Number, ProfileID: inv.ProfileID, Client: client,
			IssueDate: issued, DueDate: due, Status: status,
			Currency: currency, GrandTotal: float64(cents) / 100,
		})
	}
	for _, total := range totals {
		report.Totals = append(report.Totals, *total)
	}
	for _, rank := range ranking {
		report.Ranking = append(report.Ranking, *rank)
	}
	slices.SortFunc(report.Totals, func(a, b ReportTotal) int { return cmp.Compare(a.Currency, b.Currency) })
	slices.SortFunc(report.Ranking, func(a, b ReportRank) int {
		return cmp.Or(cmp.Compare(a.Currency, b.Currency), cmp.Compare(b.cents, a.cents),
			cmp.Compare(a.Client.Name, b.Client.Name), cmp.Compare(a.Client.TaxID, b.Client.TaxID))
	})
	return report, nil
}
