package accounting

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// Each annual event generates the three entries together. Replaying a journal
// reconstructs both sides of the boundary, even after a crash during closing.
type Annual struct {
	Start  string   `json:"start"`
	End    string   `json:"end"`
	Next   string   `json:"next"`
	Profit int64    `json:"profit"`
	Result string   `json:"result,omitempty"`
	Close  string   `json:"close,omitempty"`
	Open   string   `json:"open,omitempty"`
	Memo   string   `json:"memo,omitempty"`
	Issues []string `json:"issues,omitempty"`
}

func (b *Book) lockedThrough() string {
	if n := len(b.Years); n > 0 {
		return b.Years[n-1].End
	}
	return ""
}
func (b *Book) annual(instant time.Time) (Annual, map[string]int64) {
	start := b.Config.Start
	if n := len(b.Years); n > 0 {
		start = b.Years[n-1].Next
	}
	first, _ := time.Parse(time.DateOnly, start)
	year := first.Year()
	if int(first.Month()) >= b.Config.YearStart {
		year++
	}
	next := time.Date(year, time.Month(b.Config.YearStart), 1, 0, 0, 0, 0, time.UTC)
	summary := Annual{Start: start, End: next.AddDate(0, 0, -1).Format(time.DateOnly), Next: next.Format(time.DateOnly)}
	warn := func(msg string) { summary.Issues = append(summary.Issues, msg) }
	if b.Config.VATReview {
		warn("El perfil requiere revisión manual del IVA.")
	}
	if !validDate(summary.Next) {
		warn("El siguiente ejercicio se sale del calendario admitido.")
	}
	zone, err := time.LoadLocation("Europe/Madrid")
	if err != nil || instant.In(zone).Format(time.DateOnly) < summary.End {
		warn("Todavía no se ha alcanzado la fecha de cierre.")
	}
	if (b.Config.YearStart-1)%3 != 0 {
		warn("El cierre automático requiere que el ejercicio termine en un límite trimestral. Conserva el calendario fiscal y revisa el cierre con tu asesoría.")
	}
	for date := time.Date(first.Year(), ((first.Month()-1)/3)*3+1, 1, 0, 0, 0, 0, time.UTC); date.Before(next); date = date.AddDate(0, 3, 0) {
		q := quarter(date.Format(time.DateOnly))
		if !slices.Contains(b.Closed, q) {
			warn("Falta bloquear " + q + ".")
		}
	}
	if slices.Contains(b.Closed, quarter(summary.Next)) {
		warn("El periodo de apertura está bloqueado.")
	}
	if err := b.PendingAdjustment(summary.End); err != nil {
		warn(err.Error())
	}
	balances := map[string]int64{}
	for _, a := range b.Entries {
		if a.Date < summary.Start || a.Date > summary.End {
			continue
		}
		for _, l := range a.Lines {
			balances[l.Account] += l.Debit - l.Credit
			if prefix(l.Account, "6", "7") {
				summary.Profit += l.Credit - l.Debit
			}
		}
	}
	for acc, n := range balances {
		if n != 0 && !prefix(acc, "1", "2", "3", "4", "5", "6", "7") {
			warn("Revisa la cuenta " + acc + " fuera de los grupos de cierre automático.")
		}
	}
	slices.Sort(summary.Issues)
	return summary, balances
}
func (b *Book) yearEnd(e event) error {
	c := e.Command
	y, balances := b.annual(e.At)
	if len(y.Issues) > 0 {
		return errors.New(strings.Join(y.Issues, " "))
	}
	if c.Date != y.End || !textOK(c.Memo) {
		return errors.New("Comprueba la fecha de fin de ejercicio y las comprobaciones realizadas.")
	}
	y.Memo = strings.TrimSpace(c.Memo)
	entry := func(kind, label, date string) Entry {
		return Entry{ID: fmt.Sprintf("yr_%s_%s", c.RequestID, kind), Kind: kind, Memo: label + " · " + y.End, Date: date}
	}
	result := entry("result", "Regularización del resultado", y.End)
	closeEntry := entry("yearClose", "Cierre del ejercicio", y.End)
	openEntry := entry("yearOpen", "Apertura automática", y.Next)
	keys := []string{"129"}
	for k := range balances {
		if k != "129" {
			keys = append(keys, k)
		}
	}
	slices.Sort(keys)
	balances["129"] -= y.Profit
	for _, k := range keys {
		n := balances[k]
		if prefix(k, "6", "7") {
			result.add(k, -n)
		} else {
			closeEntry.add(k, -n)
			openEntry.add(k, n)
		}
	}
	result.add("129", -y.Profit)
	if len(result.Lines) > 0 {
		y.Result = result.ID
		if err := b.insert(result); err != nil {
			return err
		}
	}
	if len(closeEntry.Lines) > 0 {
		y.Close = closeEntry.ID
		y.Open = openEntry.ID
		if err := b.insert(closeEntry); err != nil {
			return err
		}
		if err := b.insert(openEntry); err != nil {
			return err
		}
	}
	b.Years = append(b.Years, y)
	return nil
}
func annualPosting(k string) bool { return k == "result" || k == "yearClose" || k == "yearOpen" }
func (b *Book) preview(v *Snapshot) {
	if b.Config == nil {
		return
	}
	y, _ := b.annual(time.Now())
	for _, src := range v.Pending {
		if !validDate(src.Date) || src.Date <= y.End {
			y.Issues = append(y.Issues, "Hay documentos o movimientos pendientes de revisar.")
			break
		}
	}
	v.NextYear = &y
}
