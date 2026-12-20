package accounting

import (
	"errors"
	"math"
	"math/big"
	"slices"
	"strings"
)

func (b *Book) invoice(a *Entry, c Command, s *Source) error {
	sale := c.Kind == "sale"
	contra := "430"
	a.Number = strings.TrimSpace(c.Number)
	a.Taxes = c.Taxes
	if s != nil {
		if c.Kind == "purchase" && s.Date != a.Date {
			return errors.New("La fecha no coincide con el gasto de origen.")
		}
		a.SourceID = s.ID
		if c.Kind != "purchase" {
			a.Party = s.Party
			a.TaxID = s.TaxID
			a.PartyID = s.PartyID
			a.Date = s.Date
			a.Number = s.Number
			a.Memo = s.Memo
		}
	}
	if sale {
		if (!prefix(c.Account, "700", "705") && c.Account != "438") || !textOK(s.Party) || !textOK(s.Number) {
			return errors.New("Revisa el cliente, la factura y la cuenta de ventas.")
		}
		a.Taxes = s.Taxes
		a.HistoricPaid = s.Paid
	} else {
		if !prefix(c.Account, "6", "2", "3", "55") {
			return errors.New("Selecciona una cuenta de gasto, activo, existencias o suplidos.")
		}
		contra = "410"
		if c.PartyID != "" || c.Kind == "purchase" {
			found := false
			for _, p := range b.Suppliers {
				if p.ID == c.PartyID {
					if s != nil && strings.TrimSpace(s.TaxID) != "" && !strings.EqualFold(strings.TrimSpace(s.TaxID), p.TaxID) {
						return errors.New("El NIF del gasto no coincide con el proveedor.")
					}
					found = true
					a.PartyID = p.ID
					a.TaxID = p.TaxID
					a.Party = p.Name
					contra = p.Account
					break
				}
			}
			if !found {
				return errors.New("Selecciona un proveedor de este perfil.")
			}
		}
		if c.Kind == "purchase" && (!textOK(a.Number) || s != nil && s.Number != "" && !strings.EqualFold(strings.TrimSpace(s.Number), a.Number)) {
			return errors.New("Revisa el número original de la factura recibida.")
		}
	}
	if !textOK(a.Memo) {
		a.Memo = strings.TrimSpace("Documento " + a.Number + " " + a.Party)
	}
	if len(a.Taxes) == 0 || len(a.Taxes) > 10000 {
		return errors.New("Falta el desglose de impuestos o hay demasiadas líneas.")
	}
	var base, vat, with, deduct int64
	for _, t := range a.Taxes {
		if !bounded(t.Base) || !bounded(t.VAT) || !bounded(t.Withholding) || !bounded(t.Deductible) || t.Rate < 0 || t.Rate > 100 || math.Abs(float64(t.VAT)-float64(t.Base)*t.Rate/100) > 1.0001 || (!sale && (t.Base < 0 || t.VAT < 0 || t.Withholding < 0 || t.Deductible < 0 || t.Deductible > t.VAT)) || sale && t.Deductible != 0 {
			return errors.New("Revisa bases, tipo, cuota, retención y cuota deducible.")
		}
		base += t.Base
		vat += t.VAT
		with += t.Withholding
		deduct += t.Deductible
	}
	a.Total = base + vat - with
	a.Remaining = a.Total
	if base <= 0 || vat < 0 || with < 0 || with > base || a.Total <= 0 || !bounded(base+vat) || s != nil && s.Total != a.Total {
		return errors.New("El desglose no coincide con el importe del documento.")
	}
	if !sale && deduct > 0 && (!textOK(a.Number) || !textOK(a.TaxID)) {
		return errors.New("Para deducir IVA, informa del número y NIF en la factura recibida.")
	}
	if k := documentKey(*a); k != "" {
		if b.documents[k] {
			return errors.New("Ya existe este número de factura para el emisor. Vincula el gasto en lugar de duplicarlo.")
		}
		b.documents[k] = true
	}
	if c.Special != nil {
		return a.specialPurchase(c, contra)
	}
	if sale {
		a.add(contra, base+vat)
		a.add(c.Account, -base)
		a.add("477", -vat)
		if err := b.advance(a, c); err != nil {
			return err
		}
	} else {
		a.add(c.Account, base+vat-deduct)
		a.add("472", deduct)
		a.add(contra, -base-vat)
	}
	return nil
}
func documentKey(a Entry) string {
	if a.Number == "" {
		return ""
	}
	if a.Kind == "sale" {
		return "sale:" + strings.ToUpper(a.Number)
	}
	if a.Kind != "expense" && a.Kind != "purchase" {
		return ""
	}
	return "purchase:" + strings.ToUpper(strings.TrimSpace(a.TaxID)+":"+strings.TrimSpace(a.Number))
}

