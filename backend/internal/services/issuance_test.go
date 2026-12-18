package services

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/repositories"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type interruptedSchedule struct {
	domain.InvoiceScheduleRepository
}

func (r interruptedSchedule) Update(context.Context, string, *domain.InvoiceSchedule) error {
	return errors.New("interrupted after issuing invoice")
}

type interruptedBudget struct{ domain.BudgetRepository }

func (r interruptedBudget) Update(context.Context, string, *domain.Budget) error {
	return errors.New("interrupted after converting budget")
}

func TestInvoiceIntegrityMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	profileRepo := repositories.NewMongoProfileRepository(db)
	profiles := NewProfileService(profileRepo)
	for _, kind := range []domain.ProfileType{domain.ProfileTypeSelfEmployed, domain.ProfileTypeCompany} {
		_, err := profiles.CreateProfile(ctx, testProfileInput(kind))
		check(err)
	}
	all, err := profiles.ListProfiles(ctx)
	check(err)
	if len(all) != 2 {
		t.Fatalf("expected 2 profiles, got %d", len(all))
	}
	a, b := all[0].ID.Hex(), all[1].ID.Hex()
	repo := repositories.NewMongoInvoiceRepository(db)
	service := NewInvoiceService(repo, profileRepo, profiles, nil)
	schedules := repositories.NewMongoInvoiceScheduleRepository(db)
	scheduler := NewInvoiceScheduleService(schedules, profiles, service)
	settings := NewSettingsService(profiles, profileRepo, repo, repositories.NewMongoBudgetRepository(db), repositories.NewMongoClientRepository(db), repositories.NewMongoContactRepository(db), nil, db, t.TempDir())

	// Parallel first insert and subsequent reservations must never reuse a number.
	parallel := func(n int, run func() error) {
		t.Helper()
		var wg sync.WaitGroup
		errs := make(chan error, n)
		for i := 0; i < n; i++ {
			wg.Add(1)
			go func() { defer wg.Done(); errs <- run() }()
		}
		wg.Wait()
		close(errs)
		for err := range errs {
			check(err)
		}
	}
	parallel(20, func() error {
		inv := testProfileBackup().Invoices[0]
		return service.CreateInvoice(ctx, a, &inv)
	})
	issued, err := service.ListInvoices(ctx, a)
	check(err)
	seen := map[int64]bool{}
	for _, inv := range issued {
		if seen[inv.Sequence] || inv.Sequence < 1 || inv.Sequence > 20 || inv.ProfileID != a || inv.Emitter.ProfileID != a {
			t.Fatalf("wrong or duplicate invoice: %s", inv.Number)
		}
		seen[inv.Sequence] = true
	}
	if len(seen) != 20 {
		t.Fatalf("issued %d invoices", len(seen))
	}
	if repo.Delete(ctx, b, issued[0].ID.Hex()) == nil || repo.DeleteAll(ctx, "") == nil {
		t.Fatal("unscoped deletion accepted")
	}
	for _, p := range []string{a, b} {
		got, err := repo.ReserveSequence(ctx, p, "INDEPENDENT")
		check(err)
		if got != 1 {
			t.Fatalf("wrong first number for separate series: %d", got)
		}
	}
	// A series restored without its counter must continue after the final
	// issued number rather than filling old holes.
	legacy := testProfileBackup().Invoices[0]
	legacy.ProfileID = a
	legacy.Series = "LEGACY"
	legacy.Sequence = 42
	check(repo.Create(ctx, &legacy))
	next, err := repo.ReserveSequence(ctx, a, legacy.Series)
	check(err)
	if next != 43 {
		t.Fatalf("reused old number: %d", next)
	}

	// A status change must preserve a restored document. A previously started
	// PDF render must never put the superseded snapshot back in MongoDB.
	archived := testProfileBackup().Invoices[0]
	archived.ProfileID = a
	archived.OriginalPDF = &domain.BackupAsset{Data: []byte("%PDF-1.6 original")}
	archived.GrandTotal = 1234.56
	check(repo.Create(ctx, &archived))
	check(service.UpdateInvoice(ctx, a, archived.ID.Hex(), &domain.Invoice{Status: domain.InvoicePaid}))
	if err := repo.Update(ctx, archived.ID.Hex(), &archived); !errors.Is(err, domain.ErrInvoiceConflict) {
		t.Fatalf("stale update accepted: %v", err)
	}
	paid, err := service.GetInvoice(ctx, a, archived.ID.Hex())
	check(err)
	if paid.OriginalPDF == nil || string(paid.OriginalPDF.Data) != "%PDF-1.6 original" || paid.GrandTotal != 1234.56 || paid.Status != domain.InvoicePaid {
		t.Fatal("status update changed archived data")
	}
	listed, err := service.ListInvoices(ctx, a)
	check(err)
	for _, inv := range listed {
		if inv.OriginalPDF != nil {
			t.Fatal("list loaded PDF bytes")
		}
	}

	check(settings.ResetInvoices(ctx, a))
	for _, id := range []string{a, b} {
		job := testProfileBackup().Schedules[0]
		job.Active = true
		job.StartDate = time.Now().UTC().Add(-time.Hour)
		check(scheduler.CreateSchedule(ctx, id, &job))
	}
	crash := NewInvoiceScheduleService(interruptedSchedule{schedules}, profiles, service)
	if crash.GenerateDueInvoicesForProfile(ctx, a) == nil {
		t.Fatal("expected interrupted progress update")
	}
	parallel(8, func() error { return scheduler.GenerateDueInvoicesForProfile(ctx, a) })
	for _, p := range []struct {
		id       string
		expected int
	}{{a, 1}, {b, 0}} {
		got, err := service.ListInvoices(ctx, p.id)
		check(err)
		if len(got) != p.expected {
			t.Fatalf("issued %d, wanted %d", len(got), p.expected)
		}
		if p.expected == 1 && !got[0].IssueDate.Equal(got[0].DueDate) {
			t.Fatal("scheduled invoice with zero due days has a different due date")
		}
		if p.expected == 1 && (got[0].CreationKey == "" || got[0].Sequence != 1) {
			t.Fatal("lost occurrence identity or reset failed")
		}
	}
	check(scheduler.GenerateDueInvoices(ctx))
	issued, err = service.ListInvoices(ctx, b)
	check(err)
	if len(issued) != 1 {
		t.Fatal("startup did not process other profile")
	}

	// A retry after a failed budget update must recover the first invoice.
	budgets := NewBudgetService(settings.budgetRepo, profiles, service)
	budget := testProfileBackup().Budgets[0]
	check(budgets.CreateBudget(ctx, a, &budget))
	interrupted := NewBudgetService(interruptedBudget{settings.budgetRepo}, profiles, service)
	if _, err := interrupted.ConvertBudgetToInvoice(ctx, a, budget.ID.Hex()); err == nil {
		t.Fatal("expected interrupted budget conversion")
	}
	budget.Lines[0].UnitPrice++
	check(budgets.UpdateBudget(ctx, a, budget.ID.Hex(), &budget))
	if _, err := budgets.ConvertBudgetToInvoice(ctx, a, budget.ID.Hex()); err == nil {
		t.Fatal("an edited budget was linked to an invoice with a different amount")
	}
	budget.Lines[0].UnitPrice--
	check(budgets.UpdateBudget(ctx, a, budget.ID.Hex(), &budget))
	retry, err := budgets.ConvertBudgetToInvoice(ctx, a, budget.ID.Hex())
	check(err)
	if retry.Sequence != 2 || retry.CreationKey != "budget:"+budget.ID.Hex() {
		t.Fatal("invoice issued twice for one budget")
	}

	// Existing local data and IDs must survive sync, including when a tax ID
	// appears in both profiles with different addresses.
	ids := make(map[string]primitive.ObjectID)
	for i, p := range []string{a, b} {
		row := testProfileBackup().Clients[0]
		row.ProfileID = p
		row.Address = fmt.Sprint("local ", i)
		check(settings.clientRepo.Create(ctx, &row))
		ids[p] = row.ID
	}
	contact := domain.Contact{Name: "test", ProfileID: b}
	check(settings.contactRepo.Create(ctx, &contact))
	check(settings.SyncClientsAndContactsAcrossProfiles(ctx))
	check(settings.SyncClientsAndContactsAcrossProfiles(ctx))
	for i, p := range []string{a, b} {
		clients, err := settings.clientRepo.GetAll(ctx, p)
		check(err)
		contacts, err := settings.contactRepo.GetAll(ctx, p)
		check(err)
		if len(clients) != 1 || clients[0].ID != ids[p] || clients[0].Address != fmt.Sprint("local ", i) ||
			len(contacts) != 1 || (contacts[0].ID == contact.ID) != (p == b) {
			t.Fatal("sync replaced or duplicated an existing record")
		}
	}
}
