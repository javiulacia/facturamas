package services

import (
	"context"
	"testing"

	"facturamas-api/internal/domain"
)

type legacySales struct {
	domain.InvoiceRepository
	rows []domain.Invoice
}

func (s legacySales) ListWithoutPDF(context.Context, string) ([]domain.Invoice, error) {
	return s.rows, nil
}

func (s legacySales) GetByID(context.Context, string, string) (*domain.Invoice, error) {
	return &s.rows[0], nil
}

func TestLegacyDraftPreservedOutsideSales(t *testing.T) {
	backup := testProfileBackup()
	backup.Invoices[0].Status = domain.InvoiceDraft
	groups, err := prepareBackup(backup)
	if err != nil {
		t.Fatal(err)
	}
	draft := groups["invoices"][0].(*domain.Invoice)
	if draft.Status != domain.InvoiceDraft {
		t.Fatalf("restore would issue a draft: %v", draft.Status)
	}
	repo := legacySales{rows: []domain.Invoice{*draft, {Status: ""}, {Status: domain.InvoicePaid}}}
	svc := NewInvoiceService(repo, nil, NewProfileService(readOnlyProfiles{}), nil)
	ctx := context.Background()
	rows, err := svc.ListInvoices(ctx, "")
	if err != nil || len(rows) != 2 || rows[0].Status != domain.InvoiceIssued || rows[1].Status != domain.InvoicePaid {
		t.Fatalf("unexpected sales list: %v %v", rows, err)
	}
	result, err := svc.GetInvoice(ctx, "", draft.ID.Hex())
	if err != nil || result.Status != domain.InvoiceDraft || repo.rows[0].Status != domain.InvoiceDraft || repo.rows[1].Status != "" {
		t.Fatalf("reading sales changed a stored status: %v", err)
	}
}