// Round cumulative amounts, so the final instalment always absorbs the
// remainder even when a withholding cannot be divided into equal cents.
func prorate(n, paid, total int64) int64 {
	x := new(big.Int).Mul(big.NewInt(n), big.NewInt(paid))
	x.Add(x, big.NewInt(total/2))
	return x.Quo(x, big.NewInt(total)).Int64()
}
func (b *Book) settle(a *Entry, c Command, s *Source) error {
	if !prefix(c.Account, "570", "572") || len(c.Allocations) == 0 || len(c.Allocations) > 900 || c.Fee < 0 || !bounded(c.Fee) {
		return errors.New("Revisa la cuenta, los importes y la comisión.")
	}
	var net int64
	a.Allocations = c.Allocations
	a.Fee = c.Fee
	if s != nil {
		a.BankID = s.ID
		if s.Date != a.Date {
			return errors.New("La fecha debe coincidir con el banco.")
		}
	}
	if a.Memo == "" {
		a.Memo = "Conciliación"
	}
	for _, al := range c.Allocations {
		d := b.get(al.EntryID)
		if d == nil || d.Reversed || al.Amount <= 0 || al.Amount > d.Remaining || d.Date > a.Date {
			return errors.New("El documento está anulado, tiene fecha posterior o no admite este importe.")
		}
		var withheld int64
		for _, t := range d.Taxes {
			withheld += t.Withholding
		}
		prev := d.Total - d.Remaining
		tax := prorate(withheld, prev+al.Amount, d.Total) - prorate(withheld, prev, d.Total)
		d.Remaining -= al.Amount
		if d.Kind == "sale" {
			net += al.Amount
			a.add("473", tax)
			a.add(d.Lines[0].Account, -al.Amount-tax)
		} else {
			net -= al.Amount
			a.add(d.Lines[len(d.Lines)-1].Account, al.Amount+tax)
			a.add("4751", -tax)
		}
	}
	net -= c.Fee
	if net == 0 || !bounded(net) || s != nil && s.Total != net {
		return errors.New("Las imputaciones y la comisión deben cuadrar exactamente con el neto bancario.")
	}
	a.Total = net
	a.add("626", c.Fee)
	a.add(c.Account, net)
	return nil
}
func (b *Book) reverse(a *Entry, id string) error {
	orig := b.get(id)
	if orig == nil || annualPosting(orig.Kind) || orig.Reversed || orig.Kind == "reverse" || a.Date < orig.Date || !textOK(a.Memo) {
		return errors.New("Revisa el motivo, el asiento de origen y la fecha de reversión.")
	}
	if len(orig.Taxes) > 0 && orig.Remaining != orig.Total {
		return errors.New("Deshaz antes los cobros o pagos asociados.")
	}
	if err := b.undoAdjustment(orig, a); err != nil {
		return err
	}
	if orig.AppliedBy != "" {
		return errors.New("Revierte primero la factura final que utiliza el anticipo.")
	}
	if orig.AdvanceID != "" {
		b.get(orig.AdvanceID).AppliedBy = ""
	}
	if orig.Kind == "vat" {
		if quarter(a.Date) != orig.Period {
			return errors.New("Revierte la liquidación en su trimestre original.")
		}
		delete(b.vat, orig.Period)
	}
	for _, al := range orig.Allocations {
		d := b.get(al.EntryID)
		if d.AppliedBy != "" {
			return errors.New("Revierte primero la aplicación del anticipo.")
		}
		d.Remaining += al.Amount
	}
	delete(b.documents, documentKey(*orig))
	if orig.BankID != "" {
		delete(b.used, "bank:"+orig.BankID)
	}
	if orig.SourceID != "" {
		kind := orig.Kind
		if kind == "purchase" {
			kind = "expense"
		}
		delete(b.used, kind+":"+orig.SourceID)
	}
	orig.Reversed = true
	a.Reverses = id
	a.Party = orig.Party
	a.PartyID = orig.PartyID
	a.TaxID = orig.TaxID
	a.Number = orig.Number
	a.Account = orig.Account
	a.Total = -orig.Total
	if orig.Special != nil {
		sp := *orig.Special
		sp.Surcharge = -sp.Surcharge
		sp.ForeignCents = -sp.ForeignCents
		a.Special = &sp
	}
	for _, l := range orig.Lines {
		a.add(l.Account, l.Credit-l.Debit)
	}
	for _, t := range orig.Taxes {
		t.Base = -t.Base
		t.VAT = -t.VAT
		t.Deductible = -t.Deductible
		t.Withholding = -t.Withholding
		a.Taxes = append(a.Taxes, t)
	}
	return nil
}
func (b *Book) vatBalances(q string) map[string]int64 {
	m := map[string]int64{}
	for _, a := range b.Entries {
		if a.Period != q {
			continue
		}
		for _, l := range a.Lines {
			if prefix(l.Account, "472", "477") {
				m[l.Account] += l.Debit - l.Credit
			}
		}
	}
	return m
}
func (b *Book) hasVAT(q string) bool {
	for _, n := range b.vatBalances(q) {
		if n != 0 {
			return true
		}
	}
	return false
}
func (b *Book) liquidate(a *Entry, q string) error {
	if b.vat[q] {
		return errors.New("Ya hay una liquidación de IVA para el trimestre.")
	}
	a.Date = end(q)
	a.Memo = "Liquidación de IVA " + q
	balances := b.vatBalances(q)
	keys := []string{}
	for acc := range balances {
		keys = append(keys, acc)
	}
	slices.Sort(keys)
	var sum int64
	for _, acc := range keys {
		amt := balances[acc]
		sum += amt
		a.add(acc, -amt)
	}
	if len(a.Lines) == 0 {
		return errors.New("No hay cuotas de IVA que liquidar.")
	}
	if sum > 0 {
		a.add("4700", sum)
	} else {
		a.add("4750", sum)
	}
	b.vat[q] = true
	return nil
}

// Only settle VAT backed by registered documents. A direct adjustment to a
// control account must be reconciled before the quarter can be locked.
func (b *Book) checkVAT(q string) error {
	var input, output int64
	for _, a := range b.Entries {
		if a.Period != q {
			continue
		}
		kind := a.Kind
		if kind == "reverse" {
			kind = b.get(a.Reverses).Kind
		}
		for _, t := range a.Taxes {
			if kind == "sale" {
				output += t.VAT
			} else {
				input += t.Deductible
				if selfAssessed(a.Special) {
					output += t.VAT
				}
			}
		}
	}
	for acc, n := range b.vatBalances(q) {
		if prefix(acc, "472") {
			input -= n
		} else {
			output += n
		}
	}
	if input != 0 || output != 0 {
		return errors.New("El IVA de los libros no coincide con las cuentas 472 y 477. Revisa los ajustes.")
	}
	return nil
}
