package handlers

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type zipProfiles struct {
	domain.ProfileRepository
	profile domain.Profile
}

func (r zipProfiles) GetByID(_ context.Context, id string) (*domain.Profile, error) {
	if id != r.profile.ID.Hex() {
		return nil, errors.New("profile not found")
	}
	return &r.profile, nil
}

type zipInvoices struct {
	domain.InvoiceRepository
	rows map[string]*domain.Invoice
}

func (r zipInvoices) GetByID(_ context.Context, profileID, id string) (*domain.Invoice, error) {
	invoice := r.rows[id]
	if invoice == nil || invoice.ProfileID != profileID {
		return nil, errors.New("invoice not found")
	}
	return invoice, nil
}

func (r zipInvoices) Update(_ context.Context, id string, invoice *domain.Invoice) error {
	r.rows[id] = invoice
	return nil
}

func TestDownloadInvoiceZIP(t *testing.T) {
	profiles := zipProfiles{profile: domain.Profile{ID: primitive.NewObjectID(), Name: "Emisor", DefaultCurrency: "EUR"}}
	profileID := profiles.profile.ID.Hex()
	invoices := zipInvoices{rows: map[string]*domain.Invoice{}}
	add := func(number, customer, taxID string) string {
		id := primitive.NewObjectID()
		invoices.rows[id.Hex()] = &domain.Invoice{
			ID: id, ProfileID: profileID, Number: number, Currency: "EUR",
			Client:      domain.ClientData{Name: customer, TaxID: taxID},
			OriginalPDF: &domain.BackupAsset{Data: []byte("%PDF-1.6\n" + number)},
		}
		return id.Hex()
	}

	const customer = "Taller / Álvarez"
	first := add("2026/01", customer, "b-12.345")
	second := add("2026-01", customer, "B 12345")
	generated := add("2026-02", customer, "B12345")
	invoices.rows[generated].OriginalPDF = nil
	another := add("2026-03", customer, "B99999")
	noTax := add("2026-04", "ACME  estudio", "")
	noTaxOther := add("2026-05", "Otra empresa", "")
	known := add("2026-08", "Acme estudio", "")
	renamed := add("2026-09", "Acme", "")
	homonym := add("2026-10", "Acme estudio", "")
	invoices.rows[known].Client.ID = "client-1"
	invoices.rows[renamed].Client.ID = "client-1"
	invoices.rows[homonym].Client.ID = "client-2"
	corrupt := add("2026-06", customer, "B12345")
	invoices.rows[corrupt].OriginalPDF.Data = nil
	otherProfile := add("2026-07", customer, "B12345")
	invoices.rows[otherProfile].ProfileID = primitive.NewObjectID().Hex()

	svc := services.NewInvoiceService(invoices, profiles, services.NewProfileService(profiles), services.NewPDFService(t.TempDir(), t.TempDir()))
	router := gin.New()
	const path = "/api/invoices/download-zip"
	router.POST(path, NewInvoiceHandler(svc, nil).DownloadInvoiceZIP)
	download := func(profile, client, taxID string, ids ...string) *httptest.ResponseRecorder {
		payload, err := json.Marshal(gin.H{"ids": ids, "clientName": client, "taxId": taxID})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(payload))
		req.Header.Set(profileHeader, profile)
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}

	t.Run("original and generated files, safe unique names", func(t *testing.T) {
		w := download(profileID, customer, "B12345", first, second, generated)
		if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "application/zip" {
			t.Fatalf("unexpected response %d: %s", w.Code, w.Body.String())
		}
		_, params, err := mime.ParseMediaType(w.Header().Get("Content-Disposition"))
		if err != nil || params["filename"] != "Taller - Álvarez.zip" || w.Header().Get("X-Archive-Name") != url.PathEscape(params["filename"]) {
			t.Fatalf("invalid filename headers %v", w.Header())
		}
		z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
		if err != nil {
			t.Fatal(err)
		}
		want := []string{"2026-01.pdf", "2026-01 (2).pdf", "2026-02.pdf"}
		if len(z.File) != len(want) {
			t.Fatalf("got %d entries", len(z.File))
		}
		for i, file := range z.File {
			if file.Name != want[i] {
				t.Fatalf("entry %q, want %q", file.Name, want[i])
			}
			r, err := file.Open()
			if err != nil {
				t.Fatal(err)
			}
			b, err := io.ReadAll(r)
			r.Close()
			if err != nil || !bytes.HasPrefix(b, []byte("%PDF-")) {
				t.Fatalf("invalid PDF %q: %v", file.Name, err)
			}
			if i == 0 && !bytes.Equal(b, invoices.rows[first].OriginalPDF.Data) {
				t.Fatal("original PDF changed")
			}
		}
	})

	t.Run("name fallback for legacy snapshots", func(t *testing.T) {
		if w := download(profileID, "Acme estudio", "", noTax); w.Code != http.StatusOK {
			t.Fatal(w.Body.String())
		}
	})
	t.Run("renamed client with matching ID", func(t *testing.T) {
		if w := download(profileID, "Acme estudio", "", renamed, known); w.Code != http.StatusOK {
			t.Fatal(w.Body.String())
		}
	})
	for name, w := range map[string]*httptest.ResponseRecorder{
		"same name different IDs":        download(profileID, "Acme estudio", "", known, homonym),
		"missing profile":                download("", customer, "B12345", first),
		"wrong profile":                  download(profileID, customer, "B12345", first, otherProfile),
		"same name different tax ID":     download(profileID, customer, "B12345", first, another),
		"missing invoice":                download(profileID, customer, "B12345", first, primitive.NewObjectID().Hex()),
		"different names without tax ID": download(profileID, "Acme estudio", "", noTax, noTaxOther),
		"duplicate ID":                   download(profileID, customer, "B12345", first, strings.ToUpper(first)),
		"empty selection":                download(profileID, customer, "B12345"),
		"corrupt PDF":                    download(profileID, customer, "B12345", first, corrupt),
	} {
		t.Run(name, func(t *testing.T) {
			want := http.StatusBadRequest
			if name == "corrupt PDF" {
				want = http.StatusInternalServerError
			}
			if w.Code != want || !json.Valid(w.Body.Bytes()) || w.Header().Get("Content-Disposition") != "" {
				t.Errorf("expected JSON error without partial ZIP, got status %d and headers %v", w.Code, w.Header())
			}
		})
	}
}
