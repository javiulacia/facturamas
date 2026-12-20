package accounting

import (
	"fmt"
	"reflect"
	"slices"
	"testing"
)

type scenario struct {
	*Book
	t       *testing.T
	rows    []EventRecord
	company bool
}

func fixture(t *testing.T, regime string) *scenario {
	t.Helper()
	f := &scenario{Book: NewBook("perfil"), t: t, company: regime == "company"}
	f.add(Command{Kind: "setup", Config: &Config{Activity: "Servicios", Bank: "572", Start: "2026-01-01", Plan: "pymes", Regime: regime, YearStart: 1}}, nil)
	return f
}
func (f *scenario) record(c Command, s *Source) EventRecord {
	f.t.Helper()
	c.Revision = f.Revision
	c.RequestID = fmt.Sprint("e", c.Revision+1)
	r, err := NewRecord(f.profile, c, s, f.company)
	if err != nil {
		f.t.Fatal(err)
	}
	return r
}
func (f *scenario) add(c Command, s *Source) string {
	f.t.Helper()
	r := f.record(c, s)
	if err := f.Apply(r); err != nil {
		f.t.Fatal(c.Kind, err)
	}
	f.rows = append(f.rows, r)
	return fmt.Sprint("e", f.Revision)
}
func (f *scenario) reject(c Command, s *Source) {
	f.t.Helper()
	if ValidateHistory(append(f.rows, f.record(c, s))) == nil {
		f.t.Fatal("accepted", c.Kind)
	}
}
func sampleSale() Source {
	return Source{ID: "inv", Date: "2026-01-15", Kind: "sale", Currency: "EUR", Number: "F-1", Party: "Cliente", TaxID: "TEST", Memo: "Servicios", Total: 121000, Taxes: []Tax{{Base: 100000, Rate: 21, VAT: 21000}}}
}
func TestAcceptance(t *testing.T) {
	for _, regime := range []string{"company", "normal", "professional", "simplified", "nonmercantile"} {
		t.Run(regime, func(t *testing.T) {
			f := fixture(t, regime)
			s := sampleSale()
			sale := Command{Kind: "sale", SourceID: "inv", Account: "705"}
			id := f.add(sale, &s)
			f.reject(sale, &s)
			pay := func(id string, amt int64) Command {
				return Command{Kind: "settle", Date: "2026-02-10", Account: "572", Allocations: []Allocation{{id, amt}}}
			}
			f.add(pay(id, 50000), nil)
			if f.get(id).Remaining != 71000 {
				t.Fatal("partial")
			}
			f.reject(pay(id, 71001), nil)
			f.add(pay(id, 71000), nil)
			sup := f.add(Command{Kind: "supplier", Supplier: &Party{Name: "Proveedor", TaxID: "P", Account: "410"}}, nil)
			p := Command{Kind: "purchase", Date: "2026-01-22", Account: "629", Number: "R1", PartyID: sup, Taxes: []Tax{{Base: 10000, VAT: 2100, Rate: 21, Deductible: 2100}}}
			cost := f.add(p, nil)
			f.reject(p, nil)
			f.add(pay(cost, 12100), nil)
			var debit, credit int64
			balances := map[string]int64{}
			for _, a := range f.Entries {
				for _, l := range a.Lines {
					debit += l.Debit
					credit += l.Credit
					balances[l.Account] += l.Debit - l.Credit
				}
			}
			if len(f.Entries) != 5 || debit != 266200 || credit != debit || balances["572"] != 108900 || -balances["705"]-balances["629"] != 90000 || balances["430"] != 0 || balances["410"] != 0 {
				t.Fatal(debit, credit, balances)
			}
			q := Command{Kind: "close", Period: "2026-Q1"}
			f.reject(q, nil)
			vat := Command{Kind: "vat", Period: q.Period}
			vid := f.add(vat, nil)
			f.reject(vat, nil)
			if !slices.ContainsFunc(f.get(vid).Lines, func(l Line) bool { return l.Account == "4750" && l.Credit == 18900 }) {
				t.Fatal(f.get(vid))
			}
			f.add(q, nil)
			undo := Command{Kind: "reverse", Reverses: vid, Date: "2026-03-31", Memo: "Revisión"}
			f.reject(undo, nil)
			f.add(Command{Kind: "reopen", Period: q.Period, Memo: "Corrección comprobada"}, nil)
			f.add(undo, nil)
			f.add(vat, nil)
			restored := NewBook(f.profile)
			for _, r := range f.rows {
				if err := restored.Apply(r); err != nil {
					t.Fatal(err)
				}
			}
			if !reflect.DeepEqual(f.Snapshot, restored.Snapshot) {
				t.Fatal("different replay")
			}
			if ValidateHistory(f.rows[1:]) == nil || ValidateHistory(append(f.rows, f.rows[0])) == nil {
				t.Fatal("history accepted")
			}
		})
	}
}
func TestPartialWithholdingBankAndReversals(t *testing.T) {
	f := fixture(t, "professional")
	s := sampleSale()
	s.Taxes[0].Withholding = 15000
	s.Total -= 15000
	id := f.add(Command{Kind: "sale", SourceID: s.ID, Account: "705"}, &s)
	bank := Source{Kind: "bank", ID: "b", Date: "2026-01-17", Currency: "EUR", Total: 10000}
	cmd := Command{Kind: "settle", Account: "572", BankID: "b", Fee: 25, Date: bank.Date, Allocations: []Allocation{{id, 10025}}}
	wrong := bank
	wrong.Total++
	f.reject(cmd, &wrong)
	pay := f.add(cmd, &bank)
	f.reject(cmd, &bank)
	undo := Command{Kind: "reverse", Reverses: pay, Date: bank.Date, Memo: "Banco incorrecto"}
	f.add(undo, nil)
	f.reject(undo, nil)
	if f.get(id).Remaining != s.Total {
		t.Fatal("not recovered")
	}
	f.add(cmd, &bank)
	f.add(Command{Kind: "settle", Account: "570", Date: "2026-01-18", Allocations: []Allocation{{id, 95975}}}, nil)
	var tax int64
	for _, a := range f.Entries {
		for _, l := range a.Lines {
			if l.Account == "473" {
				tax += l.Debit - l.Credit
			}
		}
	}
	if tax != 15000 || f.get(id).Remaining != 0 {
		t.Fatal(tax)
	}
}
func TestRefuseInvalidHistory(t *testing.T) {
	f := fixture(t, "company")
	c := Command{Kind: "manual", Memo: "Prueba", Date: "2026-01-01", Lines: []Line{{Account: "572", Debit: 100}, {Account: "100", Credit: 99}}}
	f.reject(c, nil)
	c.Lines[1].Credit = 100
	c.Date = "2026-02-31"
	f.reject(c, nil)
	c.Date = "2026-02-13"
	r := f.record(c, nil)
	r.ProfileID = "otro"
	if f.Apply(r) == nil {
		t.Fatal("other profile accepted")
	}
	f.add(c, nil)
}
