package services

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"unicode"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

var ErrInvoiceSelection = errors.New("selección de facturas no válida")

func normalizedTaxID(value string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '.' || r == '-' {
			return -1
		}
		return unicode.ToUpper(r)
	}, value)
}

// Use one flat, portable filename component per entry. Keep room for suffixes
// and the extension even on filesystems with a 255-byte component limit.
func archiveComponent(value, fallback string) string {
	value = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '-'
		}
		return r
	}, value)
	for i := range value {
		if i >= 200 {
			value = value[:i]
			break
		}
	}
	value = strings.Trim(value, " .")
	if value == "" {
		return fallback
	}
	return value
}

// WriteInvoiceZIP consumes only the requested IDs, in display order. Keep a
// single PDF in memory at a time and validate its snapshot before rendering.
func (s *InvoiceService) WriteInvoiceZIP(ctx context.Context, w io.Writer, profileID, clientName, taxID string, ids []string) (string, error) {
	clientName = strings.Join(strings.Fields(clientName), " ")
	taxID = normalizedTaxID(taxID)
	id, err := primitive.ObjectIDFromHex(profileID)
	if err != nil || id.IsZero() || len(ids) == 0 || clientName == "" {
		return "", ErrInvoiceSelection
	}
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil || profile == nil || profile.ID != id {
		return "", ErrInvoiceSelection
	}

	archive := zip.NewWriter(w)
	seen := make(map[primitive.ObjectID]bool, len(ids))
	names := make(map[string]bool, len(ids))
	var clientID string
	matchedName := false
	for index, rawID := range ids {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		invoiceID, err := primitive.ObjectIDFromHex(rawID)
		if err != nil || invoiceID.IsZero() || seen[invoiceID] {
			return "", ErrInvoiceSelection
		}
		seen[invoiceID] = true
		data, number, err := func() ([]byte, string, error) {
			defer s.lockDocument(rawID)()
			invoice, err := s.invoiceRepo.GetByID(ctx, profile.ID.Hex(), rawID)
			if err != nil || invoice == nil || invoice.ID != invoiceID || invoice.ProfileID != profile.ID.Hex() {
				return nil, "", ErrInvoiceSelection
			}
			// Mirror the list's grouping: tax ID, then client ID, then the
			// name for legacy snapshots. Names may change for the same ID.
			client := invoice.Client
			if index == 0 {
				clientID = client.ID
			}
			sameName := strings.EqualFold(strings.Join(strings.Fields(client.Name), " "), clientName)
			matchedName = matchedName || sameName
			if normalizedTaxID(client.TaxID) != taxID {
				return nil, "", ErrInvoiceSelection
			}
			if taxID == "" && (clientID != client.ID || (clientID == "" && !sameName)) {
				return nil, "", ErrInvoiceSelection
			}
			data, _, err := s.invoicePDF(ctx, invoice)
			return data, invoice.Number, err
		}()
		if err != nil {
			return "", err
		}
		if !bytes.HasPrefix(data, []byte("%PDF-")) {
			return "", errors.New("PDF no válido")
		}
		base := archiveComponent(number, "Factura-"+invoiceID.Hex())
		name := base + ".pdf"
		for n := 2; names[strings.ToLower(name)]; n++ {
			name = fmt.Sprintf("%s (%d).pdf", base, n)
		}
		names[strings.ToLower(name)] = true

		entry, err := archive.Create(name)
		if err != nil {
			return "", err
		}
		if _, err := entry.Write(data); err != nil {
			return "", err
		}
	}
	if !matchedName {
		return "", ErrInvoiceSelection
	}
	if err := archive.Close(); err != nil {
		return "", err
	}
	return archiveComponent(clientName, "Facturas") + ".zip", nil
}
