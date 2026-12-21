// Package testmongo starts an isolated temporary database for integration tests.
package testmongo

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"testing"
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

// FACTURAMAS_TEST_MONGOD points to a mongod executable, never an existing DB.
func Start(t *testing.T) (context.Context, *mongo.Database) {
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
