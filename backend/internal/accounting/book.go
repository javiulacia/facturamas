package accounting

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type Book struct {
	Snapshot
	profile    string
	seen       map[string]Command
	used, ever map[string]bool
	index      map[string]int
	counts     map[int]int64
	documents  map[string]bool
	vat        map[string]bool
}

func NewBook(profile string) *Book {
	accounts := map[string]string{
		"100": "Capital social", "102": "Capital", "120": "Remanente", "129": "Resultado del ejercicio",
		"216": "Mobiliario", "217": "Equipos informáticos", "281": "Amortización acumulada", "300": "Mercaderías",
		"400": "Proveedores", "410": "Acreedores por servicios", "430": "Clientes", "438": "Anticipos de clientes",
		"4700": "Hacienda Pública, deudora por IVA", "472": "IVA soportado", "473": "Retenciones y pagos a cuenta",
		"4750": "Hacienda Pública, acreedora por IVA", "4751": "Retenciones practicadas", "477": "IVA repercutido",
		"570": "Caja", "572": "Bancos", "600": "Compras de mercaderías", "621": "Arrendamientos", "622": "Reparaciones",
		"623": "Servicios profesionales", "625": "Seguros", "626": "Servicios bancarios", "627": "Publicidad", "628": "Suministros", "629": "Otros servicios",
		"630": "Impuesto sobre beneficios", "640": "Sueldos", "681": "Amortización del inmovilizado material", "700": "Ventas de mercaderías", "705": "Prestaciones de servicios",
	}
	return &Book{Snapshot: Snapshot{Accounts: accounts}, profile: profile, seen: map[string]Command{}, used: map[string]bool{}, ever: map[string]bool{}, index: map[string]int{}, counts: map[int]int64{}, documents: map[string]bool{}, vat: map[string]bool{}}
}
func (b *Book) View(s Sources) Snapshot {
	v := b.Snapshot
	v.Items = s.Items
	v.Clients = s.Clients
	for i := range v.Clients {
		v.Clients[i].Account = "430"
	}
	if b.Config != nil {
		for _, src := range s.Items {
			if (src.Date >= b.Config.Start || !validDate(src.Date)) && !b.used[src.Kind+":"+src.ID] {
				v.Pending = append(v.Pending, src)
			}
		}
	}
	b.preview(&v)
	return v
}
func sourceKey(c Command) (string, string) {
	switch c.Kind {
	case "sale", "expense":
		return c.Kind, c.SourceID
	case "purchase":
		if c.SourceID != "" {
			return "expense", c.SourceID
		}
	case "match":
		return "bank", c.BankID
	case "bank", "settle":
		if c.BankID != "" || c.Kind == "bank" {
			return "bank", c.BankID
		}
	}
	return "", ""
}

var code = regexp.MustCompile("^[0-9]{3,12}$")
var periodRE = regexp.MustCompile("^[1-9][0-9]{3}-Q[1-4]$")

