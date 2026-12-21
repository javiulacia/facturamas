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
	"facturamas-api/internal/middleware"
	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type historyInvoices struct {
	domain.InvoiceRepository
	store *reportStore
}

func (r historyInvoices) ListForHistory(_ context.Context, profileID string) ([]domain.Invoice, error) {
	if profileID != r.store.id.Hex() {
		panic("missing history scope")
	}
	r.store.reads++
	return r.store.rows, nil
}

func TestInvoiceHistory(t *testing.T) {
	store := &reportStore{id: primitive.NewObjectID()}
	id, other := store.id.Hex(), primitive.NewObjectID().Hex()
	// No schedule service, default profile resolver, invoice list or writes.
	svc := services.NewInvoiceService(historyInvoices{store: store}, store, nil, nil)
	router := gin.New()
	const path = "/api/reports/history"
	const token = "test-only"
	router.Use(middleware.DesktopSession(token), middleware.RequestLimits())
	router.GET(path, NewInvoiceHandler(svc, nil).History)
	request := func(method, query, credential string, want int, profiles ...string) string {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, path+query, nil)
		req.Header.Set("X-Facturamas-Token", credential)
		for _, profile := range profiles {
			req.Header.Add(profileHeader, profile)
		}
		router.ServeHTTP(w, req)
		if w.Code != want || strings.Contains(w.Body.String(), "PRIVATE") {
			t.Fatalf("unexpected history response for %s %s: %d", method, query, w.Code)
		}
		if want == http.StatusOK && w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("history is cacheable")
		}
		return w.Body.String()
	}
	t.Run("requires an authorized GET and one explicit scope", func(t *testing.T) {
		request("GET", "", "", 401, id)
		request("GET", "", "invalid", 401, id)
		request("POST", "", token, 404, id)
		request("GET", "", token, 400)
		request("GET", "", token, 400, id, id)
		request("GET", "", token, 400, id, other)
		request("GET", "", token, 400, primitive.NilObjectID.Hex())
		request("GET", "", token, 400, "malformed")
		request("GET", "", token, 400, id+" ")
		request("GET", "", token, 404, other)
		request("GET", "?profileId="+id, token, 400)
		request("GET", "?profileId="+other, token, 400, id)
		request("GET", "?status=draft", token, 400, id)
		if store.reads != 0 {
			t.Fatal("read history before authorization or profile validation")
		}
		if data := request("GET", "", token, 200, id); data != "[]" {
			t.Fatalf("empty history must be an array, got %q", data)
		}
	})
	row := domain.Invoice{
		ID: primitive.NewObjectID(), ProfileID: id, Number: "TEST-1",
		IssueDate: time.Date(2026, 2, 4, 0, 0, 0, 0, time.UTC), Status: domain.InvoicePaid,
		Client:      domain.ClientData{ID: "test", Name: "Estudio", TaxID: "TEST", Address: "PRIVATE", Email: "PRIVATE"},
		Emitter:     domain.EmitterData{ProfileID: id, Name: "PRIVATE", IBAN: "PRIVATE"},
		BillingUnit: domain.BillingUnitHours, Currency: "eur", Notes: "PRIVATE", PDFFilename: "PRIVATE",
		Lines: []domain.InvoiceLine{{Description: "Servicio", Quantity: 2, UnitPrice: 55.25, VAT: 21, Withholding: 15}},
	}
	t.Run("only projected paid and issued history", func(t *testing.T) {
		issued, draft, unknown := row, row, row
		issued.ID, issued.Number = primitive.NewObjectID(), "TEST-2"
		issued.Status, issued.Emitter.ProfileID = domain.InvoiceIssued, ""
		draft.Status, draft.Number = domain.InvoiceDraft, "PRIVATE"
		unknown.Status, unknown.Number = "invalid", "PRIVATE"
		store.rows = []domain.Invoice{row, draft, unknown, issued}
		var rows []map[string]any
		body := request("GET", "", token, 200, id)
		if err := json.Unmarshal([]byte(body), &rows); err != nil || len(rows) != 2 {
			t.Fatalf("missing issued and paid history: %v", err)
		}
		if rows[0]["status"] != "paid" || rows[1]["status"] != "issued" {
			t.Fatal("history changed invoice statuses")
		}
		for _, item := range rows {
			client := item["client"].(map[string]any)
			line := item["lines"].([]any)[0].(map[string]any)
			if len(item) != 9 || item["profileId"] != id || item["issueDate"] != "2026-02-04" ||
				item["currency"] != "EUR" || item["billingUnit"] != "hours" ||
				len(client) != 3 || client["id"] != "test" || client["name"] != "Estudio" || client["taxId"] != "TEST" ||
				len(line) != 3 || line["description"] != "Servicio" || line["quantity"] != float64(2) || line["unitPrice"] != 55.25 {
				t.Fatal("history payload diverged from the field allowlist")
			}
		}
	})
	t.Run("no partial results on conflicting scope or corrupt prices", func(t *testing.T) {
		for _, change := range []func(*domain.Invoice){
			func(r *domain.Invoice) { r.ProfileID = other },
			func(r *domain.Invoice) { r.Emitter.ProfileID = other },
			func(r *domain.Invoice) { r.ProfileID = "" },
			func(r *domain.Invoice) { r.Currency = "" },
			func(r *domain.Invoice) { r.Lines[0].UnitPrice = math.Inf(1) },
			func(r *domain.Invoice) { r.Lines[0].Quantity = math.NaN() },
		} {
			bad := row
			bad.Lines = append([]domain.InvoiceLine{}, row.Lines...)
			change(&bad)
			store.rows = []domain.Invoice{row, bad}
			body := request("GET", "", token, 500, id)
			if strings.Contains(body, "TEST-1") {
				t.Fatal("leaked a partial history")
			}
		}
	})
	t.Run("cancelled requests do not read", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		before := store.reads
		if result, err := svc.History(ctx, store.id); err != context.Canceled || result != nil || store.reads != before {
			t.Fatal("read or returned cancelled history")
		}
	})
}
