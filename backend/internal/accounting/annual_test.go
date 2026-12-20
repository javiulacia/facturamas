package accounting

import (
	"fmt"
	"reflect"
	"testing"
)

func yearFixture(t *testing.T, month int) *scenario {
	t.Helper()
	f := &scenario{Book: NewBook("perfil"), t: t, company: true}
	f.add(Command{Kind: "setup", Config: &Config{Activity: "Servicios", Bank: "572", Start: fmt.Sprintf("2023-%02d-01", month), Plan: "pgc", Regime: "company", YearStart: month}}, nil)
	return f
}
func TestYearEndAndFollowingYear(t *testing.T) {
	for _, tc := range []struct {
		month     int
		end, next string
		periods   []string
	}{
		{1, "2023-12-31", "2024-01-01", []string{"2023-Q1", "2023-Q2", "2023-Q3", "2023-Q4"}},
		{4, "2024-03-31", "2024-04-01", []string{"2023-Q2", "2023-Q3", "2023-Q4", "2024-Q1"}},
	} {
		f := yearFixture(t, tc.month)
		f.add(Command{Kind: "manual", Memo: "Venta", Date: "2023-05-01", Lines: []Line{{Account: "572", Debit: 100000}, {Account: "705", Credit: 100000}}}, nil)
		f.add(Command{Kind: "manual", Memo: "Coste", Date: "2023-05-02", Lines: []Line{{Account: "623", Debit: 10000}, {Account: "572", Credit: 10000}}}, nil)
		c := Command{Kind: "yearEnd", Date: tc.end, Memo: "Ajustes comprobados"}
		f.reject(c, nil)
		for _, p := range tc.periods {
			f.add(Command{Kind: "close", Period: p}, nil)
		}
		f.add(c, nil)
		if len(f.Entries) != 5 || len(f.Years) != 1 || f.Years[0].Profit != 90000 {
			t.Fatal(f.Entries)
		}
		y := f.Years[0]
		if f.get(y.Open).Date != tc.next || f.get(y.Open).Seq != 1 {
			t.Fatal("opening")
		}
		balance := map[string]int64{}
		for _, a := range f.Entries {
			for _, l := range a.Lines {
				balance[l.Account] += l.Debit - l.Credit
			}
		}
		if balance["572"] != 90000 || balance["129"] != -90000 || balance["623"] != 0 || balance["705"] != 0 {
			t.Fatal(balance)
		}
		f.reject(c, nil)
		f.reject(Command{Kind: "reopen", Period: tc.periods[0], Memo: "Intento de reapertura"}, nil)
		f.reject(Command{Kind: "reverse", Reverses: y.Open, Memo: "Anular apertura", Date: tc.next}, nil)
		clone := NewBook(f.profile)
		for _, r := range f.rows {
			if err := clone.Apply(r); err != nil {
				t.Fatal(err)
			}
		}
		if !reflect.DeepEqual(f.Snapshot, clone.Snapshot) {
			t.Fatal("annual replay changed snapshot")
		}
	}
}
func TestCannotCloseOverdueAsset(t *testing.T) {
	f := yearFixture(t, 1)
	cost := int64(10000)
	f.add(Command{Kind: "asset", Account: "217", Memo: "Ordenador", Amount: &cost, Date: "2023-01-01", Months: 24}, nil)
	for i := 1; i <= 4; i++ {
		f.add(Command{Kind: "close", Period: fmt.Sprintf("2023-Q%d", i)}, nil)
	}
	f.reject(Command{Kind: "yearEnd", Date: "2023-12-31", Memo: "Comprobado"}, nil)
	if v := f.View(Sources{}); len(v.NextYear.Issues) == 0 {
		t.Fatal("unreported depreciation")
	}
}