func validDate(d string) bool {
	t, e := time.Parse(time.DateOnly, d)
	return e == nil && t.Year() >= 1900 && t.Year() <= 9998
}
func quarter(d string) string {
	if !validDate(d) {
		return ""
	}
	m, _ := strconv.Atoi(d[5:7])
	return fmt.Sprintf("%s-Q%d", d[:4], (m-1)/3+1)
}
func end(q string) string {
	if !periodRE.MatchString(q) {
		return ""
	}
	return q[:4] + []string{"-03-31", "-06-30", "-09-30", "-12-31"}[q[6]-'1']
}
func textOK(s string) bool { return strings.TrimSpace(s) != "" && len(s) <= 2000 }
func prefix(a string, p ...string) bool {
	if !code.MatchString(a) {
		return false
	}
	for _, v := range p {
		if strings.HasPrefix(a, v) {
			return true
		}
	}
	return false
}
func (b *Book) get(id string) *Entry {
	if i, ok := b.index[id]; ok {
		return &b.Entries[i]
	}
	return nil
}
func (b *Book) setup(c *Config, company bool) error {
	if c == nil || !validDate(c.Start) || !textOK(c.Activity) || !prefix(c.Bank, "572") || c.YearStart < 1 || c.YearStart > 12 || !slices.Contains([]string{"company", "professional", "normal", "nonmercantile", "simplified", "objective"}, c.Regime) || (c.Regime == "company") != company || (c.Plan != "pymes" && c.Plan != "pgc") {
		return errors.New("Revisa el régimen, la actividad, el banco y el ejercicio del perfil.")
	}
	cfg := *c
	c = &cfg
	if c.Regime == "objective" {
		c.VATReview = true
	}
	if c.Auto && c.VATReview {
		return errors.New("Desactiva el registro automático durante la revisión manual de IVA.")
	}
	if old := b.Config; old != nil && (len(b.Entries) > 0 || len(b.Closed) > 0 || len(b.Assets) > 0) && (c.Start != old.Start || c.YearStart != old.YearStart || c.Plan != old.Plan || c.Regime != old.Regime) {
		return errors.New("El régimen, plan y ejercicio están bloqueados por el historial.")
	}
	if b.Accounts[c.Bank] == "" {
		b.Accounts[c.Bank] = "Bancos"
	}
	b.Config = c
	return nil
}
func (b *Book) post(e event) error {
	c, s := e.Command, e.Source
	if c.AdvanceID != "" && c.Kind != "sale" {
		return errors.New("Aplica el anticipo sobre la factura final.")
	}
	if c.Special != nil && (c.Kind != "purchase" || c.SourceID != "") {
		return errors.New("Usa el formulario de compra especial sin vincular un gasto previo.")
	}
	kind, id := sourceKey(c)
	if (kind == "") != (s == nil) {
		return errors.New("Referencia de origen incorrecta.")
	}
	if c.Kind == "setup" {
		return b.setup(c.Config, e.Company)
	}
	if b.Config == nil || e.Company != (b.Config.Regime == "company") {
		return errors.New("Configura la contabilidad del perfil antes de continuar.")
	}
	if s != nil {
		key := kind + ":" + id
		if s.Kind != kind || id == "" || s.ID != id || s.Issue != "" || s.Currency != "EUR" || !validDate(s.Date) || s.Date < b.Config.Start || s.Total == 0 || !bounded(s.Total) || b.used[key] {
			return errors.New("Origen ya contabilizado, fuera de fechas o pendiente de revisión en euros.")
		}
		b.used[key] = true
		b.ever[key] = true
	}
	a := Entry{ID: c.RequestID, Kind: c.Kind, Date: c.Date, Memo: strings.TrimSpace(c.Memo), Account: c.Account}
	var err error
	switch c.Kind {
	case "match", "unmatch":
		return b.match(c, s)
	case "yearEnd":
		if b.Config.VATReview {
			return errors.New("Cierre bloqueado por revisión fiscal manual.")
		}
		return b.yearEnd(e)
	case "asset":
		return b.registerAsset(c)
	case "depreciate", "dispose", "inventory", "defer", "release":
		err = b.adjustment(&a, c)
	case "supplier":
		if c.Supplier == nil || !textOK(c.Supplier.Name) || !textOK(c.Supplier.TaxID) || !prefix(c.Supplier.Account, "400", "410") {
			return errors.New("Indica nombre, NIF y cuenta 400 o 410 del proveedor.")
		}
		p := *c.Supplier
		p.ID = c.RequestID
		p.TaxID = strings.ToUpper(strings.TrimSpace(p.TaxID))
		for _, prev := range b.Suppliers {
			if prev.TaxID == p.TaxID {
				return errors.New("El NIF ya está registrado en este perfil.")
			}
		}
		b.Suppliers = append(b.Suppliers, p)
		if b.Accounts[p.Account] == "" {
			b.Accounts[p.Account] = p.Name
		}
		return nil
	case "account":
		if !code.MatchString(c.Account) || !textOK(a.Memo) || b.Accounts[c.Account] != "" {
			return errors.New("Revisa el código y el nombre de la nueva cuenta.")
		}
		b.Accounts[c.Account] = a.Memo
		return nil
	case "manual":
		a.Lines = c.Lines
	case "sale", "purchase", "expense":
		err = b.invoice(&a, c, s)
	case "settle":
		err = b.settle(&a, c, s)
	case "bank":
		if !code.MatchString(c.Account) || c.Account == b.Config.Bank {
			return errors.New("Indica una contrapartida distinta del banco.")
		}
		a.BankID = s.ID
		a.SourceID = s.ID
		a.Date = s.Date
		a.Total = s.Total
		a.add(b.Config.Bank, s.Total)
		a.add(c.Account, -s.Total)
		if a.Memo == "" {
			a.Memo = "Movimiento bancario " + s.Number
		}
	case "reverse":
		err = b.reverse(&a, c.Reverses)
	case "vat", "close", "reopen":
		if c.Kind != "reopen" && b.Config.VATReview {
			return errors.New("El perfil requiere revisión manual del IVA. No se puede liquidar ni cerrar automáticamente.")
		}
		if !validDate(end(c.Period)) || end(c.Period) < b.Config.Start {
			return errors.New("Selecciona un trimestre del ejercicio.")
		}
		i := slices.Index(b.Closed, c.Period)
		if c.Kind == "reopen" {
			if end(c.Period) <= b.lockedThrough() {
				return errors.New("El ejercicio ya está cerrado. No se puede reabrir el trimestre.")
			}
			if i < 0 || !textOK(c.Memo) {
				return errors.New("Selecciona un trimestre bloqueado y justifica la reapertura.")
			}
			b.Closed = slices.Delete(b.Closed, i, i+1)
			return nil
		}
		if i >= 0 {
			return errors.New("El trimestre está cerrado.")
		}
		if !b.vat[c.Period] {
			if err := b.checkVAT(c.Period); err != nil {
				return err
			}
		}
		if c.Kind == "close" {
			if !b.vat[c.Period] && b.hasVAT(c.Period) {
				return errors.New("Liquida primero el IVA del trimestre.")
			}
			b.Closed = append(b.Closed, c.Period)
			return nil
		}
		err = b.liquidate(&a, c.Period)
	default:
		return errors.New("Operación contable desconocida.")
	}
	if err != nil {
		return err
	}
	return b.insert(a)
}

