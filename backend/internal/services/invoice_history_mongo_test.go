package services

import (
	"testing"
	"time"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/repositories"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestInvoiceHistoryMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	profiles := repositories.NewMongoProfileRepository(db)
	invoices := repositories.NewMongoInvoiceRepository(db)
	id := primitive.NewObjectID()
	if err := profiles.Create(ctx, &domain.Profile{ID: id}); err != nil {
		t.Fatal(err)
	}
	for i, status := range []domain.InvoiceStatus{domain.InvoicePaid, domain.InvoiceDraft, domain.InvoiceIssued, domain.InvoicePaid} {
		profile := id.Hex()
		if i == 3 {
			profile = primitive.NewObjectID().Hex()
		}
		row := domain.Invoice{
			ProfileID: profile, Number: "TEST", IssueDate: time.Date(2026, 1, i+1, 0, 0, 0, 0, time.UTC),
			Status: status, Currency: "EUR", BillingUnit: domain.BillingUnitHours,
			Client:  domain.ClientData{ID: "client", Name: "Estudio", Email: "private", Address: "private"},
			Emitter: domain.EmitterData{ProfileID: profile, IBAN: "private", Name: "private"},
			Notes:   "private", GrandTotal: 260, PDFFilename: "private", OriginalPDF: &domain.BackupAsset{Filename: "private"},
			Lines: []domain.InvoiceLine{
				{Description: "Servicio", Quantity: 2, UnitPrice: 100, VAT: 21, Withholding: 15},
				{Description: "Soporte", Quantity: 1.5, UnitPrice: 40, VAT: 10, Subtotal: 60},
			},
		}
		if err := invoices.Create(ctx, &row); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := invoices.ListForHistory(ctx, id.Hex())
	if err != nil || len(rows) != 2 || rows[0].Status != domain.InvoiceIssued || rows[1].Status != domain.InvoicePaid {
		t.Fatalf("unexpected scope, order or status: %v", err)
	}
	for _, row := range rows {
		if row.ProfileID != id.Hex() || row.Emitter.ProfileID != id.Hex() || row.Client.ID != "client" ||
			row.Client.Email != "" || row.Client.Address != "" || row.Emitter.IBAN != "" || row.Emitter.Name != "" ||
			row.Notes != "" || row.GrandTotal != 0 || row.PDFFilename != "" || row.OriginalPDF != nil ||
			len(row.Lines) != 2 || row.Lines[0].VAT != 0 || row.Lines[0].Withholding != 0 ||
			row.Lines[1].Subtotal != 0 || row.Lines[1].Description != "Soporte" || row.Lines[1].Quantity != 1.5 || row.Lines[1].UnitPrice != 40 {
			t.Fatal("history projection returned unexpected fields")
		}
	}
	result, err := NewInvoiceService(invoices, profiles, nil, nil).History(ctx, id)
	if err != nil || len(result) != 2 || result[0].IssueDate != "2026-01-03" || len(result[0].Lines) != 2 {
		t.Fatalf("unexpected history result: %v", err)
	}
}
