package services

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"testing"
	"time"

	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func testProfileBackup() *domain.BackupData {
	p := domain.Profile{
		ID: primitive.NewObjectID(), Key: "sociedad", Type: domain.ProfileTypeCompany,
		Name: "Empresa de prueba", TaxID: "B123", Address: "Calle 1", PostalCode: "12345",
		City: "Madrid", Country: "ES", Email: "test@example.com",
		DefaultSeries: "TEST", DefaultCurrency: "EUR", DefaultVAT: 21,
	}
	id := p.ID.Hex()
	c := domain.ClientData{Name: "Cliente", Address: "Calle", PostalCode: "12345", City: "Madrid", Country: "ES", TaxID: "1234"}
	lines := []domain.InvoiceLine{{Description: "Servicio", Quantity: 1, UnitPrice: 1}}
	issuer := domain.EmitterData{ProfileID: id, Name: p.Name}
	invoiceID, expenseID := primitive.NewObjectID(), primitive.NewObjectID()
	pdf := []byte("%PDF-1.4 test")
	attachment := func(kind, ref string) domain.BackupAsset {
		return domain.BackupAsset{Kind: kind, Reference: ref, Filename: ref + ".pdf", SHA256: fmt.Sprintf("%x", sha256.Sum256(pdf)), Data: pdf}
	}
	return &domain.BackupData{
		Scope: "profile", ProfileID: id, Version: 4, Profiles: []domain.Profile{p}, Settings: p,
		Clients:  []domain.Client{{ProfileID: id, ID: primitive.NewObjectID(), Name: c.Name, TaxID: c.TaxID, Address: c.Address, PostalCode: c.PostalCode, City: c.City, Country: c.Country}},
		Contacts: []domain.Contact{{ProfileID: id, ID: primitive.NewObjectID(), Name: "Contacto"}},
		Invoices: []domain.Invoice{{ProfileID: id, ID: invoiceID, Client: c, Emitter: issuer, Lines: lines, Status: domain.InvoiceIssued}},
		Budgets:  []domain.Budget{{ProfileID: id, ID: primitive.NewObjectID(), Client: c, Emitter: issuer, Lines: lines}},
		Schedules: []domain.InvoiceSchedule{{ProfileID: id, ID: primitive.NewObjectID(), Name: "Programación", Client: c, Lines: lines, Interval: 1,
			BillingUnit: domain.BillingUnitHours, StartDate: time.Now(), Frequency: domain.InvoiceScheduleMonthly}},
		Counters:      []domain.Counter{{ID: "invoices:" + id + ":TEST", Value: 12}},
		Expenses:      []json.RawMessage{json.RawMessage(fmt.Sprintf(`{"id":"%s","profileId":"%s","currency":"EUR","expenseDate":"2026-01-02","amount":2}`, expenseID.Hex(), id))},
		BankMovements: []json.RawMessage{json.RawMessage(fmt.Sprintf(`{"id":"%s","profileId":"%s","currency":"EUR","date":"2026-01-02","amountCents":1,"totalCents":2}`, primitive.NewObjectID().Hex(), id))},
		Assets:        []domain.BackupAsset{attachment("pdf", invoiceID.Hex()), attachment("expense", expenseID.Hex())},
	}
}