const limit int64 = 9_000_000_000_000

func bounded(n int64) bool { return n >= -limit && n <= limit }
func (a *Entry) add(account string, n int64) {
	if n == 0 {
		return
	}
	l := Line{Account: account, Label: a.Memo}
	if n > 0 {
		l.Debit = n
	} else {
		l.Credit = -n
	}
	a.Lines = append(a.Lines, l)
}
func (b *Book) insert(a Entry) error {
	if !validDate(a.Date) || a.Date < b.Config.Start || !textOK(a.Memo) || len(a.Lines) < 2 || len(a.Lines) > 2000 {
		return errors.New("El asiento requiere una fecha válida, un concepto y al menos dos apuntes.")
	}
	q := quarter(a.Date)
	if b.get(a.ID) != nil {
		return ErrConflict
	}
	if slices.Contains(b.Closed, q) && !annualPosting(a.Kind) {
		return errors.New("Este periodo está cerrado.")
	}
	var d, h int64
	for _, l := range a.Lines {
		if !code.MatchString(l.Account) || !bounded(l.Debit) || !bounded(l.Credit) || l.Debit < 0 || l.Credit < 0 || (l.Debit == 0) == (l.Credit == 0) {
			return errors.New("Cada apunte necesita cuenta y un importe positivo en un único lado.")
		}
		if b.vat[q] && a.Kind != "vat" && !annualPosting(a.Kind) && prefix(l.Account, "472", "477") {
			return errors.New("Revierte la liquidación antes de modificar el IVA.")
		}
		d += l.Debit
		h += l.Credit
		if b.Accounts[l.Account] == "" {
			b.Accounts[l.Account] = "Cuenta " + l.Account
		}
	}
	if d != h || !bounded(d) {
		return errors.New("El asiento no cuadra o supera el límite admitido.")
	}
	t, _ := time.Parse(time.DateOnly, a.Date)
	year := t.Year()
	if int(t.Month()) < b.Config.YearStart {
		year--
	}
	b.counts[year]++
	a.Seq = b.counts[year]
	a.Period = q
	b.index[a.ID] = len(b.Entries)
	b.Entries = append(b.Entries, a)
	return nil
}
