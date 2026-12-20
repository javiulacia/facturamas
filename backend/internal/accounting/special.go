package accounting

import (
	"errors"
	"math"
	"math/big"
	"regexp"
)

// Special records the original evidence and manually confirmed treatment.
// Amounts are cents, Exchange specifies euros for one foreign currency unit.
type Special struct {
	Mode          string  `json:"mode"`
	Reference     string  `json:"reference"`
	Percent       *int    `json:"percent,omitempty"`
	SurchargeRate float64 `json:"surchargeRate,omitempty"`
	Surcharge     int64   `json:"surcharge,omitempty"`
	Currency      string  `json:"currency,omitempty"`
	ForeignCents  int64   `json:"foreignCents,omitempty"`
	Exchange      string  `json:"exchange,omitempty"`
}

var exchangePattern = regexp.MustCompile("^[0-9]{1,12}([.][0-9]{1,8})?$")
var isoCode = regexp.MustCompile("^[A-Z]{3}$")

func selfAssessed(s *Special) bool { return s != nil && (s.Mode == "reverseCharge" || s.Mode == "eu") }
func percentageMatches(base int64, rate float64, amount int64) bool {
	bp := math.Round(rate * 100)
	return rate > 0 && rate <= 100 && math.Abs(bp-rate*100) < 1e-8 && amount == prorate(base, int64(bp), 10000)
}
func (s Special) converted(base int64) bool {
	if !isoCode.MatchString(s.Currency) || s.Currency == "EUR" || !exchangePattern.MatchString(s.Exchange) || s.ForeignCents <= 0 || !bounded(s.ForeignCents) {
		return false
	}
	rate, ok := new(big.Rat).SetString(s.Exchange)
	if !ok || rate.Sign() <= 0 {
		return false
	}
	rate.Mul(rate, big.NewRat(s.ForeignCents, 1))
	rate.Add(rate, big.NewRat(1, 2))
	return new(big.Int).Quo(rate.Num(), rate.Denom()).Cmp(big.NewInt(base)) == 0
}
func (a *Entry) specialPurchase(c Command, contra string) error {
	sp := c.Special
	if len(c.Taxes) != 1 || !textOK(sp.Reference) || c.Taxes[0].Withholding != 0 {
		return errors.New("Indica una referencia documental y un solo desglose sin retención.")
	}
	t := c.Taxes[0]
	if sp.Mode != "currency" && (!percentageMatches(t.Base, t.Rate, t.VAT) || sp.Currency != "" || sp.Exchange != "" || sp.ForeignCents != 0) {
		return errors.New("Revisa el tipo y la cuota de IVA.")
	}
	if (sp.Mode != "surcharge" && (sp.Surcharge != 0 || sp.SurchargeRate != 0)) || (sp.Mode != "prorata" && sp.Percent != nil) {
		return errors.New("Hay campos de otros tratamientos fiscales.")
	}
	cost := t.Base + t.VAT - t.Deductible
	var output int64
	switch sp.Mode {
	case "reverseCharge", "eu":
		// The supplier is owed the taxable base only. The buyer posts both VAT legs.
		a.Total = t.Base
		output = t.VAT
	case "surcharge":
		if t.Deductible != 0 || !percentageMatches(t.Base, sp.SurchargeRate, sp.Surcharge) {
			return errors.New("Revisa el recargo y la cuota no deducible.")
		}
		cost += sp.Surcharge
		a.Total += sp.Surcharge
	case "prorata":
		if sp.Percent == nil || *sp.Percent < 0 || *sp.Percent > 100 || t.Deductible != prorate(t.VAT, int64(*sp.Percent), 100) {
			return errors.New("La cuota deducible no corresponde al porcentaje de prorrata.")
		}
	case "import":
		// The customs base is informational. The purchase has its own invoice.
		if !prefix(contra, "410") || t.VAT == 0 {
			return errors.New("La liquidación de IVA del DUA requiere una cuota y un acreedor 410.")
		}
		cost = t.VAT - t.Deductible
		a.Total = t.VAT
	case "currency":
		if t.VAT != 0 || t.Rate != 0 || t.Deductible != 0 || !sp.converted(t.Base) {
			return errors.New("Revisa la moneda y el tipo de cambio en euros de la compra sin IVA.")
		}
	default:
		return errors.New("Tratamiento especial no reconocido.")
	}
	if !bounded(a.Total) {
		return errors.New("Importe fuera de rango.")
	}
	a.Remaining = a.Total
	a.Special = sp
	a.add(c.Account, cost)
	a.add("472", t.Deductible)
	a.add("477", -output)
	a.add(contra, -a.Total)
	return nil
}
