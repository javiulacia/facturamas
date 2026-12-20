package accounting

import (
	"archive/zip"
	"bufio"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
)

// money is stored in cents until the final serialization to a numeric cell.
type money int64

type table struct {
	name   string
	header []string
	rows   [][]any
}

func (t *table) add(row ...any) { t.rows = append(t.rows, row) }

type posting struct {
	entry *Entry
	line  Line
}
type accountReport struct {
	opening, debit, credit int64
	rows                   []posting
}
type partyMovement struct {
	doc, entry        *Entry
	invoiced, settled int64
}
type partyReport struct {
	opening int64
	doc     *Entry
	rows    []partyMovement
}

func sides(balance int64) (money, money) {
	return money(max(balance, 0)), money(max(-balance, 0))
}

func role(doc *Entry) string {
	if doc.Kind == "sale" {
		return "Cliente"
	}
	return "Proveedor"
}

// A special purchase contributes one line to the received register. For
// self-assessed VAT, flag the tax on that line rather than fabricating a
// second customer invoice or doubling the taxable base. Signed amount fields
// come from the event, including for a reversal posted in a later period.
func purchaseColumns(s *Special) []any {
	fields := []any{"Ordinaria", "", "", "", "", "", "", "", ""}
	if s == nil {
		return fields
	}
	fields[1] = s.Reference
	switch s.Mode {
	case "reverseCharge":
		fields[0], fields[2] = "Inversión del sujeto pasivo", "Sí"
	case "eu":
		fields[0], fields[2] = "Adquisición intracomunitaria", "Sí"
	case "surcharge":
		fields[0], fields[4], fields[5] = "Recargo de equivalencia", s.SurchargeRate, money(s.Surcharge)
	case "prorata":
		fields[0] = "Prorrata provisional"
		if s.Percent != nil {
			fields[3] = int64(*s.Percent)
		}
	case "import":
		fields[0] = "IVA de importación · DUA"
	case "currency":
		fields[0], fields[6], fields[7], fields[8] = "Moneda extranjera", s.Currency, money(s.ForeignCents), s.Exchange
	}
	return fields
}

