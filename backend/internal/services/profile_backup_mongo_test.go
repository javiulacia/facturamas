package services

import (
	"context"
	"reflect"
	"testing"
	"time"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/repositories"
	"facturamas-api/internal/testmongo"
	"go.mongodb.org/mongo-driver/mongo"
)

func isolatedMongo(t *testing.T) (context.Context, *mongo.Database) {
	t.Helper()
	return testmongo.Start(t)
}

func TestProfileBackupMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	profiles := repositories.NewMongoProfileRepository(db)
	service := NewSettingsService(NewProfileService(profiles), profiles,
		repositories.NewMongoInvoiceRepository(db), repositories.NewMongoBudgetRepository(db),
		repositories.NewMongoClientRepository(db), repositories.NewMongoContactRepository(db),
		nil, db, t.TempDir())

	a, b := testProfileBackup(), testProfileBackup()
	// Restoring a secondary profile into an empty installation makes it the default.
	check(service.ImportBackup(ctx, a))
	check(service.ImportBackup(ctx, b))
	export := func(id string) *domain.BackupData {
		t.Helper()
		data, err := service.ExportProfileBackup(ctx, id)
		check(err)
		if data.Version != 5 || data.AccountingEvents == nil || data.Scope != "profile" || data.ProfileID != id || len(data.Profiles) != 1 || data.Settings.ID.Hex() != id {
			t.Fatal("wrong profile in export")
		}
		groups, err := prepareBackup(data)
		check(err)
		for name, docs := range groups {
			if name == accountingCollection && len(docs) == 0 {
				continue
			}
			if len(docs) != 1 {
				t.Fatalf("expected exactly one %s row, got %d", name, len(docs))
			}
		}
		if len(data.Assets) != 2 {
			t.Fatalf("expected two assets, got %d", len(data.Assets))
		}
		data.ExportedAt = time.Time{}
		return data
	}
	before := export(a.ProfileID)
	restored := export(b.ProfileID)
	if !before.Settings.IsDefault || restored.Settings.IsDefault || restored.Settings.Key == before.Settings.Key {
		t.Fatal("restoring a missing profile changed the default or reused its key")
	}
	restored.Contacts[0].Name = "Modificado"
	check(service.ImportBackup(ctx, restored))
	if !reflect.DeepEqual(before, export(a.ProfileID)) || !reflect.DeepEqual(restored, export(b.ProfileID)) {
		t.Fatal("a profile changed unexpectedly after restore")
	}

	// Concurrent profile keys and IDs cannot steal documents from another profile.
	restored.Contacts[0].ID = before.Contacts[0].ID
	if err := service.ImportBackup(ctx, restored); err == nil {
		t.Fatal("accepted a conflicting document ID")
	}
	if !reflect.DeepEqual(before, export(a.ProfileID)) || export(b.ProfileID).Contacts[0].ID != b.Contacts[0].ID {
		t.Fatal("rollback lost or changed data")
	}
	all, err := service.ExportBackup(ctx)
	check(err)
	if all.Scope != "" || len(all.Profiles) != 2 || len(all.Invoices) != 2 || len(all.Assets) != 4 {
		t.Fatal("legacy global backup incomplete")
	}

	// Three independent resets must leave the other profile's complete
	// export untouched, even when both profiles share the same tax ID.
	unchanged := export(b.ProfileID)
	assertReset := func(clients, contacts, invoices int) {
		t.Helper()
		got, err := service.ExportProfileBackup(ctx, a.ProfileID)
		check(err)
		if len(got.Clients) != clients || len(got.Contacts) != contacts ||
			len(got.Invoices) != invoices || len(got.Counters) != invoices {
			t.Fatal("reset affected the wrong records or invoice counters")
		}
		if !reflect.DeepEqual(unchanged, export(b.ProfileID)) {
			t.Fatal("reset modified the other profile")
		}
	}
	check(service.ResetContacts(ctx, a.ProfileID))
	assertReset(1, 0, 1)
	check(service.ResetClients(ctx, a.ProfileID))
	assertReset(0, 0, 1)
	check(service.ResetInvoices(ctx, a.ProfileID))
	assertReset(0, 0, 0)
}
