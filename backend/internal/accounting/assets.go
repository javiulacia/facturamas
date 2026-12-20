package accounting

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// Asset is the projection of the profile's immutable asset history. Its cost
// comes from an already booked acquisition. Fiscal amounts are explicit user
// input and never change the financial depreciation posted to the ledger.
type Asset struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Account     string `json:"account"`
	Start       string `json:"start"`
	Cost        int64  `json:"cost"`
	Residual    int64  `json:"residual"`
	Months      int    `json:"months"`
	Depreciated int64  `json:"depreciated"`
	Fiscal      int64  `json:"fiscal"`
	LastDate    string `json:"lastDate"`
	Disposed    string `json:"disposed"`
}

func (b *Book) asset(id string) *Asset {
	for i := range b.Assets {
		if b.Assets[i].ID == id {
			return &b.Assets[i]
		}
	}
	return nil
}

func (b *Book) registerAsset(c Command) error {
	if !validDate(c.Date) || c.Date < b.Config.Start || slices.Contains(b.Closed, quarter(c.Date)) {
		return errors.New("Revisa la fecha de puesta en uso y comprueba que el periodo está abierto.")
	}
	if !textOK(c.Memo) || !prefix(c.Account, "21") || c.Amount == nil || !bounded(*c.Amount) || c.Residual < 0 || c.Residual >= *c.Amount {
		return errors.New("Indica nombre, cuenta 21, coste positivo y un valor residual inferior al coste.")
	}
	start, _ := time.Parse(time.DateOnly, c.Date)
	if c.Months < 1 || c.Months > (9998-start.Year())*12+13-int(start.Month()) {
		return errors.New("La vida útil debe expresarse en meses completos y terminar en una fecha válida.")
	}
	b.Assets = append(b.Assets, Asset{ID: c.RequestID, Name: strings.TrimSpace(c.Memo), Account: c.Account, Start: c.Date, Cost: *c.Amount, Residual: c.Residual, Months: c.Months})
	return nil
}

// Full calendar months, including the month of first use. Cumulative rounding
// ensures the last instalment absorbs the cents from preceding periods.
func (a Asset) due(through time.Time) int64 {
	start, _ := time.Parse(time.DateOnly, a.Start)
	months := (through.Year()-start.Year())*12 + int(through.Month()) - int(start.Month()) + 1
	if through.AddDate(0, 0, 1).Day() != 1 {
		months--
	}
	target := prorate(a.Cost-a.Residual, int64(min(a.Months, max(months, 0))), int64(a.Months))
	return max(0, target-a.Depreciated)
}

// PendingAdjustment reports items due for review without making postings.
func (b *Book) PendingAdjustment(through string) error {
	if !validDate(through) {
		return errors.New("Fecha de cierre no válida.")
	}
	date, _ := time.Parse(time.DateOnly, through)
	posted := map[string]int64{}
	for _, e := range b.Entries {
		if e.Date > through || e.AssetID == "" {
			continue
		}
		if e.Kind == "depreciate" {
			posted[e.AssetID] += e.Total
		}
		if e.Kind == "reverse" {
			if orig := b.get(e.Reverses); orig != nil && orig.Kind == "depreciate" {
				posted[e.AssetID] += e.Total
			}
		}
	}
	for _, asset := range b.Assets {
		asset.Depreciated = posted[asset.ID]
		if (asset.Disposed == "" || asset.Disposed > through) && asset.due(date) > 0 {
			return fmt.Errorf("Revisa la amortización pendiente de %s.", asset.Name)
		}
	}
	for _, e := range b.Entries {
		if e.Kind == "defer" && e.EndDate <= through && !e.Reversed && !e.Released {
			return fmt.Errorf("Aplica la periodificación pendiente de %s.", e.Memo)
		}
	}
	return nil
}

