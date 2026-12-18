package services

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"testing"

	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestBackupDiscount(t *testing.T) {
	inv := domain.Invoice{Client: domain.ClientData{Name: "Test", Address: "A", City: "B", PostalCode: "12345", Country: "ES"}, Lines: []domain.InvoiceLine{
		{Description: "Servicio", Quantity: 104, UnitPrice: 50, VAT: 21},
		{Description: "Descuento", Quantity: -1, UnitPrice: 260, VAT: 21},
	}}
	if err := validateInvoiceInput(&inv); err != nil {
		t.Fatal(err)
	}
	new(InvoiceService).calculateInvoiceTotals(&inv)
	if inv.GrandTotal != 5977.40 || inv.Lines[1].LineTotal != -314.60 {
		t.Fatal(inv.GrandTotal)
	}
	inv.Lines[1].Quantity = 0
	if validateInvoiceInput(&inv) == nil {
		t.Fatal("zero quantity")
	}
}

func TestBackupExpense(t *testing.T) {
	p := testProfileBackup().Profiles[0]
	p.IsDefault = true
	id := primitive.NewObjectID().Hex()
	data := []byte("%PDF-1.4")
	asset := domain.BackupAsset{Kind: "expense", Reference: id, Filename: "receipt.pdf", Data: data, SHA256: fmt.Sprintf("%x", sha256.Sum256(data))}
	raw := json.RawMessage(fmt.Sprintf(`{"id":"%s","profileId":"%s","currency":"EUR","expenseDate":"2026-01-02","amount":2,"manualFields":["amount"]}`, id, p.ID.Hex()))
	b := domain.BackupData{Version: 4, Profiles: []domain.Profile{p}, Expenses: []json.RawMessage{raw}, Assets: []domain.BackupAsset{asset}}
	groups, err := prepareBackup(&b)
	if err != nil {
		t.Fatal(err)
	}
	r := groups["expenses"][0].(FinanceRecord)
	if r.Asset == nil || string(r.Payload) != string(raw) {
		t.Fatal("missing expense or attachment")
	}
	b.Assets[0].Reference = "unknown"
	if _, err := prepareBackup(&b); err == nil {
		t.Fatal("orphaned asset")
	}
	b.Assets[0].Reference = id
	b.Assets[0].SHA256 = "bad"
	if _, err := prepareBackup(&b); err == nil {
		t.Fatal("corrupt attachment")
	}
}
