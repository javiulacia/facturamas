package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strings"
	"sync"
	"time"

	"facturamas-api/internal/accounting"
	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// LoadAccountingSources only observes persisted business documents. Never run
// schedules, render PDFs, normalize invoice status or rewrite imported data.
func LoadAccountingSources(ctx context.Context, db *mongo.Database, profileID string) (accounting.Sources, error) {
	var out accounting.Sources
	id, err := primitive.ObjectIDFromHex(profileID)
	if err != nil || id.IsZero() || id.Hex() != profileID {
		return out, errors.New("Selecciona un perfil válido para consultar la contabilidad.")
	}
	var profile domain.Profile
	if err := db.Collection("profiles").FindOne(ctx, bson.M{"_id": id},
		options.FindOne().SetProjection(bson.M{"type": 1})).Decode(&profile); err != nil {
		return out, err
	}
	out.Company = profile.Type == domain.ProfileTypeCompany
	filter := bson.M{"profileId": profileID}
	// Stream one row at a time and leave PDFs, OCR attachments, contact
	// details and paths out of the accounting snapshot.
	read := func(name string, fields bson.M, visit func(bson.Raw) error) error {
		cursor, err := db.Collection(name).Find(ctx, filter, options.Find().SetProjection(fields).SetSort(bson.D{{Key: "_id", Value: 1}}))
		if err != nil {
			return err
		}
		defer cursor.Close(ctx)
		for cursor.Next(ctx) {
			if err := visit(cursor.Current); err != nil {
				return err
			}
		}
		return cursor.Err()
	}
	clients := make(map[string]string)
	byTaxID := make(map[string]string)
	err = read("clients", bson.M{"name": 1, "taxId": 1}, func(raw bson.Raw) error {
		var client domain.Client
		if err := bson.Unmarshal(raw, &client); err != nil {
			return err
		}
		id := client.ID.Hex()
		tax := strings.ToUpper(strings.TrimSpace(client.TaxID))
		clients[id] = tax
		if _, seen := byTaxID[tax]; seen || tax == "" {
			byTaxID[tax] = "" // never choose between several possible clients
		} else {
			byTaxID[tax] = id
		}
		out.Clients = append(out.Clients, accounting.Party{ID: id, Name: client.Name, TaxID: client.TaxID})
		return nil
	})
	if err != nil {
		return accounting.Sources{}, err
	}
	numbers := make(map[string]int)
	err = read("invoices", bson.M{
		"profileId": 1, "emitter.profileId": 1, "number": 1, "issueDate": 1, "status": 1,
		"client.id": 1, "client.name": 1, "client.taxId": 1, "currency": 1, "lines": 1,
		"subtotal": 1, "vatAmount": 1, "withholdingAmount": 1, "grandTotal": 1,
	}, func(raw bson.Raw) error {
		var invoice domain.Invoice
		if err := bson.Unmarshal(raw, &invoice); err != nil {
			return err
		}
		if invoice.Status == domain.InvoiceDraft {
			return nil
		}
		src := saleSource(invoice)
		tax := strings.ToUpper(strings.TrimSpace(src.TaxID))
		if current, ok := clients[src.PartyID]; !ok || (tax != "" && current != "" && tax != current) {
			src.PartyID = byTaxID[tax]
		}
		if number := strings.ToUpper(src.Number); number != "" {
			if first, found := numbers[number]; found {
				src.Issue = "Número de factura repetido en este perfil. Revisa los originales antes de contabilizar."
				out.Items[first].Issue = src.Issue
			} else {
				numbers[number] = len(out.Items)
			}
		}
		out.Items = append(out.Items, src)
		return nil
	})
	if err != nil {
		return accounting.Sources{}, err
	}
	for _, spec := range []struct{ collection, kind string }{{"expenses", "expense"}, {"bank_movements", "bank"}} {
		err := read(spec.collection, bson.M{"profileId": 1, "payload": 1}, func(raw bson.Raw) error {
			var record FinanceRecord
			if err := bson.Unmarshal(raw, &record); err != nil {
				return err
			}
			out.Items = append(out.Items, financeSource(record, spec.kind))
			return nil
		})
		if err != nil {
			return accounting.Sources{}, err
		}
	}
	sort.SliceStable(out.Items, func(i, j int) bool {
		a, b := out.Items[i], out.Items[j]
		if a.Date != b.Date {
			return a.Date < b.Date
		}
		return a.Number < b.Number
	})
	return out, nil
}

