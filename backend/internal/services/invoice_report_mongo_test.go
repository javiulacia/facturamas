package services

import (
	"testing"
	"time"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/repositories"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestInvoiceReportMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	profiles := repositories.NewMongoProfileRepository(db)
	invoices := repositories.NewMongoInvoiceRepository(db)
	id := primitive.NewObjectID()
	if err := profiles.Create(ctx, &domain.Profile{ID: id}); err != nil {
		t.Fatal(err)
	}
	for day, profile := range []string{id.Hex(), primitive.NewObjectID().Hex(), id.Hex()} {
		row := domain.Invoice{
			ProfileID: profile, IssueDate: time.Date(2026, 1, day+1, 0, 0, 0, 0, time.UTC),
			GrandTotal: float64(day + 1), Subtotal: float64(day+1) - .1, VATAmount: .15, WithholdingAmount: .05,
			Currency: "EUR", Notes: "private",
			Client: domain.ClientData{ID: "test", Name: "Cliente", Email: "private"},
		}
		if err := invoices.Create(ctx, &row); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := invoices.ListForReport(ctx, id.Hex())
	if err != nil || len(rows) != 2 || rows[0].Notes != "" || rows[0].Client.Email != "" || rows[0].Client.ID != "test" {
		t.Fatalf("unexpected report projection %v %v", rows, err)
	}
	svc := NewInvoiceService(invoices, profiles, nil, nil)
	r, err := svc.Report(ctx, id, ReportFilter{}, time.Now())
	if err != nil || len(r.Items) != 2 || r.Items[0].IssueDate != "2026-01-03" ||
		len(r.Ranking) != 1 || r.Ranking[0].Amount != 4 {
		t.Fatalf("unexpected report %v %v", r, err)
	}
	r, err = svc.Report(ctx, id, ReportFilter{Metric: "base"}, time.Now())
	if err != nil || len(r.Items) != 2 || len(r.Totals) != 1 || r.Totals[0].Amount != 3.80 ||
		r.Items[0].Subtotal != 2.90 || r.Items[0].VATAmount != .15 || r.Items[0].WithholdingAmount != .05 || r.Items[0].GrandTotal != 3 {
		t.Fatalf("missing projected amounts %v %v", r, err)
	}
}