// Workbook exports a working copy of the books, including postings before
// the requested interval only in opening balances. Neither current Remaining
// nor Reversed represents the historical balance at the end of the range.
func Workbook(v Snapshot, from, to string) ([]byte, error) {
	if !validDate(from) || !validDate(to) || from > to {
		return nil, errors.New("Elige un intervalo de fechas válido para exportar.")
	}
	journal := table{name: "Diario", header: []string{"Fecha", "Asiento", "Cuenta", "Nombre de cuenta", "Concepto", "Detalle", "Debe (€)", "Haber (€)", "Documento", "Tercero", "NIF", "ID asiento", "Revierte"}}
	ledger := table{name: "Mayor", header: []string{"Cuenta", "Nombre de cuenta", "Fecha", "Asiento", "Concepto", "Debe (€)", "Haber (€)", "Saldo (€)", "ID asiento", "Revierte"}}
	trial := table{name: "Sumas y saldos", header: []string{"Cuenta", "Nombre de cuenta", "Inicial deudor (€)", "Inicial acreedor (€)", "Debe (€)", "Haber (€)", "Final deudor (€)", "Final acreedor (€)"}}
	vatHeader := []string{"Fecha", "Asiento", "Documento", "Tercero", "NIF", "Base (€)", "Tipo IVA (%)", "Cuota (€)", "Deducible (€)", "Retención (€)", "Neto línea (€)", "ID asiento", "Revierte"}
	issued := table{name: "IVA emitidas", header: vatHeader}
	received := table{name: "IVA recibidas", header: append(vatHeader, "Operación", "Referencia justificativa",
		"Autorrepercusión", "Prorrata (%)", "Tipo recargo (%)", "Recargo (€)", "Divisa", "Importe en divisa", "Cambio (€/unidad)")}
	details := table{name: "Terceros", header: []string{"Relación", "Tercero", "NIF", "Fecha", "Asiento", "Documento", "Concepto", "Facturado neto (€)", "Cobro o pago (€)", "Pendiente neto (€)", "ID asiento", "Revierte"}}
	entries := append([]Entry(nil), v.Entries...)
	sort.SliceStable(entries, func(i, j int) bool {
		if entries[i].Date != entries[j].Date {
			return entries[i].Date < entries[j].Date
		}
		return entries[i].Seq < entries[j].Seq
	})
	byID := map[string]*Entry{}
	accounts := map[string]*accountReport{}
	parties := map[string]*partyReport{}
	addParty := func(doc, e *Entry, invoiced, settled int64) {
		id := doc.PartyID
		if id == "" {
			id = strings.ToUpper(strings.TrimSpace(doc.TaxID))
		}
		if id == "" {
			id = doc.ID
		} // identical names do not prove identity
		key := role(doc) + ":" + id
		p := parties[key]
		if p == nil {
			p = &partyReport{doc: doc}
			parties[key] = p
		}
		if e.Date < from {
			p.opening += invoiced - settled
			return
		}
		p.rows = append(p.rows, partyMovement{doc, e, invoiced, settled})
	}
	for i := range entries {
		e := &entries[i]
		if e.Date > to {
			break
		}
		byID[e.ID] = e
		for _, line := range e.Lines {
			a := accounts[line.Account]
			if a == nil {
				a = &accountReport{}
				accounts[line.Account] = a
			}
			if e.Date < from {
				a.opening += line.Debit - line.Credit
				continue
			}
			a.debit += line.Debit
			a.credit += line.Credit
			a.rows = append(a.rows, posting{e, line})
			journal.add(e.Date, e.Seq, line.Account, v.Accounts[line.Account], e.Memo, line.Label,
				money(line.Debit), money(line.Credit), e.Number, e.Party, e.TaxID, e.ID, e.Reverses)
		}
		original, sign := e, int64(1)
		if e.Kind == "reverse" {
			original, sign = byID[e.Reverses], -1
			if original == nil {
				return nil, errors.New("Falta el asiento original de una reversión.")
			}
		}
		switch original.Kind {
		case "sale", "purchase", "expense":
			addParty(original, e, sign*original.Total, 0)
			if e.Date < from {
				continue
			}
			dest := &received
			if original.Kind == "sale" {
				dest = &issued
			}
			if e.Special != nil && len(e.Taxes) != 1 {
				return nil, errors.New("El desglose de una compra especial no tiene una única línea.")
			}
			// Reversal taxes are already signed by the accounting engine.
			for _, t := range e.Taxes {
				net := t.Base + t.VAT - t.Withholding
				if e.Special != nil {
					net = e.Total // DUA pays VAT only. Surcharges increase the supplier balance.
				}
				fields := []any{e.Date, e.Seq, original.Number, original.Party, original.TaxID, money(t.Base), t.Rate,
					money(t.VAT), money(t.Deductible), money(t.Withholding), money(net), e.ID, e.Reverses}
				if dest == &received {
					fields = append(fields, purchaseColumns(e.Special)...)
				}
				dest.add(fields...)
			}
		case "settle":
			for _, al := range original.Allocations {
				doc := byID[al.EntryID]
				if doc == nil {
					return nil, errors.New("Falta el documento vinculado a un cobro o pago.")
				}
				addParty(doc, e, 0, sign*al.Amount)
			}
		}
	}
	var totals [6]money
	for _, code := range sortedReportKeys(accounts) {
		a, name := accounts[code], v.Accounts[code]
		balance := a.opening
		ledger.add(code, name, from, "", "Saldo inicial", money(0), money(0), money(balance), "", "")
		for _, row := range a.rows {
			e, l := row.entry, row.line
			balance += l.Debit - l.Credit
			memo := l.Label
			if memo == "" {
				memo = e.Memo
			}
			ledger.add(code, name, e.Date, e.Seq, memo, money(l.Debit), money(l.Credit), money(balance), e.ID, e.Reverses)
		}
		od, oc := sides(a.opening)
		fd, fc := sides(balance)
		trial.add(code, name, od, oc, money(a.debit), money(a.credit), fd, fc)
		for j, n := range []money{od, oc, money(a.debit), money(a.credit), fd, fc} {
			totals[j] += n
		}
	}
	trial.add("", "Total", totals[0], totals[1], totals[2], totals[3], totals[4], totals[5])
	for _, key := range sortedReportKeys(parties) {
		p := parties[key]
		balance := p.opening
		if balance == 0 && len(p.rows) == 0 {
			continue
		}
		details.add(role(p.doc), p.doc.Party, p.doc.TaxID, from, "", "", "Saldo inicial", money(0), money(0), money(balance), "", "")
		for _, row := range p.rows {
			d, e := row.doc, row.entry
			balance += row.invoiced - row.settled
			details.add(role(d), d.Party, d.TaxID, e.Date, e.Seq, d.Number, e.Memo, money(row.invoiced), money(row.settled), money(balance), e.ID, e.Reverses)
		}
	}
	return writeXLSX([]table{journal, ledger, trial, issued, received, details})
}

func sortedReportKeys[T any](m map[string]T) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