func saleSource(inv domain.Invoice) accounting.Source {
	src := accounting.Source{
		ID: inv.ID.Hex(), Kind: "sale", Date: inv.IssueDate.Format(time.DateOnly), Number: strings.TrimSpace(inv.Number),
		Party: inv.Client.Name, PartyID: inv.Client.ID, TaxID: inv.Client.TaxID, Paid: inv.Status == domain.InvoicePaid,
		Currency: strings.ToUpper(strings.TrimSpace(inv.Currency)), Memo: "Factura " + inv.Number,
	}
	if inv.Emitter.ProfileID != "" && inv.Emitter.ProfileID != inv.ProfileID {
		return accounting.Source{ID: src.ID, Kind: src.Kind, Issue: "El emisor de la factura pertenece a otro perfil."}
	}
	if inv.IssueDate.IsZero() || src.Number == "" || src.Currency == "" || strings.TrimSpace(src.Party) == "" ||
		(inv.Status != domain.InvoiceIssued && inv.Status != domain.InvoicePaid) || len(inv.Lines) == 0 {
		src.Issue = "Revisa la fecha, el número, el cliente, la moneda, el estado y las líneas de la factura."
		return src
	}
	var sum invoiceCents
	for i, line := range inv.Lines {
		c, err := lineCents(line)
		if err != nil || sum.add(c) != nil || line.Subtotal != euros(c.base) || line.VATAmount != euros(c.vat) ||
			line.WithholdingAmount != euros(c.withheld) || line.LineTotal != euros(c.total) {
			src.Issue = fmt.Sprintf("Los importes históricos de la línea %d no coinciden con el cálculo en céntimos. Revisa el original.", i+1)
			return src
		}
		src.Taxes = append(src.Taxes, accounting.Tax{Base: c.base, VAT: c.vat, Rate: line.VAT, Withholding: c.withheld})
	}
	if sum.base <= 0 || sum.vat < 0 || sum.withheld < 0 || sum.withheld > sum.base ||
		sum.total <= 0 || inv.Subtotal != euros(sum.base) || inv.VATAmount != euros(sum.vat) ||
		inv.WithholdingAmount != euros(sum.withheld) || inv.GrandTotal != euros(sum.total) {
		src.Issue = "El importe no es positivo o el desglose no coincide con los totales guardados. Revisa la factura original."
		return src
	}
	src.Total = sum.total
	return src
}

// Expense amounts come from a JSON payload, so retain every decimal digit.
// Never silently round an imported total or accept fractions of a cent.
func expenseCents(n json.Number) (int64, bool) {
	s := n.String()
	if len(s) == 0 || len(s) > 48 || !json.Valid([]byte(s)) {
		return 0, false
	}
	v, ok := new(big.Rat).SetString(s)
	if !ok {
		return 0, false
	}
	v.Mul(v, big.NewRat(100, 1))
	if !v.IsInt() || !v.Num().IsInt64() || !validCents(v.Num().Int64()) {
		return 0, false
	}
	return v.Num().Int64(), true
}

var expenseLocation = sync.OnceValues(func() (*time.Location, error) { return time.LoadLocation("Europe/Madrid") })

func financeSource(record FinanceRecord, kind string) accounting.Source {
	var row struct {
		ID, ProfileID, Currency, Date, ExpenseDate, Vendor, TaxID, InvoiceNumber, Category string
		Description, Reference, Account                                                    string
		Amount, BaseAmount, VATAmount                                                      json.Number
		AmountCents, TotalCents                                                            *int64
	}
	src := accounting.Source{ID: record.ID, Kind: kind}
	if err := json.Unmarshal(record.Payload, &row); err != nil || row.ID != record.ID || row.ProfileID != record.ProfileID {
		src.Issue = "El contenido no coincide con el identificador y el perfil del registro."
		return src
	}
	src.Currency = strings.ToUpper(strings.TrimSpace(row.Currency))
	src.Date = row.Date
	if kind == "expense" {
		src.Date = row.ExpenseDate
		if instant, err := time.Parse(time.RFC3339, row.ExpenseDate); err == nil {
			// Match the calendar date displayed by FinancePage for imports.
			zone, err := expenseLocation()
			if err != nil {
				src.Issue = "No se pudo determinar la fecha local del gasto."
				return src
			}
			src.Date = instant.In(zone).Format(time.DateOnly)
		}
	}
	if date, err := time.Parse(time.DateOnly, src.Date); err != nil || date.IsZero() || src.Currency == "" {
		src.Issue = "Revisa la fecha y la moneda del registro."
		return src
	}
	if kind == "bank" {
		src.Party, src.Number, src.Memo = row.Account, row.Reference, row.Description
		if row.TotalCents == nil || row.AmountCents == nil || *row.TotalCents == 0 || !validCents(*row.TotalCents) || !validCents(*row.AmountCents) {
			src.Issue = "Revisa el importe neto del movimiento bancario."
			return src
		}
		src.Total = *row.TotalCents
		if src.Total != *row.AmountCents {
			src.Memo = strings.TrimSpace(src.Memo + " Comprueba la diferencia entre el importe y el neto, incluidas posibles comisiones.")
		}
		return src
	}
	src.Number, src.Party, src.TaxID, src.Memo = row.InvoiceNumber, row.Vendor, row.TaxID, row.Category
	total, ok := expenseCents(row.Amount)
	base, baseOK := expenseCents(row.BaseAmount)
	vat, vatOK := expenseCents(row.VATAmount)
	if !ok || total <= 0 || (row.BaseAmount != "" && !baseOK) || (row.VATAmount != "" && !vatOK) {
		src.Issue = "Revisa los importes del gasto. Deben corresponder a céntimos completos y un total positivo."
		return src
	}
	src.Total = total
	if !baseOK {
		base = total - vat
	} else if !vatOK {
		vat = total - base
	}
	if base <= 0 || vat < 0 || vat > base || base+vat != total {
		src.Issue = "La base y el IVA no cuadran con el importe del gasto."
		return src
	}
	// Existing expenses do not declare how much VAT is deductible. Never
	// grant a deduction or assume a statutory rate from the document total.
	tax := accounting.Tax{Base: base, VAT: vat}
	if vat > 0 {
		tax.Rate, _ = big.NewRat(100*vat, base).Float64()
		src.Memo = strings.TrimSpace(src.Memo + " Tipo efectivo estimado. Revisa el desglose y la deducibilidad del IVA.")
	} else if !baseOK && !vatOK {
		src.Memo = strings.TrimSpace(src.Memo + " Sin desglose de IVA. Revisa el justificante.")
	}
	src.Taxes = []accounting.Tax{tax}
	return src
}
