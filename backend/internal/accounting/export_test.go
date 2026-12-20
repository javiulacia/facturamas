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
