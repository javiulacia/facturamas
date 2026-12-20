package accounting

import (
	"fmt"
	"reflect"
	"slices"
	"testing"
)

func amountPtr(n int64) *int64 { return &n }

type adjustmentFixture struct {
	*Book
	t      *testing.T
	events []EventRecord
}

func newAdjustments(t *testing.T) *adjustmentFixture {
	f := &adjustmentFixture{Book: NewBook("example"), t: t}
	f.postCommand(Command{Kind: "setup", Config: &Config{Start: "2024-01-01", Activity: "Venta", Regime: "company", Plan: "pymes", YearStart: 1, Bank: "572"}})
	return f
}

func (f *adjustmentFixture) record(c Command) EventRecord {
	f.t.Helper()
	if c.RequestID == "" {
		c.RequestID = fmt.Sprintf("e%d", f.Revision)
	}
	c.Revision = f.Revision
	r, err := NewRecord(f.profile, c, nil, true)
	if err != nil {
		f.t.Fatal(err)
	}
	return r
}

func (f *adjustmentFixture) postCommand(c Command) {
	f.t.Helper()
	r := f.record(c)
	if err := f.Apply(r); err != nil {
		f.t.Fatal(c.Kind, err)
	}
	f.events = append(f.events, r)
}

func (f *adjustmentFixture) reject(c Command) {
	f.t.Helper()
	// Replay independently: failed commands can leave a provisional book dirty.
	history := append(slices.Clone(f.events), f.record(c))
	if err := ValidateHistory(history); err == nil {
		f.t.Fatalf("accepted invalid %s", c.Kind)
	}
}

func (f *adjustmentFixture) checkLines(pairs ...any) {
	f.t.Helper()
	lines := f.Entries[len(f.Entries)-1].Lines
	if len(lines)*2 != len(pairs) {
		f.t.Fatalf("unexpected lines %+v", lines)
	}
	for i, l := range lines {
		if l.Account != pairs[2*i] || l.Debit-l.Credit != int64(pairs[2*i+1].(int)) {
			f.t.Fatalf("unexpected posting %+v", lines)
		}
	}
}

func TestAssetCumulativeDepreciationAndDisposal(t *testing.T) {
	f := newAdjustments(t)
	f.postCommand(Command{Kind: "asset", RequestID: "machine", Date: "2024-01-17", Memo: "Equipo", Account: "217", Amount: amountPtr(10001), Residual: 1, Months: 3})
	if len(f.Entries) != 0 || len(f.Assets) != 1 {
		t.Fatal("registration duplicated the purchase")
	}
	if f.PendingAdjustment("2024-01-30") != nil || f.PendingAdjustment("2024-01-31") == nil {
		t.Fatal("wrong cutoff")
	}
	d := Command{Kind: "depreciate", RequestID: "jan", AssetID: "machine", Date: "2024-01-31", Fiscal: amountPtr(0)}
	f.postCommand(d)
	f.checkLines("681", 3333, "281", -3333)
	d.RequestID = "feb"
	f.reject(d)
	d.Date = "2024-02-28"
	f.reject(d)
	d.Date = "2024-02-29"
	d.Fiscal = amountPtr(3000)
	f.postCommand(d)
	f.checkLines("681", 3334, "281", -3334)
	f.reject(Command{Kind: "reverse", Reverses: "jan", Date: "2024-03-01", Memo: "Anular"})
	d.RequestID, d.Date, d.Fiscal = "mar", "2024-03-31", amountPtr(4000)
	f.postCommand(d)
	f.checkLines("681", 3333, "281", -3333)
	if f.Assets[0].Fiscal != 7000 || f.Assets[0].Depreciated != 10000 || f.PendingAdjustment("2024-12-31") != nil {
		t.Fatal("residual or fiscal amounts changed")
	}
	f.postCommand(Command{Kind: "dispose", RequestID: "drop", Date: "2024-04-01", AssetID: "machine", Memo: "Baja del equipo"})
	f.checkLines("281", 10000, "671", 1, "217", -10001)
	f.reject(Command{Kind: "reverse", Reverses: "mar", Date: "2024-04-01", Memo: "Anular"})
	f.postCommand(Command{Kind: "reverse", Reverses: "drop", Date: "2024-04-01", Memo: "Anular"})
	f.postCommand(Command{Kind: "reverse", Reverses: "mar", Date: "2024-04-02", Memo: "Anular"})
	if a := f.Assets[0]; a.Disposed != "" || a.LastDate != "2024-02-29" || a.Fiscal != 3000 || a.Depreciated != 6667 {
		t.Fatalf("incorrect reversal %+v", a)
	}
	replay := NewBook(f.profile)
	for _, r := range f.events {
		if err := replay.Apply(r); err != nil {
			t.Fatal(err)
		}
	}
	if !reflect.DeepEqual(replay.Snapshot, f.Snapshot) {
		t.Fatal("replaying events changed the ledger")
	}
}

