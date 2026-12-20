package services

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"go.mongodb.org/mongo-driver/mongo/writeconcern"
)

// One immutable list for the backup, staging and recovery. No database or
// collection name is ever taken from an imported file.
var backupCollections = []string{
	"profiles", "invoices", "clients", "contacts", "budgets", "invoice_schedules",
	"expenses", "bank_movements", "counters", accountingCollection,
}

const (
	restoreStaging    = "staging"
	restoreInstalling = "installing"
	restoreCommitted  = "committed"
)

var restoreBlocked atomic.Bool

// RestoreNeedsRecovery prevents serving a partially installed database if the
// connection failed during rollback. The next process must run RecoverRestore.
func RestoreNeedsRecovery() bool { return restoreBlocked.Load() }

// Standalone MongoDB has no multi-collection commit. The journal is durable
// before staging starts and before any live collection is touched. Atomic
// renames themselves record progress, avoiding a gap between a data operation
// and a separate per-collection marker.
type restoreJournal struct {
	Operation primitive.ObjectID `bson:"operation"`
	State     string             `bson:"state"`
	Original  map[string]bool    `bson:"original"`
}

func (j restoreJournal) staged(name string) string {
	return "restore_" + j.Operation.Hex() + "_" + name
}
func (j restoreJournal) old(name string) string { return j.staged("old_" + name) }

func journalCollection(db *mongo.Database) *mongo.Collection {
	return db.Collection("restore_journal", options.Collection().SetWriteConcern(writeconcern.Journaled()))
}

func collectionSet(ctx context.Context, db *mongo.Database) (map[string]bool, error) {
	names, err := db.ListCollectionNames(ctx, bson.M{})
	if err != nil {
		return nil, err
	}
	existing := make(map[string]bool, len(names))
	for _, name := range names {
		existing[name] = true
	}
	return existing, nil
}

func beginRestore(ctx context.Context, db *mongo.Database) (restoreJournal, error) {
	existing, err := collectionSet(ctx, db)
	if err != nil {
		return restoreJournal{}, err
	}
	j := restoreJournal{Operation: primitive.NewObjectID(), State: restoreStaging, Original: map[string]bool{}}
	for _, name := range backupCollections {
		j.Original[name] = existing[name]
	}
	_, err = journalCollection(db).InsertOne(ctx, bson.M{"_id": "active", "operation": j.Operation, "state": j.State, "original": j.Original})
	return j, err
}

func (j restoreJournal) filter() bson.M {
	return bson.M{"_id": "active", "operation": j.Operation, "state": j.State}
}

func (j *restoreJournal) advance(ctx context.Context, db *mongo.Database, next string) error {
	result, err := journalCollection(db).UpdateOne(ctx, j.filter(), bson.M{"$set": bson.M{"state": next}})
	if err != nil {
		return err
	}
	if result.ModifiedCount != 1 {
		return errors.New("la restauración ha cambiado de estado")
	}
	j.State = next
	return nil
}

func renameBackupCollection(ctx context.Context, db *mongo.Database, from, to string, replace bool) error {
	return db.Client().Database("admin").RunCommand(ctx, bson.D{
		{Key: "renameCollection", Value: db.Name() + "." + from},
		{Key: "to", Value: db.Name() + "." + to},
		{Key: "dropTarget", Value: replace},
		{Key: "writeConcern", Value: bson.M{"w": 1, "j": true}},
	}).Err()
}

func (j *restoreJournal) install(ctx context.Context, db *mongo.Database) error {
	if err := j.advance(ctx, db, restoreInstalling); err != nil {
		return err
	}
	for _, name := range backupCollections {
		if j.Original[name] {
			if err := renameBackupCollection(ctx, db, name, j.old(name), false); err != nil {
				return err
			}
		}
		if err := renameBackupCollection(ctx, db, j.staged(name), name, false); err != nil {
			return err
		}
	}
	return j.advance(ctx, db, restoreCommitted)
}

// RecoverRestore runs at startup before opening the API, generating schedules
// or creating indexes. It is safe to interrupt and repeat during recovery.
func RecoverRestore(ctx context.Context, db *mongo.Database) error {
	_, err := finishRestore(ctx, db)
	return err
}

func finishRestore(ctx context.Context, db *mongo.Database) (bool, error) {
	var j restoreJournal
	journal := journalCollection(db)
	err := journal.FindOne(ctx, bson.M{"_id": "active"}).Decode(&j)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	committed := j.State == restoreCommitted
	if j.Operation.IsZero() || len(j.Original) != len(backupCollections) ||
		!committed && j.State != restoreInstalling && j.State != restoreStaging {
		return false, errors.New("registro de restauración no válido")
	}
	exists, err := collectionSet(ctx, db)
	if err != nil {
		return committed, err
	}
	// Validate the entire journal before removing any collection.
	for _, name := range backupCollections {
		had, known := j.Original[name]
		old := exists[j.old(name)]
		if !known || old && !had || committed && !exists[name] ||
			j.State == restoreStaging && (old || exists[name] != had) ||
			j.State == restoreInstalling && had && !old && !exists[name] {
			return committed, fmt.Errorf("estado de restauración incoherente en %s", name)
		}
	}
	for _, name := range backupCollections {
		old, staged := j.old(name), j.staged(name)
		if j.State == restoreInstalling {
			if exists[old] {
				// Replace the new collection atomically. If already rolled back, old
				// no longer exists, so another run leaves the original in place.
				if err := renameBackupCollection(ctx, db, old, name, true); err != nil {
					return false, err
				}
			} else if !j.Original[name] && exists[name] {
				if err := db.Collection(name).Drop(ctx); err != nil {
					return false, err
				}
			}
		}
		if committed && exists[old] {
			if err := db.Collection(old).Drop(ctx); err != nil {
				return true, err
			}
		}
		if exists[staged] {
			if err := db.Collection(staged).Drop(ctx); err != nil {
				return committed, err
			}
		}
	}
	result, err := journal.DeleteOne(ctx, j.filter())
	if err != nil {
		return committed, err
	}
	if result.DeletedCount != 1 {
		return committed, errors.New("no se pudo cerrar el registro de restauración")
	}
	return committed, nil
}
