package handlers

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"net/http/httptest"
	"strings"
	"testing"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/middleware"
	"facturamas-api/internal/repositories"
	"facturamas-api/internal/services"
	"facturamas-api/internal/testmongo"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

func TestExpenseReceiptMongo(t *testing.T) {
	ctx, db := testmongo.Start(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	p := domain.Profile{
		ID: primitive.NewObjectID(), Name: "Empresa de prueba", Key: "prueba", Type: domain.ProfileTypeCompany,
		TaxID: "B123", Address: "Calle 1", PostalCode: "12345", City: "Madrid", Country: "ES",
		Email: "test@example.com", DefaultSeries: "TEST", DefaultCurrency: "EUR", IsDefault: true,
	}
	other := p
	other.ID, other.Key, other.IsDefault = primitive.NewObjectID(), "otro", false
	_, err := db.Collection("profiles").InsertMany(ctx, []any{p, other})
	check(err)
	router := gin.New()
	router.Use(middleware.RequestLimits())
	RegisterFinance(router.Group("/api"), db)
	request := func(method, path, pid string, body any, status int) *httptest.ResponseRecorder {
		t.Helper()
		raw, err := json.Marshal(body)
		check(err)
		req := httptest.NewRequest(method, "/api/expenses"+path, bytes.NewReader(raw))
		req.Header.Set("X-Profile-Id", pid)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		if response.Code != status {
			t.Fatalf("%s %s got %d instead of %d", method, path, response.Code, status)
		}
		return response
	}
	pid := p.ID.Hex()
	row := gin.H{"amount": 10, "currency": "EUR", "expenseDate": "2026-03-01", "vendor": "Taller"}
	row["attachment"] = gin.H{"filename": "../path.pdf", "data": []byte("%PDF-1.7")}
	request("POST", "", pid, row, 400)
	pdf := []byte("%PDF-1.7 example")
	row["attachment"] = gin.H{"filename": "recibo.jpg", "data": pdf}
	response := request("POST", "", pid, row, 200)
	var saved struct{ ID string }
	check(json.Unmarshal(response.Body.Bytes(), &saved))
	id := saved.ID
	if _, err := primitive.ObjectIDFromHex(id); err != nil {
		t.Fatal(err)
	}
	download := "/" + id + "/pdf"
	confirm := "/" + id + "/copied"
	verify := func(data []byte, name, mime string, pending bool) string {
		t.Helper()
		res := request("GET", "", pid, nil, 200)
		var list struct {
			Rows            []map[string]any
			Attached        []string
			PendingCopies   []string
			AttachmentTypes map[string]string
		}
		check(json.Unmarshal(res.Body.Bytes(), &list))
		if len(list.Rows) != 1 || list.Rows[0]["attachment"] != nil || list.Rows[0]["sourceFilename"] != name ||
			len(list.Attached) != 1 || list.Attached[0] != id || list.AttachmentTypes[id] != mime {
			t.Fatal("wrong receipt metadata or bytes leaked to list")
		}
		if (len(list.PendingCopies) != 0) != pending || pending && list.PendingCopies[0] != id {
			t.Fatal("incorrect pending copy status")
		}
		res = request("GET", download, pid, nil, 200)
		hash := fmt.Sprintf("%x", sha256.Sum256(data))
		if !bytes.Equal(res.Body.Bytes(), data) || res.Header().Get("Content-Type") != mime ||
			res.Header().Get("X-Facturamas-Profile-Id") != pid || res.Header().Get("X-Facturamas-SHA256") != hash ||
			!strings.Contains(res.Header().Get("Content-Disposition"), name) {
			t.Fatal("wrong receipt download")
		}
		return hash
	}
	oldHash := verify(pdf, "recibo.pdf", "application/pdf", true)
	request("GET", download, other.ID.Hex(), nil, 404)
	request("PUT", "/"+id, other.ID.Hex(), row, 404)
	request("POST", confirm, other.ID.Hex(), gin.H{"sha256": oldHash}, 409)
	delete(row, "attachment")
	row["amount"] = 20
	request("PUT", "/"+id, pid, row, 200)
	verify(pdf, "recibo.pdf", "application/pdf", true)

	var imageData bytes.Buffer
	check(png.Encode(&imageData, image.NewRGBA(image.Rect(0, 0, 2, 1))))
	row["attachment"] = gin.H{"filename": "gasto.png", "data": imageData.Bytes()}
	request("PUT", "/"+id, pid, row, 200)
	request("POST", confirm, pid, gin.H{"sha256": oldHash}, 409)
	hash := verify(imageData.Bytes(), "gasto.png", "image/png", true)
	profiles := repositories.NewMongoProfileRepository(db)
	settings := services.NewSettingsService(services.NewProfileService(profiles), profiles,
		repositories.NewMongoInvoiceRepository(db), repositories.NewMongoBudgetRepository(db),
		repositories.NewMongoClientRepository(db), repositories.NewMongoContactRepository(db),
		nil, db, t.TempDir())
	backup, err := settings.ExportProfileBackup(ctx, pid)
	check(err)
	if backup.Version != 5 || len(backup.Assets) != 1 || !bytes.Equal(backup.Assets[0].Data, imageData.Bytes()) ||
		len(backup.Expenses) != 1 || bytes.Contains(backup.Expenses[0], []byte("copyPending")) {
		t.Fatal("attachment was omitted from export or state leaked to backup")
	}
	request("POST", confirm, pid, gin.H{"sha256": "bad"}, 400)
	request("POST", confirm, pid, gin.H{"sha256": hash}, 204)
	request("POST", confirm, pid, gin.H{"sha256": hash}, 204)
	verify(imageData.Bytes(), "gasto.png", "image/png", false)
	request("DELETE", "/"+id, pid, nil, 204)
	check(settings.ImportBackup(ctx, backup))
	verify(imageData.Bytes(), "gasto.png", "image/png", false)
}
