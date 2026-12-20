package services

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"

	"facturamas-api/internal/accounting"
	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const accountingCollection = accounting.Collection

// An intact ledger must not be used to replace its linked documents with
// different amounts, move them to another profile or remove them altogether.
func checkHistorySources(b *domain.BackupData, groups map[string][]any) error {
	if len(b.AccountingEvents) == 0 {
		return nil
	}
	type key struct{ profile, kind, id string }
	type document func() accounting.Source
	docs := map[key]document{}
	companies := map[string]bool{}
	for _, profile := range b.Profiles {
		companies[profile.ID.Hex()] = profile.Type == domain.ProfileTypeCompany
	}
	for i := range b.Invoices {
		inv := &b.Invoices[i]
		docs[key{inv.ProfileID, "sale", inv.ID.Hex()}] = func() accounting.Source { return saleSource(*inv) }
	}
	for name, kind := range map[string]string{"expenses": "expense", "bank_movements": "bank"} {
		for _, row := range groups[name] {
			r := row.(FinanceRecord)
			docs[key{r.ProfileID, kind, r.ID}] = func() accounting.Source { return financeSource(r, kind) }
		}
	}
	for _, event := range b.AccountingEvents {
		var e struct {
			Company bool               `json:"company"`
			Source  *accounting.Source `json:"source"`
		}
		if err := json.Unmarshal(event.Payload, &e); err != nil || e.Company != companies[event.ProfileID] {
			return errors.New("el tipo del perfil no coincide con su historial contable")
		}
		src := e.Source
		if src == nil {
			continue
		}
		find := docs[key{event.ProfileID, src.Kind, src.ID}]
		if find == nil {
			return errors.New("falta un documento o movimiento vinculado a la contabilidad del perfil")
		}
		// Collection status and the current client directory can change after posting.
		current := find()
		if current.Issue != "" || current.Date != src.Date || current.Number != src.Number ||
			current.Currency != src.Currency || current.TaxID != src.TaxID || current.Party != src.Party ||
			current.Total != src.Total || !slices.Equal(current.Taxes, src.Taxes) {
			return errors.New("un documento o movimiento no coincide con su registro contable")
		}
	}
	return nil
}

func readBackupHistory(ctx context.Context, db *mongo.Database, b *domain.BackupData) ([]accounting.EventRecord, error) {
	order := bson.D{{Key: "profileId", Value: 1}, {Key: "sequence", Value: 1}}
	cur, err := db.Collection(accountingCollection).Find(ctx, backupFilter(b, accountingCollection), options.Find().SetSort(order))
	if err != nil {
		return nil, err
	}
	events := []accounting.EventRecord{}
	if err := cur.All(ctx, &events); err != nil {
		return nil, err
	}
	return events, nil
}

// ValidateHistory checks the internal ordering and invariants. Also require an
// exact copy of every existing event, even when the file is a legacy full backup.
func preservesHistory(current, incoming []accounting.EventRecord) error {
	byID := make(map[string]accounting.EventRecord, len(incoming))
	for _, event := range incoming {
		byID[event.ID] = event
	}
	for _, old := range current {
		next, ok := byID[old.ID]
		if !ok || old.ProfileID != next.ProfileID || old.Sequence != next.Sequence || !bytes.Equal(old.Payload, next.Payload) {
			return errors.New("la copia eliminaría o cambiaría hechos contables ya registrados. Selecciona una copia más reciente del mismo historial")
		}
	}
	return nil
}

// ReserveSequence recognises both typed series and the printed suffix on legacy
// invoices. Check the same two sources so restoring an older file cannot make
// the next allocation reuse a number, including when a counter was absent.
type invoiceHighs map[string]int64

func (high invoiceHighs) include(inv *domain.Invoice) {
	key := func(series string) string { return "invoices:" + inv.ProfileID + ":" + series }
	if inv.Series != "" && inv.Sequence > 0 {
		id := key(inv.Series)
		high[id] = max(high[id], inv.Sequence)
	}
	if split := strings.LastIndexByte(inv.Number, '-'); split > 0 {
		suffix := inv.Number[split+1:]
		if n, err := strconv.ParseInt(suffix, 10, 64); err == nil && n > 0 && suffix[0] != '+' {
			id := key(inv.Number[:split])
			high[id] = max(high[id], n)
		}
	}
}

func checkBackupContinuity(ctx context.Context, db *mongo.Database, b *domain.BackupData) error {
	current, err := readBackupHistory(ctx, db, b)
	if err != nil {
		return err
	}
	if err := preservesHistory(current, b.AccountingEvents); err != nil {
		return err
	}
	incoming := invoiceHighs{}
	for _, c := range b.Counters {
		incoming[c.ID] = c.Value
	}
	for i := range b.Invoices {
		incoming.include(&b.Invoices[i])
	}

	old := invoiceHighs{}
	counters, err := db.Collection("counters").Find(ctx, backupFilter(b, "counters"))
	if err != nil {
		return err
	}
	defer counters.Close(ctx)
	for counters.Next(ctx) {
		var c domain.Counter
		if err := counters.Decode(&c); err != nil {
			return err
		}
		if strings.HasPrefix(c.ID, "invoices:") {
			old[c.ID] = c.Value
		}
	}
	if err := counters.Err(); err != nil {
		return err
	}

	fields := bson.M{"profileId": 1, "number": 1, "series": 1, "sequence": 1, "_id": 0}
	invoices, err := db.Collection("invoices").Find(ctx, backupFilter(b, "invoices"), options.Find().SetProjection(fields))
	if err != nil {
		return err
	}
	defer invoices.Close(ctx)
	for invoices.Next(ctx) {
		var inv domain.Invoice
		if err := invoices.Decode(&inv); err != nil {
			return err
		}
		old.include(&inv)
	}
	if err := invoices.Err(); err != nil {
		return err
	}
	for id, n := range old {
		if incoming[id] < n {
			return errors.New("la copia retrocede la numeración de facturas. Selecciona una copia más reciente")
		}
	}
	return nil
}
