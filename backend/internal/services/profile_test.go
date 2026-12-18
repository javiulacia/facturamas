package services

import (
	"context"
	"errors"
	"testing"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/repositories"
	"go.mongodb.org/mongo-driver/bson"
)

func testProfileInput(kind domain.ProfileType) CreateProfileInput {
	return CreateProfileInput{
		Type: kind, Name: "Prueba", TaxID: "B123", Address: "Calle 1", PostalCode: "12345",
		City: "Madrid", Country: "ES", Email: "test@example.com", DefaultSeries: "TEST",
	}
}

type unavailableProfiles struct {
	domain.ProfileRepository
	err error
}

func (r unavailableProfiles) GetDefault(context.Context) (*domain.Profile, error) {
	return nil, r.err
}

func TestProfileLookupFailureDoesNotCreateDefault(t *testing.T) {
	failure := errors.New("connection failed")
	service := NewProfileService(unavailableProfiles{err: failure})
	// Any attempt to insert into the embedded nil store would panic.
	if _, err := service.CreateProfile(context.Background(), testProfileInput(domain.ProfileTypeCompany)); !errors.Is(err, failure) {
		t.Fatalf("unexpected creation result: %v", err)
	}
}

func TestFirstLaunchMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	start := func() *ProfileService {
		t.Helper()
		repo := repositories.NewMongoProfileRepository(db)
		profiles := NewProfileService(repo)
		invoices := NewInvoiceService(repositories.NewMongoInvoiceRepository(db), repo, profiles, nil)
		scheduler := NewInvoiceScheduleService(repositories.NewMongoInvoiceScheduleRepository(db), profiles, invoices)
		if err := scheduler.GenerateDueInvoices(ctx); err != nil {
			t.Fatal(err)
		}
		return profiles
	}

	profiles := start()
	all, err := profiles.ListProfiles(ctx)
	if err != nil || all == nil || len(all) != 0 {
		t.Fatalf("expected a non-nil empty profile list, got %#v (%v)", all, err)
	}
	if _, err := profiles.ResolveProfile(ctx, ""); !errors.Is(err, domain.ErrProfileNotFound) {
		t.Fatalf("unexpected initial default: %v", err)
	}
	names, err := db.ListCollectionNames(ctx, bson.M{})
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range names {
		if n, err := db.Collection(name).CountDocuments(ctx, bson.M{}); err != nil || n != 0 {
			t.Fatalf("expected no data in %s, got %d rows (%v)", name, n, err)
		}
	}

	const attempts = 8
	errs := make(chan error, attempts)
	for range attempts {
		go func() {
			_, err := profiles.CreateProfile(ctx, testProfileInput(domain.ProfileTypeSelfEmployed))
			errs <- err
		}()
	}
	for range attempts {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}

	restarted := start()
	all, err = restarted.ListProfiles(ctx)
	if err != nil || len(all) != attempts {
		t.Fatalf("unexpected profiles after restart: %d (%v)", len(all), err)
	}
	for i, p := range all {
		if p.IsDefault != (i == 0) || p.SequenceCounter != 0 || p.Name != "Prueba" {
			t.Fatalf("unexpected persisted profile: %+v", p)
		}
	}
	second, err := restarted.CreateProfile(ctx, testProfileInput(domain.ProfileTypeCompany))
	if err != nil || second.IsDefault {
		t.Fatalf("unexpected new profile after restart: %+v (%v)", second, err)
	}
	active, err := restarted.ResolveProfile(ctx, "")
	if err != nil || *active != all[0] {
		t.Fatalf("default changed: %+v (%v)", active, err)
	}
}
