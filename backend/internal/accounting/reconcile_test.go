package accounting

import "testing"

func TestAdvanceAndLateBankStatement(t *testing.T) {
	f := fixture(t, "professional")
	s := sampleSale()
	s.ID = "deposit"
	s.Number = "A01"
	s.Taxes = []Tax{{Base: 20000, VAT: 4200, Rate: 21}}
	s.Total = 24200
	original := f.add(Command{Kind: "sale", Account: "438", SourceID: s.ID}, &s)
	invoice := sampleSale()
	invoice.Date = "2026-03-01"
	final := Command{Kind: "sale", Account: "705", SourceID: invoice.ID, AdvanceID: original}
	f.reject(final, &invoice)
	pay := f.add(Command{Kind: "settle", Date: "2026-01-16", Account: "572", Allocations: []Allocation{{original, 24200}}}, nil)
	bank := Source{ID: "first", Kind: "bank", Date: "2026-01-16", Total: 24200, Currency: "EUR"}
	match := Command{Kind: "match", EntryID: pay, BankID: bank.ID}
	wrong := bank
	wrong.Total--
	f.reject(match, &wrong)
	f.add(match, &bank)
	f.reject(match, &bank)
	if len(f.Entries) != 2 || !f.get(pay).Matched {
		t.Fatal("duplicate payment")
	}
	f.add(Command{Kind: "unmatch", EntryID: pay, Memo: "Corrección"}, nil)
	if f.get(pay).BankID != "" {
		t.Fatal("still linked")
	}
	f.add(match, &bank)
	f.reject(final, &invoice)
	invoice.Taxes = append(invoice.Taxes, Tax{Base: -20000, VAT: -4200, Rate: 21})
	invoice.Total = 96800
	other := invoice
	other.TaxID = "OTRO"
	f.reject(final, &other)
	id := f.add(final, &invoice)
	f.reject(Command{Kind: "reverse", Reverses: pay, Date: invoice.Date, Memo: "Corregir"}, nil)
	balances := map[string]int64{}
	for _, a := range f.Entries {
		for _, l := range a.Lines {
			balances[l.Account] += l.Debit - l.Credit
		}
	}
	if len(f.Entries) != 3 || balances["430"] != 96800 || balances["477"] != -21000 || balances["705"] != -100000 || balances["438"] != 0 || balances["572"] != 24200 {
		t.Fatal(balances)
	}
	f.add(Command{Kind: "reverse", Reverses: id, Date: invoice.Date, Memo: "Error"}, nil)
	if f.get(original).AppliedBy != "" {
		t.Fatal("advance still used")
	}
	if err := ValidateHistory(f.rows); err != nil {
		t.Fatal(err)
	}
}
