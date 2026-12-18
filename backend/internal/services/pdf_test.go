package services

import (
	"bytes"
	"context"
	"os"
	"strings"
	"testing"

	"facturamas-api/internal/domain"
	"github.com/go-pdf/fpdf"
)

func TestInvoiceDescriptionHeight(t *testing.T) {
	for _, tt := range []struct {
		description string
		lines       int
	}{
		{strings.Repeat("i", 30), 1},
		{strings.Repeat("W", 30), 1},
		{strings.Repeat("W", 40), 2},
		{"Revisión y pruebas de la actualización del laboratorio a la nueva versión del sistema de facturación", 2},
		{"Análisis\r\nDesarrollo\nPruebas", 3},
	} {
		t.Run(tt.description, func(t *testing.T) {
			pdf := fpdf.New("P", "mm", "A4", "")
			pdf.SetMargins(14, 14, 14)
			pdf.AddPage()
			start := pdf.GetY()
			invoice := &domain.Invoice{Lines: []domain.InvoiceLine{
				{Description: tt.description}, {Description: "Siguiente"},
			}}
			drawInvoiceTable(pdf, invoice, pdf.UnicodeTranslatorFromDescriptor(""), 281, 70)
			want := 8 + 2*8 + 4.5*float64(tt.lines-1)
			if got := pdf.GetY() - start; abs(got-want) > 0.01 {
				t.Fatalf("table height = %.2f mm, want %.2f", got, want)
			}
		})
	}
}

func TestInvoiceTablePageBreak(t *testing.T) {
	pdf := fpdf.New("P", "mm", "A4", "")
	pdf.SetMargins(14, 14, 14)
	pdf.SetAutoPageBreak(true, 16)
	pdf.SetCompression(false)
	pdf.AddPage()
	pdf.SetY(270)
	invoice := &domain.Invoice{Currency: "EUR", Lines: []domain.InvoiceLine{
		{Description: "Inicio\nSegunda línea", Quantity: 2, UnitPrice: 12, Subtotal: 24},
		{Description: strings.Repeat("Detalle\n", 80) + "Fin", Quantity: 3, UnitPrice: 15, Subtotal: 45},
	}}
	tr := pdf.UnicodeTranslatorFromDescriptor("")
	drawInvoiceTable(pdf, invoice, tr, 281, 70)
	if pdf.PageNo() != 3 || pdf.GetY() > 281 {
		t.Fatalf("unexpected end of table on page %d at %.2f", pdf.PageNo(), pdf.GetY())
	}
	var data bytes.Buffer
	if err := pdf.Output(&data); err != nil {
		t.Fatal(err)
	}
	for text, count := range map[string]int{
		"Horas": 2, "Inicio": 1, "Segunda línea": 1, "Detalle": 80, "Fin": 1,
		"12.00 EUR": 1, "24.00 EUR": 1, "15.00 EUR": 1, "45.00 EUR": 1,
	} {
		if got := bytes.Count(data.Bytes(), []byte("("+tr(text)+")")); got != count {
			t.Errorf("%q printed %d times, want %d", text, got, count)
		}
	}
}

func TestInvoicePDFRefresh(t *testing.T) {
	pdfs := NewPDFService(t.TempDir(), t.TempDir())
	service := &InvoiceService{pdfService: pdfs}
	invoice := &domain.Invoice{Number: "F-001", Lines: []domain.InvoiceLine{{Description: "Corta"}}}
	invoice.PDFFilename = "invoice_" + invoice.ID.Hex() + ".pdf"
	path := pdfs.GetPDFPath(invoice.PDFFilename)
	old := []byte("%PDF-1.4\n/Creator (Facturamas PDF v2)")
	if err := os.WriteFile(path, old, 0600); err != nil {
		t.Fatal(err)
	}
	previous, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	read := func() []byte {
		data, _, err := service.invoicePDF(context.Background(), invoice)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	invoice.OriginalPDF = &domain.BackupAsset{Data: old}
	if !bytes.Equal(read(), old) {
		t.Fatal("an imported original must be returned unchanged")
	}
	invoice.OriginalPDF = nil
	updated := read()
	if bytes.Equal(updated, old) || !hasCurrentInvoiceLayout(updated) {
		t.Fatal("expected a one-time refresh of the old generated PDF")
	}
	invoice.Lines[0].Description = "Stale edit"
	if _, err := pdfs.generateInvoicePDF(invoice, previous); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(read(), updated) {
		t.Fatal("a stale refresh overwrote a newer PDF")
	}
}
