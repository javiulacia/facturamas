package services

import (
	"testing"

	"facturamas-api/internal/repositories"
	"go.mongodb.org/mongo-driver/bson"
)

func TestReserveSequenceAfterLegacyRestoreMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	profiles := repositories.NewMongoProfileRepository(db)
	repo := repositories.NewMongoInvoiceRepository(db)
	profileService := NewProfileService(profiles)
	settings := NewSettingsService(profileService, profiles, repo, repositories.NewMongoBudgetRepository(db),
		repositories.NewMongoClientRepository(db), repositories.NewMongoContactRepository(db), nil, db, t.TempDir())
	const series = "DCN.2026+"
	backup := testProfileBackup()
	backup.Profiles[0].DefaultSeries = series
	backup.Settings = backup.Profiles[0]
	backup.Invoices[0].Series = series
	backup.Invoices[0].Number = series + "-00001"
	backup.Invoices[0].Sequence = 0
	backup.Counters = nil
	if err := settings.ImportBackup(ctx, backup); err != nil {
		t.Fatal(err)
	}
	service := NewInvoiceService(repo, profiles, profileService, nil)
	invoice := testProfileBackup().Invoices[0]
	if err := service.CreateInvoice(ctx, backup.ProfileID, &invoice); err != nil {
		t.Fatal(err)
	}
	if invoice.Number != series+"-00002" {
		t.Fatalf("reused a number from the restored profile: %s", invoice.Number)
	}

	// Legacy rows can omit both sequence and series. Match the literal prefix,
	// respect profile boundaries and compare suffixes numerically across gaps.
	other := testProfileBackup().ProfileID
	_, err := db.Collection("invoices").InsertMany(ctx, []any{
		bson.M{"profileId": backup.ProfileID, "number": series + "-99999"},
		bson.M{"profileId": backup.ProfileID, "number": series + "-100001"},
		bson.M{"profileId": backup.ProfileID, "number": "DCNX2026-800000"},
		bson.M{"profileId": other, "number": series + "-900000"},
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []int64{100002, 100003} {
		next, err := repo.ReserveSequence(ctx, backup.ProfileID, series)
		if err != nil || next != expected {
			t.Fatalf("got %d, %v, wanted %d", next, err, expected)
		}
	}
	_, err = db.Collection("invoices").InsertOne(ctx, bson.M{"profileId": backup.ProfileID, "number": series + "-1000000000000000"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.ReserveSequence(ctx, backup.ProfileID, series); err == nil {
		t.Fatal("reserved a counter that cannot be backed up")
	}
}
