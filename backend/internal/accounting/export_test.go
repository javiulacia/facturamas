package accounting

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"strings"
	"testing"
)

func readWorkbook(t *testing.T, data []byte) map[string][][]string {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	sheets := map[string][][]string{}
	for _, file := range z.File {
		f, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		buf, err := io.ReadAll(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		var sheet struct {
			Rows []struct {
				Cells []struct {
					Address string  `xml:"r,attr"`
					Text    string  `xml:"is>t"`
					Value   string  `xml:"v"`
					Formula *string `xml:"f"`
				} `xml:"c"`
			} `xml:"sheetData>row"`
		}
		if err := xml.Unmarshal(buf, &sheet); err != nil {
			t.Fatalf("%s: %v", file.Name, err)
		}
		if !strings.HasPrefix(file.Name, "xl/worksheets/") {
			continue
		}
		for _, row := range sheet.Rows {
			var fields []string
			for _, c := range row.Cells {
				if c.Address == "" {
					t.Fatalf("missing cell address in %s", file.Name)
				}
				if c.Formula != nil {
					t.Fatalf("formula in %s", file.Name)
				}
				fields = append(fields, c.Text+c.Value)
			}
			sheets[file.Name] = append(sheets[file.Name], fields)
		}
	}
	if len(sheets) != 6 {
		t.Fatalf("got %d sheets", len(sheets))
	}
	return sheets
}

func TestWorkbookBalancesAndReversals(t *testing.T) {
	b := fixture(t, "company")
	src := sampleSale()
	src.Party = "=1+1</t></is></c><c><f>123</f> & Cliente"
	id := b.add(Command{Kind: "sale", Account: "705", SourceID: src.ID}, &src)
	payment := b.add(Command{Kind: "settle", Date: "2026-02-02", Account: "572", Allocations: []Allocation{{id, 50000}}}, nil)
	b.add(Command{Kind: "reverse", Date: "2026-03-01", Memo: "Pago duplicado", Reverses: payment}, nil)
	b.add(Command{Kind: "reverse", Date: "2026-03-02", Memo: "Factura incorrecta", Reverses: id}, nil)
	supplier := b.add(Command{Kind: "supplier", Supplier: &Party{Account: "410", Name: "Proveedor", TaxID: "P"}}, nil)
	b.add(Command{Kind: "purchase", Date: "2026-03-03", Account: "629", Number: "R1", PartyID: supplier, Taxes: []Tax{{Base: 10000, VAT: 2100, Rate: 21, Deductible: 1000}}}, nil)
	export := func(from, to string) map[string][][]string {
		data, err := Workbook(b.Snapshot, from, to)
		if err != nil {
			t.Fatal(err)
		}
		return readWorkbook(t, data)
	}
	feb := export("2026-02-01", "2026-02-28")
	ledger := feb["xl/worksheets/sheet2.xml"]
	if ledger[1][0] != "430" || ledger[1][7] != "1210.00" || ledger[2][7] != "710.00" {
		t.Fatal(ledger)
	}
	trial := feb["xl/worksheets/sheet3.xml"]
	if trial[1][2] != "1210.00" || trial[1][6] != "710.00" || trial[len(trial)-1][4] != "500.00" || trial[len(trial)-1][5] != "500.00" {
		t.Fatal(trial)
	}
	details := feb["xl/worksheets/sheet6.xml"]
	if details[1][1] != src.Party || details[2][9] != "710.00" {
		t.Fatal(details)
	}
	if len(feb["xl/worksheets/sheet4.xml"]) != 1 {
		t.Fatal("included VAT outside date range")
	}
	march := export("2026-03-01", "2026-03-31")
	sales := march["xl/worksheets/sheet4.xml"]
	if sales[1][5] != "-1000.00" || sales[1][7] != "-210.00" || sales[1][12] != id {
		t.Fatal(sales)
	}
	purchases := march["xl/worksheets/sheet5.xml"]
	if purchases[1][8] != "10.00" || purchases[1][10] != "121.00" {
		t.Fatal(purchases)
	}
	details = march["xl/worksheets/sheet6.xml"]
	if details[2][8] != "-500.00" || details[3][9] != "0.00" {
		t.Fatal(details)
	}
	for _, from := range []string{"2026-02-30", "2026-04-01", ""} {
		if _, err := Workbook(b.Snapshot, from, "2026-03-31"); err == nil {
			t.Fatal("bad dates accepted")
		}
	}
}

func TestWorkbookSpecialPurchases(t *testing.T) {
	percent := 55
	record := func(s Special, total int64, tax Tax) Entry {
		return Entry{ID: s.Mode, Special: &s, Kind: "purchase", Date: "2026-03-01", Party: "Proveedor", TaxID: "P", Total: total, Taxes: []Tax{tax}}
	}
	vat := Tax{Base: 10000, VAT: 2100, Rate: 21, Deductible: 2100}
	v := Snapshot{Entries: []Entry{
		record(Special{Mode: "reverseCharge", Reference: "=SUM(1)"}, 10000, vat),
		record(Special{Mode: "eu"}, 10000, vat),
		record(Special{Mode: "import"}, 2100, vat),
		record(Special{Mode: "prorata", Percent: &percent}, 12100, Tax{Base: 10000, VAT: 2100, Rate: 21, Deductible: 1155}),
		record(Special{Mode: "surcharge", SurchargeRate: 5.2, Surcharge: 520}, 12620, Tax{Base: 10000, VAT: 2100, Rate: 21}),
		record(Special{Mode: "currency", Currency: "USD", ForeignCents: 10000, Exchange: "0.90000001"}, 9000, Tax{Base: 9000}),
	}}
	for i := 4; i < 6; i++ {
		e := v.Entries[i]
		s := *e.Special
		s.Surcharge, s.ForeignCents = -s.Surcharge, -s.ForeignCents
		e.Special = &s
		e.Reverses, e.ID, e.Kind, e.Total, e.Date = e.ID, "undo"+e.ID, "reverse", -e.Total, "2026-04-02"
		e.Taxes = []Tax{{Base: -e.Taxes[0].Base, Rate: e.Taxes[0].Rate, VAT: -e.Taxes[0].VAT}}
		v.Entries = append(v.Entries, e)
	}
	data, err := Workbook(v, "2026-03-01", "2026-04-30")
	if err != nil {
		t.Fatal(err)
	}
	sheets := readWorkbook(t, data)
	received := sheets["xl/worksheets/sheet5.xml"]
	if len(received) != 9 || len(sheets["xl/worksheets/sheet4.xml"]) != 1 {
		t.Fatal("special purchases duplicated or missing")
	}
	if received[1][10] != "100.00" || received[1][14] != "=SUM(1)" || received[1][15] != "Sí" || received[2][15] != "Sí" ||
		received[3][10] != "21.00" || received[4][8] != "11.55" || received[4][16] != "55" || received[5][10] != "126.20" ||
		received[5][17] != "5.2" || received[5][18] != "5.20" || received[6][19] != "USD" || received[6][21] != "0.90000001" ||
		received[7][18] != "-5.20" || received[7][10] != "-126.20" || received[8][20] != "-100.00" || received[8][10] != "-90.00" {
		t.Fatal(received)
	}
}