func TestProfileBackupRejectsMixedFiles(t *testing.T) {
	b := testProfileBackup()
	if _, err := prepareBackup(b); err != nil || b.Profiles[0].IsDefault {
		t.Fatalf("valid secondary profile must remain secondary (%v)", err)
	}
	other := testProfileBackup()
	for name, modify := range map[string]func(*domain.BackupData){
		"unknown scope":  func(b *domain.BackupData) { b.Scope = "other" },
		"missing scope":  func(b *domain.BackupData) { b.Scope = "" },
		"missing id":     func(b *domain.BackupData) { b.ProfileID = "" },
		"settings":       func(b *domain.BackupData) { b.Settings = other.Settings },
		"second profile": func(b *domain.BackupData) { b.Profiles = append(b.Profiles, other.Profiles[0]) },
		"contacts":       func(b *domain.BackupData) { b.Contacts[0].ProfileID = "" },
		"clients":        func(b *domain.BackupData) { b.Clients = other.Clients },
		"invoice":        func(b *domain.BackupData) { b.Invoices[0].ProfileID = other.ProfileID },
		"issuer":         func(b *domain.BackupData) { b.Invoices[0].Emitter.ProfileID = other.ProfileID },
		"budget":         func(b *domain.BackupData) { b.Budgets = other.Budgets },
		"schedule":       func(b *domain.BackupData) { b.Schedules = other.Schedules },
		"expense":        func(b *domain.BackupData) { b.Expenses = other.Expenses },
		"bank":           func(b *domain.BackupData) { b.BankMovements = other.BankMovements },
		"counter":        func(b *domain.BackupData) { b.Counters = other.Counters },
		"asset":          func(b *domain.BackupData) { b.Assets = append(b.Assets, other.Assets[0]) },
	} {
		t.Run(name, func(t *testing.T) {
			b := testProfileBackup()
			modify(b)
			if _, err := prepareBackup(b); err == nil {
				t.Fatal("accepted a mixed or ambiguous backup")
			}
		})
	}
}

func TestRestorePreservesLocalDefaultAndKeys(t *testing.T) {
	local := testProfileBackup().Profiles[0]
	local.IsDefault = true
	incoming := local
	incoming.IsDefault = false
	incoming.Key = "other"
	if err := restoreProfileIdentity(&incoming, []domain.Profile{local}); err != nil || !incoming.IsDefault || incoming.Key != local.Key {
		t.Fatalf("altered existing identity: %v", err)
	}
	incoming.ID = primitive.NewObjectID()
	if err := restoreProfileIdentity(&incoming, []domain.Profile{local}); err != nil || incoming.IsDefault || incoming.Key == local.Key {
		t.Fatalf("new record claimed reserved key or default: %v", err)
	}
}

func TestProfileLogoRoundTrip(t *testing.T) {
	b := testProfileBackup()
	service := &SettingsService{logoAssets: NewLogoAssetService(t.TempDir())}
	var pngData bytes.Buffer
	if err := png.Encode(&pngData, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	name := logoFilename(b.ProfileID, pngData.Bytes(), "png")
	url, err := service.logoAssets.saveUpload(b.ProfileID, pngData.Bytes())
	if err != nil || url != logoAssetURLPrefix+name {
		t.Fatalf("could not save the profile logo: %v", err)
	}
	b.Settings.LogoURL = url
	b.Profiles[0].LogoURL = url
	if err := service.exportProfileLogo(b); err != nil || len(b.Assets) != 3 {
		t.Fatalf("missing logo: %v", err)
	}
	if _, err := prepareBackup(b); err != nil {
		t.Fatal(err)
	}
	dest := &SettingsService{logoAssets: NewLogoAssetService(t.TempDir())}
	created, err := dest.restoreProfileLogo(b)
	if err != nil || created != filepath.Join(dest.logoAssets.logoDir, name) {
		t.Fatalf("restoring logo: %v", err)
	}
	if data, err := os.ReadFile(created); err != nil || !bytes.Equal(data, pngData.Bytes()) {
		t.Fatalf("logo did not survive restore: %v", err)
	}
	if reused, err := dest.restoreProfileLogo(b); err != nil || reused != "" {
		t.Fatalf("expected to reuse the existing logo: %v", err)
	}
	if err := os.WriteFile(created, []byte("unrelated"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := dest.restoreProfileLogo(b); err == nil {
		t.Fatal("overwrote unrelated file")
	}
	logo := b.Assets[2]
	for _, field := range []string{"path", "foreign", "bad hash", "mismatched data"} {
		b.Assets[2] = logo
		switch field {
		case "path":
			b.Assets[2].Filename = "../" + name
		case "foreign":
			b.Assets[2].Reference = primitive.NewObjectID().Hex()
		case "bad hash":
			b.Assets[2].SHA256 = "bad"
		case "mismatched data":
			b.Assets[2].Data = []byte("invalid")
			b.Assets[2].SHA256 = fmt.Sprintf("%x", sha256.Sum256(b.Assets[2].Data))
		}
		if _, err := prepareBackup(b); err == nil {
			t.Errorf("accepted %s logo", field)
		}
	}
}
