package accounting

import (
	"fmt"
	"testing"
)

func TestSpecialPurchases(t *testing.T) {
	ratio := 75
	for _, tc := range []struct {
		spec                Special
		tax                 Tax
		total, cost, output int64
	}{
		{Special{Mode: "reverseCharge"}, Tax{Base: 10000, VAT: 2100, Rate: 21, Deductible: 1000}, 10000, 11100, 2100},
		{Special{Mode: "eu"}, Tax{Base: 10000, VAT: 2100, Rate: 21, Deductible: 2100}, 10000, 10000, 2100},
		{Special{Mode: "import"}, Tax{Base: 10000, VAT: 2100, Rate: 21, Deductible: 2100}, 2100, 0, 0},
		{Special{Mode: "prorata", Percent: &ratio}, Tax{Base: 10000, VAT: 2100, Rate: 21, Deductible: 1575}, 12100, 10525, 0},
		{Special{Mode: "surcharge", SurchargeRate: 5.2, Surcharge: 520}, Tax{Base: 10000, VAT: 2100, Rate: 21}, 12620, 12620, 0},
		{Special{Mode: "currency", Currency: "USD", ForeignCents: 10000, Exchange: "0.95455"}, Tax{Base: 9546}, 9546, 9546, 0},
	} {
		t.Run(tc.spec.Mode, func(t *testing.T) {
			f := fixture(t, "simplified")
			supplier := f.add(Command{Kind: "supplier", Supplier: &Party{Name: "Importación", TaxID: "TEST", Account: "410"}}, nil)
			tc.spec.Reference = "Referencia de prueba"
			c := Command{Kind: "purchase", Number: "Ref-01", Memo: "Prueba", Date: "2026-01-03", PartyID: supplier, Account: "600", Special: &tc.spec, Taxes: []Tax{tc.tax}}
			wrong := c
			bad := tc.tax
			bad.VAT++
			wrong.Taxes = []Tax{bad}
			f.reject(wrong, nil)
			id := f.add(c, nil)
			a := f.get(id)
			balances := map[string]int64{}
			for _, l := range a.Lines {
				balances[l.Account] += l.Debit - l.Credit
			}
			if a.Remaining != tc.total || a.Total != tc.total || balances["600"] != tc.cost || balances["410"] != -tc.total || balances["472"] != tc.tax.Deductible || balances["477"] != -tc.output {
				t.Fatal(balances)
			}
			if err := f.checkVAT("2026-Q1"); err != nil {
				t.Fatal(err)
			}
			reverseID := f.add(Command{Kind: "reverse", Date: "2026-01-04", Reverses: id, Memo: "Corrección"}, nil)
			if f.hasVAT("2026-Q1") || f.get(reverseID).Special.Surcharge != -tc.spec.Surcharge {
				t.Fatal("incorrect reversal")
			}
			if err := ValidateHistory(f.rows); err != nil {
				t.Fatal(err)
			}
		})
	}
}
func TestTaxReviewBlocksClose(t *testing.T) {
	for _, regime := range []string{"objective", "company", "professional"} {
		f := fixture(t, regime)
		if regime != "objective" {
			copy := *f.Config
			copy.VATReview = true
			f.add(Command{Kind: "setup", Config: &copy}, nil)
		}
		if !f.Config.VATReview {
			t.Fatal(regime)
		}
		for _, kind := range []string{"vat", "close", "yearEnd"} {
			f.reject(Command{Kind: kind, Period: "2026-Q1", Date: "2026-12-31", Memo: fmt.Sprint("Prueba ", kind)}, nil)
		}
	}
}
func TestSpecialConversionIsExact(t *testing.T) {
	for _, bad := range []string{"1e3", "1/2", "-1", "1.000000001", "0", ""} {
		if (Special{Currency: "USD", ForeignCents: 100, Exchange: bad}).converted(100) {
			t.Fatal(bad)
		}
	}
	if !(Special{Currency: "USD", ForeignCents: 1, Exchange: "0.50000000"}).converted(1) {
		t.Fatal("half cent lost")
	}
}
