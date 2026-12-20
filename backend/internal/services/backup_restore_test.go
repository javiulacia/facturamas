package services

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"facturamas-api/internal/accounting"
	"facturamas-api/internal/domain"
	"facturamas-api/internal/repositories"
	"go.mongodb.org/mongo-driver/bson"
)

func TestBackupVersionsAndEventScope(t *testing.T) {
	for version := 1; version <= 4; version++ {
		b := testProfileBackup()
		b.Version = version
		b.Scope, b.ProfileID = "", ""
		if _, err := prepareBackup(b); err != nil {
			t.Fatalf("v%d: %v", version, err)
		}
	}
	b := testProfileBackup()
	b.Version = 5
	if _, err := prepareBackup(b); err == nil {
		t.Fatal("accepted v5 without an explicit history")
	}
	b.AccountingEvents = []accounting.EventRecord{}
	if _, err := prepareBackup(b); err != nil {
		t.Fatal(err)
	}
	b.AccountingEvents = append(b.AccountingEvents, accounting.EventRecord{ProfileID: testProfileBackup().ProfileID})
	if _, err := prepareBackup(b); err == nil || !strings.Contains(err.Error(), "otro perfil") {
		t.Fatal("accepted cross-profile event")
	}
	b.AccountingEvents[0].ProfileID = b.ProfileID
	if _, err := prepareBackup(b); err == nil {
		t.Fatal("accepted malformed event")
	}
	b.Version = 4
	if _, err := prepareBackup(b); err == nil {
		t.Fatal("accepted events in legacy format")
	}
}

func TestBackupHistoryMustPreserveExactEvents(t *testing.T) {
	b := testProfileBackup()
	b.Version = 5
	b.AccountingEvents = []accounting.EventRecord{{ID: "one", ProfileID: b.ProfileID, Sequence: 1, Payload: []byte(`{"amount":123}`)}}
	raw, err := json.Marshal(b)
	if err != nil {
		t.Fatal(err)
	}
	var copy domain.BackupData
	if err := json.Unmarshal(raw, &copy); err != nil {
		t.Fatal(err)
	}
	before := b.AccountingEvents
	if !bytes.Equal(copy.AccountingEvents[0].Payload, before[0].Payload) {
		t.Fatal("event payload changed")
	}
	after := append(copy.AccountingEvents, accounting.EventRecord{ID: "two", ProfileID: b.ProfileID, Sequence: 2})
	if err := preservesHistory(before, after); err != nil {
		t.Fatal(err)
	}
	if err := preservesHistory(after, before); err == nil {
		t.Fatal("accepted rollback")
	}
	for _, change := range []func(*accounting.EventRecord){
		func(e *accounting.EventRecord) { e.ProfileID = "other" },
		func(e *accounting.EventRecord) { e.Sequence++ },
		func(e *accounting.EventRecord) { e.ID = "three" },
		func(e *accounting.EventRecord) { e.Payload = []byte(`{"amount":124}`) },
	} {
		replacement := after[0]
		change(&replacement)
		if err := preservesHistory(before, []accounting.EventRecord{replacement}); err == nil {
			t.Fatal("accepted replacement")
		}
	}
}

func TestBackupValidatesPostedSources(t *testing.T) {
	b := testProfileBackup()
	b.Version = 5
	setup, err := accounting.NewRecord(b.ProfileID, accounting.Command{RequestID: "start", Kind: "setup",
		Config: &accounting.Config{Start: "2026-01-01", Activity: "Venta", Regime: "company", Plan: "pymes", YearStart: 1, Bank: "572"}}, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	row, err := ParseRecord(b.BankMovements[0], "bank_movements")
	if err != nil {
		t.Fatal(err)
	}
	src := financeSource(row, "bank")
	posted, err := accounting.NewRecord(b.ProfileID, accounting.Command{RequestID: "post", Kind: "bank", Revision: 1, BankID: src.ID, Account: "570"}, &src, true)
	if err != nil {
		t.Fatal(err)
	}
	b.AccountingEvents = []accounting.EventRecord{posted, setup}
	if _, err := prepareBackup(b); err != nil {
		t.Fatal(err)
	}
	b.BankMovements[0] = bytes.Replace(b.BankMovements[0], []byte(`"totalCents":2`), []byte(`"totalCents":3`), 1)
	if _, err := prepareBackup(b); err == nil {
		t.Fatal("accepted different bank amount")
	}
	b.BankMovements = nil
	if _, err := prepareBackup(b); err == nil {
		t.Fatal("accepted missing posted document")
	}
}

// Materialise the exact on-disk states after each possible interruption in
// the rename sequence. Recover only through the public startup function.
func TestRecoverRestoreAtEveryRenameMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	insert := func(t *testing.T, name, value string) {
		t.Helper()
		_, err := db.Collection(name).InsertOne(ctx, bson.M{"_id": value})
		if err != nil {
			t.Fatal(err)
		}
	}
	// Simulate upgrading an installation where one collection did not exist.
	for _, name := range backupCollections {
		if name != accountingCollection {
			insert(t, name, "old")
		}
	}
	steps := 2*len(backupCollections) - 1
	for stop := -1; stop <= steps+1; stop++ {
		t.Run(fmt.Sprintf("after_%d", stop), func(t *testing.T) {
			check := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			j, err := beginRestore(ctx, db)
			check(err)
			if _, err := beginRestore(ctx, db); err == nil {
				t.Fatal("two simultaneous restores")
			}
			for _, name := range backupCollections {
				insert(t, j.staged(name), "new")
			}
			if stop >= 0 {
				check(j.advance(ctx, db, restoreInstalling))
				count := 0
				for _, name := range backupCollections {
					if count == stop {
						break
					}
					if j.Original[name] {
						check(renameBackupCollection(ctx, db, name, j.old(name), false))
						count++
						if count == stop {
							break
						}
					}
					check(renameBackupCollection(ctx, db, j.staged(name), name, false))
					count++
				}
			}
			committed := stop > steps
			if committed {
				check(j.advance(ctx, db, restoreCommitted))
				check(db.Collection(j.old("profiles")).Drop(ctx))
			} else if stop == steps {
				// Another interruption while rolling back after the last rename.
				check(renameBackupCollection(ctx, db, j.old("profiles"), "profiles", true))
			}
			check(RecoverRestore(ctx, db))
			check(RecoverRestore(ctx, db))
			exists, err := collectionSet(ctx, db)
			check(err)
			for _, name := range backupCollections {
				if exists[j.staged(name)] || exists[j.old(name)] {
					t.Fatal("temporary collection left behind")
				}
				if !committed && !j.Original[name] {
					if exists[name] {
						t.Fatal("installed a previously missing collection")
					}
					continue
				}
				value := "old"
				if committed {
					value = "new"
				}
				check(db.Collection(name).FindOne(ctx, bson.M{"_id": value}).Err())
			}
			n, err := journalCollection(db).CountDocuments(ctx, bson.M{})
			check(err)
			if n != 0 {
				t.Fatal("journal not cleared")
			}
		})
	}
}

func TestRecoverRestoreInvalidJournalMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	if _, err := db.Collection("profiles").InsertOne(ctx, bson.M{"_id": "keep"}); err != nil {
		t.Fatal(err)
	}
	if _, err := journalCollection(db).InsertOne(ctx, bson.M{"_id": "active", "state": "installing"}); err != nil {
		t.Fatal(err)
	}
	if err := RecoverRestore(ctx, db); err == nil {
		t.Fatal("incomplete journal accepted")
	}
	if err := db.Collection("profiles").FindOne(ctx, bson.M{"_id": "keep"}).Err(); err != nil {
		t.Fatal(err)
	}
}

func TestAccountingBackupMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	profiles := repositories.NewMongoProfileRepository(db)
	svc := NewSettingsService(NewProfileService(profiles), profiles, repositories.NewMongoInvoiceRepository(db), repositories.NewMongoBudgetRepository(db), repositories.NewMongoClientRepository(db), repositories.NewMongoContactRepository(db), nil, db, t.TempDir())
	setup := func(id, activity string) accounting.EventRecord {
		t.Helper()
		cmd := accounting.Command{RequestID: "test-setup", Kind: "setup", Config: &accounting.Config{
			Start: "2026-01-01", Activity: activity, Regime: "company", Plan: "pymes", YearStart: 1, Bank: "572",
		}}
		event, err := accounting.NewRecord(id, cmd, nil, true)
		check(err)
		return event
	}
	a, b := testProfileBackup(), testProfileBackup()
	for _, data := range []*domain.BackupData{a, b} {
		data.Version = 5
		data.AccountingEvents = []accounting.EventRecord{setup(data.ProfileID, "Venta")}
		check(svc.ImportBackup(ctx, data))
	}
	export := func(data *domain.BackupData) *domain.BackupData {
		t.Helper()
		out, err := svc.ExportProfileBackup(ctx, data.ProfileID)
		check(err)
		if out.Version != 5 || len(out.AccountingEvents) != 1 || preservesHistory(data.AccountingEvents, out.AccountingEvents) != nil {
			t.Fatal("history changed or mixed up between profiles")
		}
		return out
	}
	copy := export(a)
	check(svc.ImportBackup(ctx, copy))
	copy.AccountingEvents = nil
	copy.Version = 4
	if err := svc.ImportBackup(ctx, copy); err == nil {
		t.Fatal("legacy backup erased accounting")
	}
	copy.Version = 5
	copy.AccountingEvents = []accounting.EventRecord{setup(a.ProfileID, "Otro")}
	if err := svc.ImportBackup(ctx, copy); err == nil {
		t.Fatal("accepted a different history")
	}
	copy = export(a)
	copy.Counters[0].Value--
	if err := svc.ImportBackup(ctx, copy); err == nil {
		t.Fatal("accepted older counters")
	}
	copy = export(a)
	copy.Invoices[0].Number = "LEGACY-00123"
	check(svc.ImportBackup(ctx, copy))
	if err := svc.ImportBackup(ctx, a); err == nil {
		t.Fatal("accepted rollback of printed invoice number")
	}
	export(a)
	export(b)
	all, err := svc.ExportBackup(ctx)
	check(err)
	if len(all.AccountingEvents) != 2 {
		t.Fatal("missing history in global export")
	}
	all.AccountingEvents = all.AccountingEvents[:1]
	if err := svc.ImportBackup(ctx, all); err == nil {
		t.Fatal("accepted incomplete global history")
	}
	dup := a.AccountingEvents[0]
	dup.ID = "another-id"
	if _, err := db.Collection(accountingCollection).InsertOne(ctx, dup); err == nil {
		t.Fatal("missing unique sequence index after restore")
	}
}