func TestAssetInputAndClosedPeriod(t *testing.T) {
	f := newAdjustments(t)
	asset := Command{Kind: "asset", RequestID: "m", Date: "2024-01-01", Memo: "Equipo", Account: "217", Amount: amountPtr(10000), Months: 12}
	for _, change := range []func(*Command){
		func(c *Command) { c.Residual = 10000 }, func(c *Command) { c.Months = 0 }, func(c *Command) { c.Amount = nil }, func(c *Command) { c.Account = "572" },
	} {
		bad := asset
		change(&bad)
		f.reject(bad)
	}
	f.postCommand(asset)
	d := Command{Kind: "depreciate", Date: "2024-03-31", AssetID: "m"}
	f.reject(d)
	d.Fiscal = amountPtr(10001)
	f.reject(d)
	d.Fiscal = amountPtr(1200)
	f.postCommand(d)
	f.checkLines("681", 2500, "281", -2500)
	f.postCommand(Command{Kind: "close", Period: "2024-Q1"})
	asset.RequestID = "m2"
	f.reject(asset)
	f.reject(Command{Kind: "dispose", AssetID: "m", Date: "2024-03-31", Memo: "Baja"})
	f.postCommand(Command{Kind: "dispose", AssetID: "m", Date: "2024-04-20", Memo: "Baja"})
	f.checkLines("281", 2500, "671", 7500, "217", -10000)
	d.Date = "2024-04-30"
	f.reject(d)
}

func TestInventoryAdjustsExistingBalance(t *testing.T) {
	f := newAdjustments(t)
	f.postCommand(Command{Kind: "manual", Date: "2024-01-01", Memo: "Apertura", Lines: []Line{{Account: "300", Debit: 400}, {Account: "100", Credit: 400}}})
	f.reject(Command{Kind: "inventory", Account: "300", Date: "2024-03-31"})
	f.postCommand(Command{Kind: "inventory", RequestID: "stock", Account: "300", Date: "2024-03-31", Amount: amountPtr(1000)})
	f.checkLines("300", 600, "610", -600)
	f.reject(Command{Kind: "inventory", Account: "300", Date: "2024-03-31", Amount: amountPtr(900)})
	f.reject(Command{Kind: "inventory", Account: "300", Date: "2024-04-30", Amount: amountPtr(1000)})
	f.postCommand(Command{Kind: "inventory", Account: "300", Date: "2024-06-30", Amount: amountPtr(0)})
	f.checkLines("300", -1000, "610", 1000)
	f.reject(Command{Kind: "reverse", Date: "2024-06-30", Reverses: "stock", Memo: "Anular"})
	f.postCommand(Command{Kind: "inventory", Account: "31001", Date: "2024-06-30", Amount: amountPtr(300)})
	f.checkLines("31001", 300, "611", -300)
}

func TestPeriodificationAndRelease(t *testing.T) {
	for _, expense := range []bool{true, false} {
		f := newAdjustments(t)
		c := Command{Kind: "defer", RequestID: "d", Account: "625", Amount: amountPtr(6000), Memo: "Seguro", Date: "2024-12-31", EndDate: "2025-01-01"}
		if !expense {
			c.Account = "705"
			c.Memo = "Servicio anticipado"
		}
		f.postCommand(c)
		if expense {
			f.checkLines("480", 6000, "625", -6000)
		} else {
			f.checkLines("705", 6000, "485", -6000)
		}
		if f.PendingAdjustment("2024-12-31") != nil || f.PendingAdjustment("2025-01-01") == nil {
			t.Fatal("wrong release date")
		}
		release := Command{Kind: "release", RequestID: "apply", SourceID: "d", Date: "2025-01-02"}
		f.reject(release)
		release.Date = c.EndDate
		f.postCommand(release)
		if expense {
			f.checkLines("480", -6000, "625", 6000)
		} else {
			f.checkLines("705", -6000, "485", 6000)
		}
		if !f.Entries[0].Released || f.PendingAdjustment("2025-12-31") != nil {
			t.Fatal("release pending")
		}
		release.RequestID = "again"
		f.reject(release)
		f.reject(Command{Kind: "reverse", Date: "2025-01-02", Reverses: "d", Memo: "Anular"})
		f.postCommand(Command{Kind: "reverse", Date: "2025-01-02", Reverses: "apply", Memo: "Anular"})
		if f.Entries[0].Released || f.PendingAdjustment("2025-12-31") == nil {
			t.Fatal("lost release after reversal")
		}
		f.postCommand(Command{Kind: "reverse", Date: "2025-01-02", Reverses: "d", Memo: "Anular"})
		if f.PendingAdjustment("2025-12-31") != nil {
			t.Fatal("reversed deferred amount remains due")
		}
	}
}