const spreadsheetNS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
const relNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const relStart = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
const xlsxStyles = `<styleSheet xmlns="` + spreadsheetNS + `">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF235FA8"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

func writeXLSX(tables []table) ([]byte, error) {
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	types := `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
	book := `<workbook xmlns="` + spreadsheetNS + `" xmlns:r="` + relNS + `"><bookViews><workbookView/></bookViews><sheets>`
	rels := relStart + `<Relationship Id="styles" Type="` + relNS + `/styles" Target="styles.xml"/>`
	for i, t := range tables {
		id := strconv.Itoa(i + 1)
		path := "worksheets/sheet" + id + ".xml"
		types += `<Override PartName="/xl/` + path + `" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
		book += `<sheet name="` + t.name + `" sheetId="` + id + `" r:id="rId` + id + `"/>`
		rels += `<Relationship Id="rId` + id + `" Type="` + relNS + `/worksheet" Target="` + path + `"/>`
		w, err := z.Create("xl/" + path)
		if err != nil {
			return nil, err
		}
		if err := t.write(w); err != nil {
			return nil, err
		}
	}
	for _, part := range []struct{ path, data string }{
		{"[Content_Types].xml", types + "</Types>"},
		{"_rels/.rels", relStart + `<Relationship Id="rId1" Type="` + relNS + `/officeDocument" Target="xl/workbook.xml"/></Relationships>`},
		{"xl/workbook.xml", book + "</sheets></workbook>"},
		{"xl/_rels/workbook.xml.rels", rels + "</Relationships>"},
		{"xl/styles.xml", xlsxStyles},
	} {
		w, err := z.Create(part.path)
		if err != nil {
			return nil, err
		}
		if _, err = io.WriteString(w, part.data); err != nil {
			return nil, err
		}
	}
	if err := z.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func (t table) write(dst io.Writer) error {
	if len(t.rows) >= 1048576 {
		return errors.New("El intervalo supera el máximo de filas de Excel. Acorta las fechas.")
	}
	w := bufio.NewWriter(dst)
	fmt.Fprintf(w, `<worksheet xmlns="%s"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>`, spreadsheetNS)
	for i, title := range t.header {
		width := max(16, len(title)+4)
		switch title {
		case "Concepto", "Detalle", "Nombre de cuenta", "Tercero", "ID asiento", "Revierte", "Referencia justificativa", "Operación":
			width = 38
		case "Documento":
			width = 24
		}
		fmt.Fprintf(w, `<col min="%d" max="%d" width="%d" customWidth="1"/>`, i+1, i+1, width)
	}
	w.WriteString(`</cols><sheetData><row r="1" ht="22" customHeight="1">`)
	for i, h := range t.header {
		fmt.Fprintf(w, `<c r="%c1" s="1" t="inlineStr"><is><t>%s</t></is></c>`, 'A'+i, h)
	}
	w.WriteString("</row>")
	for i, row := range t.rows {
		fmt.Fprintf(w, `<row r="%d">`, i+2)
		for col, value := range row {
			fmt.Fprintf(w, `<c r="%c%d"`, 'A'+col, i+2)
			switch val := value.(type) {
			case string:
				// Inline strings always stay literal, even if a customer name
				// or a memo begins with '=', '+', '-' or '@'. Never emit <f>.
				if len(val) > 32767 && len(utf16.Encode([]rune(val))) > 32767 {
					return errors.New("Un texto supera el límite de una celda de Excel.")
				}
				w.WriteString(` t="inlineStr"><is><t xml:space="preserve">`)
				if err := xml.EscapeText(w, []byte(val)); err != nil {
					return err
				}
				w.WriteString("</t></is></c>")
			case money:
				if val < -999999999999999 || val > 999999999999999 {
					return errors.New("El importe supera la precisión en céntimos de Excel. Acorta las fechas.")
				}
				sign := ""
				if val < 0 {
					sign = "-"
					val = -val
				}
				fmt.Fprintf(w, ` s="2"><v>%s%d.%02d</v></c>`, sign, val/100, val%100)
			case int64:
				fmt.Fprintf(w, "><v>%d</v></c>", val)
			case float64:
				if math.IsInf(val, 0) || math.IsNaN(val) {
					return errors.New("Porcentaje de IVA no válido.")
				}
				fmt.Fprintf(w, "><v>%s</v></c>", strconv.FormatFloat(val, 'f', -1, 64))
			default:
				return errors.New("Tipo de celda de contabilidad no válido.")
			}
		}
		w.WriteString("</row>")
	}
	fmt.Fprintf(w, `</sheetData><autoFilter ref="A1:%c%d"/></worksheet>`, 'A'+len(t.header)-1, len(t.rows)+1)
	return w.Flush()
}
