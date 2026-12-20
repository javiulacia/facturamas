package accounting

import (
	"errors"
	"slices"
	"strings"
)

// A statement can arrive after a cash movement was posted. Keep the existing
// journal sequence and balances, and record the reconciliation as its own event.
func (b *Book) match(c Command, s *Source) error {
	a := b.get(c.EntryID)
	if a == nil || a.Kind != "settle" || !prefix(a.Account, "572") || a.Reversed || slices.Contains(b.Closed, a.Period) {
		return errors.New("Selecciona un cobro o pago bancario activo en un trimestre abierto.")
	}
	if c.Kind == "unmatch" {
		if !a.Matched || a.BankID == "" || !textOK(c.Memo) {
			return errors.New("Elige una conciliación posterior e indica el motivo de la desvinculación.")
		}
		delete(b.used, "bank:"+a.BankID)
		a.Matched = false
		a.BankID = ""
		return nil
	}
	if a.BankID != "" || a.Total != s.Total || a.Date != s.Date {
		return errors.New("El asiento debe estar libre y coincidir con la fecha y el importe neto del extracto.")
	}
	a.Matched = true
	a.BankID = s.ID
	return nil
}

func (b *Book) advance(a *Entry, c Command) error {
	if c.Account == "438" {
		if c.AdvanceID != "" || len(a.Taxes) != 1 || a.Taxes[0].Withholding != 0 || !textOK(a.TaxID) {
			return errors.New("El anticipo requiere NIF y una línea sin retenciones.")
		}
		return nil
	}
	if c.AdvanceID == "" {
		return nil
	}
	d := b.get(c.AdvanceID)
	if d == nil || d.Kind != "sale" || d.Account != "438" || d.AppliedBy != "" || d.Reversed || d.Remaining != 0 || len(d.Taxes) != 1 || d.Date > a.Date || !strings.EqualFold(strings.TrimSpace(d.TaxID), strings.TrimSpace(a.TaxID)) {
		return errors.New("El anticipo debe estar cobrado, disponible y pertenecer al mismo cliente.")
	}
	for _, p := range b.Entries {
		if !p.Reversed && p.Kind == "settle" && p.Date > a.Date {
			for _, part := range p.Allocations {
				if part.EntryID == d.ID {
					return errors.New("La factura final es anterior al cobro del anticipo.")
				}
			}
		}
	}
	paid := d.Taxes[0]
	if !slices.ContainsFunc(a.Taxes, func(t Tax) bool {
		return t.Base == -paid.Base && t.Rate == paid.Rate && t.VAT == -paid.VAT && t.Withholding == 0
	}) {
		return errors.New("La factura final debe descontar el anticipo con su misma base, tipo y cuota en una línea negativa.")
	}
	// The final invoice already excludes the advanced VAT and cash. Only
	// reclassify the part of its revenue previously carried as a liability.
	a.add("438", paid.Base)
	a.add(c.Account, -paid.Base)
	a.AdvanceID = d.ID
	d.AppliedBy = a.ID
	return nil
}