func (b *Book) adjustment(a *Entry, c Command) error {
	switch c.Kind {
	case "inventory":
		if err := b.inventory(a, c); err != nil {
			return err
		}
	case "defer":
		if !validDate(c.EndDate) || c.EndDate <= c.Date || !prefix(c.Account, "6", "7") || c.Amount == nil || *c.Amount <= 0 || !bounded(*c.Amount) || !textOK(a.Memo) {
			return errors.New("Indica la cuenta de gasto o ingreso, el concepto, un importe positivo y una fecha de aplicación posterior.")
		}
		if slices.Contains(b.Closed, quarter(c.EndDate)) {
			return errors.New("El periodo de aplicación está cerrado.")
		}
		a.Total = *c.Amount
		a.EndDate = c.EndDate
		if c.Account[0] == '6' {
			a.add("480", a.Total)
			a.add(c.Account, -a.Total)
		} else {
			a.add(c.Account, a.Total)
			a.add("485", -a.Total)
		}
	case "release":
		orig := b.get(c.SourceID)
		if orig == nil || orig.Kind != "defer" || orig.Reversed || orig.Released || c.Date != orig.EndDate {
			return errors.New("Selecciona una periodificación pendiente y su fecha de aplicación.")
		}
		a.SourceID = orig.ID
		a.Total = orig.Total
		a.Account = orig.Account
		a.Memo = "Aplicación de " + orig.Memo
		if !textOK(a.Memo) {
			a.Memo = orig.Memo
		}
		for _, l := range orig.Lines {
			a.add(l.Account, l.Credit-l.Debit)
		}
		orig.Released = true
	default:
		asset := b.asset(c.AssetID)
		if asset == nil || asset.Disposed != "" || !validDate(c.Date) || c.Date < asset.Start || c.Date < asset.LastDate {
			return errors.New("Selecciona un activo en uso y una fecha posterior o igual a su último movimiento.")
		}
		a.AssetID = asset.ID
		a.Account = asset.Account
		if c.Kind == "depreciate" {
			date, _ := time.Parse(time.DateOnly, c.Date)
			if date.AddDate(0, 0, 1).Day() != 1 || c.Date == asset.LastDate {
				return errors.New("La amortización se contabiliza a fin de mes y una sola vez por periodo.")
			}
			if c.Fiscal == nil || *c.Fiscal < 0 || *c.Fiscal > asset.Cost-asset.Fiscal {
				return errors.New("Introduce la amortización fiscal del periodo, incluido cero, sin superar el coste pendiente.")
			}
			a.Total = asset.due(date)
			if a.Total == 0 {
				return errors.New("No queda amortización contable pendiente en esa fecha.")
			}
			a.Fiscal = *c.Fiscal
			if a.Memo == "" {
				a.Memo = "Amortización de " + asset.Name
				if !textOK(a.Memo) {
					a.Memo = asset.Name
				}
			}
			a.add("681", a.Total)
			a.add("281", -a.Total)
			asset.Depreciated += a.Total
			asset.Fiscal += a.Fiscal
			asset.LastDate = a.Date
		} else {
			if !textOK(a.Memo) {
				return errors.New("Indica el motivo de la baja sin contraprestación.")
			}
			a.Total = asset.Cost - asset.Depreciated
			a.add("281", asset.Depreciated)
			a.add("671", a.Total)
			a.add(asset.Account, -asset.Cost)
			asset.Disposed = a.Date
		}
	}
	// Only populate new account labels when used. Older journals may have
	// defined the same accounts themselves and must remain replayable.
	for _, line := range a.Lines {
		if label := adjustmentAccounts[line.Account]; label != "" && b.Accounts[line.Account] == "" {
			b.Accounts[line.Account] = label
		}
	}
	return nil
}

var adjustmentAccounts = map[string]string{
	"310": "Materias primas", "320": "Elementos y conjuntos incorporables", "610": "Variación de existencias de mercaderías", "611": "Variación de existencias de materias primas", "612": "Variación de existencias de otros aprovisionamientos",
	"480": "Gastos anticipados", "485": "Ingresos anticipados", "671": "Pérdidas procedentes del inmovilizado material",
}

func (b *Book) inventory(a *Entry, c Command) error {
	if !prefix(c.Account, "300", "310", "320") || c.Amount == nil || *c.Amount < 0 || !bounded(*c.Amount) {
		return errors.New("Indica una cuenta de existencias 300, 310 o 320 y su valor final, incluido cero.")
	}
	var balance int64
	for _, e := range b.Entries {
		if e.Kind == "inventory" && !e.Reversed && e.Account == c.Account && e.Date >= c.Date {
			return errors.New("Ya hay un ajuste de esta cuenta en esa fecha o en una posterior.")
		}
		if e.Date > c.Date {
			continue
		}
		for _, l := range e.Lines {
			if l.Account == c.Account {
				balance += l.Debit - l.Credit
			}
		}
	}
	a.Total = *c.Amount - balance
	if a.Total == 0 {
		return errors.New("El saldo de existencias ya coincide con el inventario.")
	}
	if a.Memo == "" {
		a.Memo = "Ajuste de existencias " + c.Account
	}
	a.add(c.Account, a.Total)
	a.add(map[string]string{"300": "610", "310": "611", "320": "612"}[c.Account[:3]], -a.Total)
	return nil
}

func (b *Book) undoAdjustment(orig, a *Entry) error {
	switch orig.Kind {
	case "defer":
		if orig.Released {
			return errors.New("Revierte primero la aplicación de la periodificación.")
		}
	case "release":
		source := b.get(orig.SourceID)
		if source == nil || !source.Released {
			return errors.New("No se encuentra la periodificación de origen.")
		}
		source.Released = false
	case "inventory":
		for _, e := range b.Entries {
			if e.Kind == "inventory" && !e.Reversed && e.Account == orig.Account && e.Date > orig.Date {
				return errors.New("Revierte primero los ajustes posteriores de esta cuenta.")
			}
		}
	case "depreciate", "dispose":
		asset := b.asset(orig.AssetID)
		if asset == nil {
			return errors.New("No se encuentra la ficha del activo.")
		}
		a.AssetID = orig.AssetID
		if orig.Kind == "dispose" {
			asset.Disposed = ""
			return nil
		}
		if asset.Disposed != "" || asset.LastDate != orig.Date {
			return errors.New("Revierte primero los movimientos posteriores del activo.")
		}
		asset.Depreciated -= orig.Total
		asset.Fiscal -= orig.Fiscal
		a.Fiscal = -orig.Fiscal
		asset.LastDate = ""
		for _, e := range b.Entries {
			if e.Kind == "depreciate" && !e.Reversed && e.AssetID == asset.ID && e.ID != orig.ID {
				asset.LastDate = max(asset.LastDate, e.Date)
			}
		}
	}
	return nil
}
