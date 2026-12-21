package services

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"path/filepath"
	"strings"
	"unicode"

	"facturamas-api/internal/domain"
)

const maxReceiptBytes = 6 << 20

// Content determines the stored name and download type. Never use a client
// path to open a file, or decode an unbounded image into a pixel buffer.
func expenseSuffix(data []byte) (string, error) {
	if bytes.HasPrefix(data, []byte("%PDF-")) {
		return ".pdf", nil
	}
	_, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "png" && format != "jpeg") {
		return "", errors.New("elige un justificante PDF, PNG o JPEG válido")
	}
	if format == "jpeg" {
		return ".jpg", nil
	}
	return ".png", nil
}

func NewExpenseAsset(id string, input json.RawMessage) (*domain.BackupAsset, error) {
	var file struct{ Filename, Data string }
	if err := json.Unmarshal(input, &file); err != nil || file.Data == "" {
		return nil, errors.New("el justificante no contiene datos válidos")
	}
	if len(file.Data) > base64.StdEncoding.EncodedLen(maxReceiptBytes) {
		return nil, errors.New("el justificante supera los 6 MiB")
	}
	data, err := base64.StdEncoding.Strict().DecodeString(file.Data)
	if err != nil || len(data) == 0 || len(data) > maxReceiptBytes {
		return nil, errors.New("los datos del justificante no son válidos")
	}
	suffix, err := expenseSuffix(data)
	if err != nil {
		return nil, err
	}
	name := strings.TrimSpace(file.Filename)
	base := strings.TrimSpace(strings.TrimSuffix(name, filepath.Ext(name)))
	if base == "" || base == "." || base == ".." || strings.ContainsAny(name, "/\\:") ||
		strings.IndexFunc(file.Filename, unicode.IsControl) >= 0 || len(base+suffix) > 255 {
		return nil, errors.New("nombre del justificante no válido")
	}
	return &domain.BackupAsset{
		Kind: "expense", Reference: id, Filename: base + suffix, Data: data,
		SHA256: fmt.Sprintf("%x", sha256.Sum256(data)),
	}, nil
}

// The list query excludes asset.data. Persist only the derived type alongside
// the record so it can label images without loading every receipt into memory.
func (r *FinanceRecord) SetReceipt(asset *domain.BackupAsset, pending bool) {
	r.Asset = asset
	r.AssetType = http.DetectContentType(asset.Data)
	r.CopyPending = pending
}

func (r FinanceRecord) ReceiptType() string {
	switch r.AssetType {
	case "image/png", "image/jpeg":
		return r.AssetType
	default:
		// Pre-existing assets were exclusively PDFs, regardless of filename.
		return "application/pdf"
	}
}
