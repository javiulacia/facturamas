package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/repositories"
	"go.mongodb.org/mongo-driver/bson"
)

func TestSaleUsesDecimalCentsAndDetectsHistoricalDifferences(t *testing.T) {
	inv := testProfileBackup().Invoices[0]
	inv.Number, inv.IssueDate, inv.Currency = "A-1", time.Now(), "EUR"
	inv.Lines = []domain.InvoiceLine{
		{Description: "Servicio", Quantity: 1, UnitPrice: 1.005, VAT: 50, Withholding: 50},
		{Description: "Descuento", Quantity: -1, UnitPrice: 0.145, VAT: 10},
	}
	if err := new(InvoiceService).calculateInvoiceTotals(&inv); err != nil {
		t.Fatal(err)
	}
	src := saleSource(inv)
	if src.Issue != "" || src.Total != 84 || src.Taxes[0].Base != 101 || src.Taxes[0].VAT != 51 ||
		src.Taxes[0].Withholding != 51 || src.Taxes[1].VAT != -2 || src.Taxes[1].Base != -15 {
		t.Fatalf("wrong rounding: %+v", src)
	}
	inv.GrandTotal = 1.23
	if saleSource(inv).Issue == "" || inv.GrandTotal != 1.23 {
		t.Fatal("historical difference ignored or overwritten")
	}
	inv.Lines[0].Quantity, inv.Lines[0].UnitPrice = 1e10, 1e10
	if err := new(InvoiceService).calculateInvoiceTotals(&inv); err == nil {
		t.Fatal("unrepresentable amount accepted")
	}
}

func TestFinanceSourcesUseNetAndReviewUncertainVAT(t *testing.T) {
	r := FinanceRecord{ID: "one", ProfileID: "p"}
	record := func(fields string) FinanceRecord {
		r.Payload = []byte(fmt.Sprintf(`{"id":"one","profileId":"p","currency":"EUR","date":"2026-03-01","expenseDate":"2026-02-28T23:00:00Z",%s}`, fields))
		return r
	}
	exp := financeSource(record(`"amount":10.25`), "expense")
	if exp.Issue != "" || exp.Total != 1025 || exp.Taxes[0].Base != 1025 || exp.Taxes[0].Deductible != 0 || exp.Date != "2026-03-01" {
		t.Fatalf("expense: %+v", exp)
	}
	for _, invalid := range []string{`"amount":1.005`, `"amount":1,"baseAmount":1,"vatAmount":0.21`, `"amount":1,"profileId":"other"`} {
		if financeSource(record(invalid), "expense").Issue == "" {
			t.Fatal("invalid expense accepted", invalid)
		}
	}
	bank := financeSource(record(`"totalCents":-152,"amountCents":-150,"balanceCents":82000`), "bank")
	if bank.Issue != "" || bank.Total != -152 || !strings.Contains(bank.Memo, "comisiones") {
		t.Fatalf("bank: %+v", bank)
	}
}

func TestAccountingSourcesMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	profiles := repositories.NewMongoProfileRepository(db)
	repo := repositories.NewMongoInvoiceRepository(db)
	service := NewInvoiceService(repo, profiles, NewProfileService(profiles), nil, repo.AccountingEnabled)
	a, b := testProfileBackup(), testProfileBackup()
	for _, data := range []*domain.BackupData{a, b} {
		check(profiles.Create(ctx, &data.Profiles[0]))
		_, err := db.Collection("clients").InsertOne(ctx, data.Clients[0])
		check(err)
		for collection, raw := range map[string][]byte{"expenses": data.Expenses[0], "bank_movements": data.BankMovements[0]} {
			record, err := ParseRecord(raw, collection)
			check(err)
			_, err = db.Collection(collection).InsertOne(ctx, record)
			check(err)
		}
		for range 2 {
			inv := data.Invoices[0]
			check(service.CreateInvoiceWithKey(ctx, data.ProfileID, &inv, "request-a"))
			if inv.Sequence != 1 {
				t.Fatal("duplicate sequence reserved")
			}
		}
	}
	conflict := a.Invoices[0]
	conflict.Notes = "Otra factura"
	if !errors.Is(service.CreateInvoiceWithKey(ctx, a.ProfileID, &conflict, "request-a"), ErrIdempotencyConflict) {
		t.Fatal("same key accepted with different input")
	}
	all, err := LoadAccountingSources(ctx, db, a.ProfileID)
	check(err)
	if !all.Company || len(all.Clients) != 1 || len(all.Items) != 3 {
		t.Fatalf("profile scope: %+v", all)
	}
	for _, src := range all.Items {
		if src.Issue != "" || (src.Kind == "sale" && src.PartyID != a.Clients[0].ID.Hex()) {
			t.Fatalf("source: %+v", src)
		}
	}
	_, err = db.Collection("accounting_events").InsertOne(ctx, bson.M{"profileId": a.ProfileID})
	check(err)
	paid := domain.Invoice{Status: domain.InvoicePaid}
	if !errors.Is(service.UpdateInvoice(ctx, a.ProfileID, "id", &paid), ErrInvoiceLocked) ||
		!errors.Is(service.DeleteInvoice(ctx, a.ProfileID, "id"), ErrInvoiceLocked) || repo.DeleteAll(ctx, a.ProfileID) == nil {
		t.Fatal("active profile allowed a legacy mutation")
	}
	inv := a.Invoices[0]
	inv.Status = domain.InvoicePaid
	if !errors.Is(service.CreateInvoice(ctx, a.ProfileID, &inv), ErrInvoiceLocked) {
		t.Fatal("manual payment allowed")
	}
	check(service.createInvoice(ctx, a.ProfileID, &inv, "schedule:legacy:2026-01-01"))
	if inv.Status != domain.InvoiceIssued {
		t.Fatal("schedule asserted a payment")
	}
	check(repo.DeleteAll(ctx, b.ProfileID))
}

type readOnlySchedules struct {
	domain.InvoiceScheduleRepository
}

func (readOnlySchedules) GetAll(context.Context, string) ([]domain.InvoiceSchedule, error) {
	return []domain.InvoiceSchedule{{Name: "Pendiente"}}, nil
}

type readOnlyProfiles struct{ domain.ProfileRepository }

func (readOnlyProfiles) GetDefault(context.Context) (*domain.Profile, error) {
	return &testProfileBackup().Profiles[0], nil
}

func TestListSchedulesDoesNotIssue(t *testing.T) {
	s := NewInvoiceScheduleService(readOnlySchedules{}, NewProfileService(readOnlyProfiles{}), nil)
	if rows, err := s.ListSchedules(context.Background(), ""); err != nil || len(rows) != 1 {
		t.Fatalf("list failed: %v", err)
	}
}
