package services

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"facturamas-api/internal/accounting"
	"facturamas-api/internal/repositories"
)

func TestLedgerRecoveryAndIsolationMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	profiles := repositories.NewMongoProfileRepository(db)
	service := NewSettingsService(NewProfileService(profiles), profiles, repositories.NewMongoInvoiceRepository(db), repositories.NewMongoBudgetRepository(db), repositories.NewMongoClientRepository(db), repositories.NewMongoContactRepository(db), nil, db, t.TempDir())
	a, other := testProfileBackup(), testProfileBackup()
	inv := &a.Invoices[0]
	inv.IssueDate = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	inv.Number = "TEST-2026-00012"
	inv.Currency = "EUR"
	inv.Lines[0].VAT = 21
	inv.Lines[0].Subtotal = 1
	inv.Lines[0].VATAmount = 0.21
	inv.Lines[0].LineTotal = 1.21
	inv.Subtotal = 1
	inv.VATAmount = 0.21
	inv.GrandTotal = 1.21
	check(service.ImportBackup(ctx, a))
	check(service.ImportBackup(ctx, other))
	check(accounting.EnsureIndexes(ctx, db.Collection(accounting.Collection)))
	id := a.ProfileID
	sources, err := LoadAccountingSources(ctx, db, id)
	check(err)
	b, err := accounting.Read(ctx, db, id)
	check(err)
	setup := accounting.Command{Kind: "setup", RequestID: "start", Config: &accounting.Config{Bank: "572", Start: "2026-01-01", Plan: "pymes", Regime: "company", YearStart: 1, Activity: "Servicios", Auto: true}}
	check(b.Append(ctx, db, setup, sources))
	// Simulate process interruption before posting the invoice and before projecting payment.
	b, err = accounting.Read(ctx, db, id)
	check(err)
	check(b.Append(ctx, db, setup, sources))
	check(b.Sync(ctx, db, sources))
	check(b.Sync(ctx, db, sources))
	if len(b.Entries) != 1 || b.Entries[0].Remaining != 121 {
		t.Fatal("automatic entry missing or duplicated", sources.Items)
	}
	stale, err := accounting.Read(ctx, db, id)
	check(err)
	pay := accounting.Command{Kind: "settle", RequestID: "payment", Date: "2026-01-02", Account: "572", Revision: b.Revision, Allocations: []accounting.Allocation{{EntryID: b.Entries[0].ID, Amount: 121}}}
	check(b.Append(ctx, db, pay, sources))
	pay.RequestID = "stale"
	if !errors.Is(stale.Append(ctx, db, pay, sources), accounting.ErrConflict) {
		t.Fatal("stale revision committed")
	}
	b, err = accounting.Read(ctx, db, id)
	check(err)
	check(b.Sync(ctx, db, sources))
	copy, err := service.ExportProfileBackup(ctx, id)
	check(err)
	if len(copy.AccountingEvents) != 3 || copy.Invoices[0].Status != "paid" {
		t.Fatal("bad copy or missing status")
	}
	check(service.ImportBackup(ctx, copy))
	restored, err := accounting.Read(ctx, db, id)
	check(err)
	if !reflect.DeepEqual(b.Snapshot, restored.Snapshot) {
		t.Fatal("replayed data changed")
	}
	untouched, err := service.ExportProfileBackup(ctx, other.ProfileID)
	check(err)
	if len(untouched.AccountingEvents) != 0 || untouched.Invoices[0].Status != "issued" {
		t.Fatal("other profile changed")
	}
}
