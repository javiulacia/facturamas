package services

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"reflect"
	"testing"
	"time"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/repositories"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// FACTURAMAS_TEST_MONGOD points to a mongod executable, never an existing DB.
func isolatedMongo(t *testing.T) (context.Context, *mongo.Database) {
	t.Helper()
	binary := os.Getenv("FACTURAMAS_TEST_MONGOD")
	if binary == "" {
		t.Skip("set FACTURAMAS_TEST_MONGOD to run against an isolated temporary database")
	}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	t.Cleanup(cancel)
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	check(err)
	port := fmt.Sprint(listener.Addr().(*net.TCPAddr).Port)
	check(listener.Close())
	cmd := exec.CommandContext(ctx, binary, "--dbpath", t.TempDir(), "--port", port, "--bind_ip", "127.0.0.1", "--nounixsocket")
	check(cmd.Start())
	t.Cleanup(func() { _ = cmd.Process.Signal(os.Interrupt); _ = cmd.Wait() })

	client, err := mongo.Connect(ctx, options.Client().ApplyURI("mongodb://127.0.0.1:"+port))
	check(err)
	t.Cleanup(func() { _ = client.Disconnect(context.Background()) })
	db := client.Database("test_" + primitive.NewObjectID().Hex())
	return ctx, db
}

func TestProfileBackupMongo(t *testing.T) {
	ctx, db := isolatedMongo(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	profiles := repositories.NewMongoProfileRepository(db)
	service := NewSettingsService(NewProfileService(profiles), profiles,
		repositories.NewMongoInvoiceRepository(db), repositories.NewMongoBudgetRepository(db),
		repositories.NewMongoClientRepository(db), repositories.NewMongoContactRepository(db),
		nil, db, t.TempDir())

	a, b := testProfileBackup(), testProfileBackup()
	// Restoring a secondary profile into an empty installation makes it the default.
	check(service.ImportBackup(ctx, a))
	check(service.ImportBackup(ctx, b))
	export := func(id string) *domain.BackupData {
		t.Helper()
		data, err := service.ExportProfileBackup(ctx, id)
		check(err)
		if data.Version != 5 || data.AccountingEvents == nil || data.Scope != "profile" || data.ProfileID != id || len(data.Profiles) != 1 || data.Settings.ID.Hex() != id {
			t.Fatal("wrong profile in export")
		}
		groups, err := prepareBackup(data)
		check(err)
		for name, docs := range groups {
			if name == accountingCollection && len(docs) == 0 {
				continue
			}
			if len(docs) != 1 {
				t.Fatalf("expected exactly one %s row, got %d", name, len(docs))
			}
		}
		if len(data.Assets) != 2 {
			t.Fatalf("expected two assets, got %d", len(data.Assets))
		}
		data.ExportedAt = time.Time{}
		return data
	}
	before := export(a.ProfileID)
	restored := export(b.ProfileID)
	if !before.Settings.IsDefault || restored.Settings.IsDefault || restored.Settings.Key == before.Settings.Key {
		t.Fatal("restoring a missing profile changed the default or reused its key")
	}
	restored.Contacts[0].Name = "Modificado"
	check(service.ImportBackup(ctx, restored))
	if !reflect.DeepEqual(before, export(a.ProfileID)) || !reflect.DeepEqual(restored, export(b.ProfileID)) {
		t.Fatal("a profile changed unexpectedly after restore")
	}

	// Concurrent profile keys and IDs cannot steal documents from another profile.
	restored.Contacts[0].ID = before.Contacts[0].ID
	if err := service.ImportBackup(ctx, restored); err == nil {
		t.Fatal("accepted a conflicting document ID")
	}
	if !reflect.DeepEqual(before, export(a.ProfileID)) || export(b.ProfileID).Contacts[0].ID != b.Contacts[0].ID {
		t.Fatal("rollback lost or changed data")
	}
	all, err := service.ExportBackup(ctx)
	check(err)
	if all.Scope != "" || len(all.Profiles) != 2 || len(all.Invoices) != 2 || len(all.Assets) != 4 {
		t.Fatal("legacy global backup incomplete")
	}
}
