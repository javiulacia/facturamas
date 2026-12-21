package handlers

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type reportStore struct {
	domain.ProfileRepository
	id    primitive.ObjectID
	rows  []domain.Invoice
	reads int
}

func (r *reportStore) GetByID(_ context.Context, id string) (*domain.Profile, error) {
	if id != r.id.Hex() {
		return nil, domain.ErrProfileNotFound
	}
	return &domain.Profile{ID: r.id}, nil
}

type reportInvoices struct {
	domain.InvoiceRepository
	store *reportStore
}

func (r reportInvoices) ListForReport(_ context.Context, profileID string) ([]domain.Invoice, error) {
	if profileID != r.store.id.Hex() {
		panic("missing profile scope")
	}
	r.store.reads++
	return r.store.rows, nil
}

func TestInvoiceReport(t *testing.T) {
	store := &reportStore{id: primitive.NewObjectID()}
	id := store.id.Hex()
	// Unimplemented repository methods and the schedule service have no
	// dependencies. A fallback to writes or issuing invoices fails this test.
	svc := services.NewInvoiceService(reportInvoices{store: store}, store, nil, nil)
	router := gin.New()
	const path = "/api/reports/invoices"
	router.GET(path, NewInvoiceHandler(svc, &services.InvoiceScheduleService{}).Report)
	read := func(query, profile string, want int) services.InvoiceReport {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, path+"?"+query, nil)
		req.Header.Set(profileHeader, profile)
		router.ServeHTTP(w, req)
		if w.Code != want || !json.Valid(w.Body.Bytes()) {
			t.Fatalf("unexpected %d for %q: %s", w.Code, query, w.Body.String())
		}
		if strings.Contains(w.Body.String(), "SENSITIVE") {
			t.Fatal("returned private fields")
		}
		var result services.InvoiceReport
		if want == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if result.Items == nil || result.Totals == nil || result.Ranking == nil {
				t.Fatal("missing collection")
			}
		}
		return result
	}
	t.Run("reject missing profile and unsafe or ambiguous filters", func(t *testing.T) {
		read("", "", 400)
		read("", primitive.NilObjectID.Hex(), 400)
		read("", primitive.NewObjectID().Hex(), 404)
		for _, query := range []string{
			"profileId=" + id, "from=2026-02-29", "to=2025-01-02&from=2025-01-03", "to=2026-01",
			"status=cancelled", "status=paid&status=issued", "min=1.001", "min=NaN", "min=1e6",
			"min=1%2C2", "min=", "client=%20", "client=%zz", "client=" + strings.Repeat("x", 251),
			"client=%CC%81", "metric=", "metric=profit", "metric=base&metric=vat",
		} {
			read(query, id, 400)
		}
		if store.reads != 0 {
			t.Fatal("read invoices on invalid request")
		}
	})
	now := time.Now()
	add := func(day int, currency, name, taxID string, amount float64, status domain.InvoiceStatus, due time.Time) {
		store.rows = append(store.rows, domain.Invoice{
			ID: primitive.NewObjectID(), ProfileID: id, Number: name, IssueDate: time.Date(2026, 1, day, 19, 30, 0, 0, time.UTC),
			Currency: currency, GrandTotal: amount, Status: status, DueDate: due, Notes: "SENSITIVE",
			Client: domain.ClientData{Name: name, TaxID: taxID, Email: "SENSITIVE"},
		})
	}
	past := now.AddDate(0, 0, -1)
	add(5, "USD", "Taller Norte", "B123", 99, domain.InvoicePaid, past)
	add(4, "EUR", "Estudio.*", "B234", 5, domain.InvoiceIssued, time.Time{})
	add(3, "EUR", "Taller Norte", "B123", .1, domain.InvoiceIssued, past)
	add(2, "eur", "Taller Antiguo", "b-1.23", .2, domain.InvoicePaid, past)
	add(1, "EUR", "Taller Norte", "B345", .25, domain.InvoiceIssued, now)
	// Neither the full report nor issued, overdue, totals and ranking may
	// treat an explicit legacy draft as a completed sale.
	add(1, "EUR", "Taller Norte", "B345", 250, domain.InvoiceDraft, past)
	t.Run("separate currencies, exact cents and distinct namesakes", func(t *testing.T) {
		r := read("", id, 200)
		if len(r.Items) != 5 || len(r.Totals) != 2 || len(r.Ranking) != 4 ||
			r.Totals[0].Amount != 5.55 || r.Totals[0].Count != 4 || r.Totals[0].Currency != "EUR" ||
			r.Totals[1].Currency != "USD" || r.Totals[1].Amount != 99 || r.Ranking[0].Amount != 5 ||
			r.Ranking[1].Amount != .3 || r.Ranking[1].Count != 2 || r.Ranking[1].Client.TaxID != "B123" ||
			r.Ranking[2].Client.TaxID != "B345" || r.Items[1].DueDate != "" {
			t.Fatalf("wrong amounts or grouping: %+v", r)
		}
	})
	for query, want := range map[string]int{
		"from=2026-01-02&to=2026-01-03": 2,
		"status=paid":                   2, "status=issued": 3, "status=overdue": 1,
		"client=B12": 2, "client=tALLer": 4, "client=.*": 1,
		"min=0.2": 3, "min=99": 0,
		"status=issued&min=0.10&client=norte&from=2026-01-01&to=2026-01-04": 1,
	} {
		r := read(query, id, 200)
		if len(r.Items) != want || (want == 0 && (len(r.Totals) > 0 || len(r.Ranking) > 0)) {
			t.Errorf("%s unexpected report: %+v", query, r)
		}
	}
	t.Run("selected metric controls threshold, sum and rank, preserving item amounts", func(t *testing.T) {
		saved := store.rows
		defer func() { store.rows = saved }()
		store.rows = nil
		add(3, "EUR", "Taller Álamo", "B101", 106, domain.InvoicePaid, past)
		add(2, "EUR", "Taller   Alamo", "B202", 108.90, domain.InvoiceIssued, past)
		add(1, "USD", "Taller Álamo", "B101", 11.25, domain.InvoiceIssued, past)
		store.rows[0].Subtotal, store.rows[0].VATAmount, store.rows[0].WithholdingAmount = 100, 21, 15
		store.rows[1].Subtotal, store.rows[1].VATAmount = 90, 18.90
		store.rows[2].Subtotal, store.rows[2].VATAmount, store.rows[2].WithholdingAmount = 10, 2, .75
		for _, tc := range []struct {
			metric        string
			eur, usd, top float64
			taxID         string
			minimum       string
		}{
			{"total", 214.90, 11.25, 108.90, "B202", "106"},
			{"base", 190, 10, 100, "B101", "90"},
			{"vat", 39.90, 2, 21, "B101", "18.90"},
			{"withholding", 15, .75, 15, "B101", "0.75"},
		} {
			q := "client=TALLER++alamo&metric=" + tc.metric
			r := read(q, id, 200)
			if len(r.Items) != 3 || len(r.Totals) != 2 || len(r.Ranking) != 3 ||
				r.Totals[0].Amount != tc.eur || r.Totals[1].Amount != tc.usd ||
				r.Ranking[0].Amount != tc.top || r.Ranking[0].Client.TaxID != tc.taxID {
				t.Fatalf("unexpected %s report: %+v", tc.metric, r)
			}
			item := r.Items[0]
			if item.Subtotal != 100 || item.VATAmount != 21 || item.WithholdingAmount != 15 || item.GrandTotal != 106 {
				t.Fatalf("metric %s changed the saved amounts: %+v", tc.metric, item)
			}
			filtered := read(q+"&min="+tc.minimum, id, 200)
			if len(filtered.Items) != 1 || filtered.Items[0].Client.TaxID != tc.taxID ||
				len(filtered.Totals) != 1 || filtered.Totals[0].Amount != tc.top {
				t.Fatalf("wrong minimum for %s: %+v", tc.metric, filtered)
			}
		}
		// Decomposed accents in the user's search still find both spellings.
		if r := read("client=A%CC%81lamo&metric=base&status=paid", id, 200); len(r.Items) != 1 || r.Items[0].Client.Name != "Taller Álamo" {
			t.Fatalf("search changed customer details: %+v", r)
		}
	})
	t.Run("fail closed on invalid source data", func(t *testing.T) {
		store.rows[1].VATAmount = math.NaN()
		read("metric=vat", id, 500)
		store.rows[1].VATAmount = 0
		store.rows[1].GrandTotal = math.Inf(1)
		read("", id, 500)
		store.rows[1].GrandTotal = 1
		store.rows[1].ProfileID = primitive.NewObjectID().Hex()
		read("", id, 500)
	})
}
