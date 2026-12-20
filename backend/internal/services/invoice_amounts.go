package services

import (
	"errors"
	"math"
	"math/big"
	"strconv"

	"facturamas-api/internal/domain"
)

// Keep cents exactly representable across the existing JSON and BSON
// decimal-in-a-double fields. Also bounds every intermediate int64 sum.
const maxCents int64 = 1_000_000_000_000_000

var errInvalidMoney = errors.New("Revisa los importes y tipos impositivos del documento. El cálculo excede los límites admitidos.")

func validCents(n int64) bool { return n >= -maxCents && n <= maxCents }
func euros(n int64) float64   { return float64(n) / 100 }

// Recover the shortest round-tripping decimal representation before any
// multiplication. Using Rat.SetFloat64 here would preserve binary error.
func decimal(n float64) *big.Rat {
	v, _ := new(big.Rat).SetString(strconv.FormatFloat(n, 'f', -1, 64))
	return v
}

func roundedCents(value *big.Rat) (int64, error) {
	// FloatString rounds exact ties away from zero, including discounts.
	v, err := strconv.ParseInt(value.FloatString(0), 10, 64)
	if err != nil || !validCents(v) {
		return 0, errInvalidMoney
	}
	return v, nil
}

type invoiceCents struct {
	base, vat, withheld, total int64
}

func lineCents(line domain.InvoiceLine) (invoiceCents, error) {
	var out invoiceCents
	if math.IsNaN(line.Quantity) || math.IsNaN(line.UnitPrice) || math.IsNaN(line.VAT) || math.IsNaN(line.Withholding) ||
		math.Abs(line.Quantity) > 1e10 || line.Quantity == 0 || line.UnitPrice < 0 || line.UnitPrice > 1e10 ||
		line.VAT < 0 || line.VAT > 100 || line.Withholding < 0 || line.Withholding > 100 {
		return out, errInvalidMoney
	}
	base := new(big.Rat).Mul(decimal(line.Quantity), decimal(line.UnitPrice))
	var err error
	out.base, err = roundedCents(base.Mul(base, big.NewRat(100, 1)))
	if err != nil {
		return out, err
	}
	tax := func(rate float64) (int64, error) {
		return roundedCents(new(big.Rat).Mul(big.NewRat(out.base, 100), decimal(rate)))
	}
	if out.vat, err = tax(line.VAT); err != nil {
		return out, err
	}
	if out.withheld, err = tax(line.Withholding); err != nil {
		return out, err
	}
	out.total = out.base + out.vat - out.withheld
	if !validCents(out.total) {
		return out, errInvalidMoney
	}
	return out, nil
}

func (c *invoiceCents) add(line invoiceCents) error {
	c.base += line.base
	c.vat += line.vat
	c.withheld += line.withheld
	c.total += line.total
	if !validCents(c.base) || !validCents(c.vat) || !validCents(c.withheld) || !validCents(c.total) {
		return errInvalidMoney
	}
	return nil
}

func calculateTotalsFromLines(lines []domain.InvoiceLine, subtotalOut, vatAmountOut, withholdingAmountOut, grandTotalOut *float64) error {
	var sum invoiceCents
	for i := range lines {
		c, err := lineCents(lines[i])
		if err != nil {
			return err
		}
		if err := sum.add(c); err != nil {
			return err
		}
		lines[i].Subtotal, lines[i].VATAmount = euros(c.base), euros(c.vat)
		lines[i].WithholdingAmount, lines[i].LineTotal = euros(c.withheld), euros(c.total)
	}
	*subtotalOut, *vatAmountOut = euros(sum.base), euros(sum.vat)
	*withholdingAmountOut, *grandTotalOut = euros(sum.withheld), euros(sum.total)
	return nil
}
