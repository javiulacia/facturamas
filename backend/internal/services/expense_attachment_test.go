package services

import (
	"bytes"
	"encoding/json"
	"image"
	"image/jpeg"
	"strings"
	"testing"
)

func TestExpenseAttachments(t *testing.T) {
	encode := func(name string, data []byte) json.RawMessage {
		t.Helper()
		raw, err := json.Marshal(map[string]any{"filename": name, "data": data})
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	var picture bytes.Buffer
	if err := jpeg.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 2, 1)), nil); err != nil {
		t.Fatal(err)
	}
	asset, err := NewExpenseAsset("id", encode("  Factura café.JPEG ", picture.Bytes()))
	if err != nil || asset.Filename != "Factura café.jpg" || asset.Kind != "expense" || asset.Reference != "id" {
		t.Fatal("invalid JPEG metadata", err)
	}
	if err := validateAsset(asset); err != nil {
		t.Fatal(err)
	}
	asset.Kind = "pdf"
	if validateAsset(asset) == nil {
		t.Fatal("image accepted as an invoice")
	}
	asset.Kind = "expense"
	asset.Data[0] ^= 1
	if validateAsset(asset) == nil {
		t.Fatal("corrupt image accepted")
	}
	for _, name := range []string{"", ".", "..", ".pdf", "doc\r.pdf", "/tmp/file.png", `x\y.png`, "a:b.png", strings.Repeat("x", 252) + ".pdf"} {
		if _, err := NewExpenseAsset("id", encode(name, []byte("%PDF-1.4"))); err == nil {
			t.Errorf("accepted name %q", name)
		}
	}
	for _, input := range []json.RawMessage{[]byte("null"), []byte(`{"filename":"doc.jpg","data":"*"}`),
		encode("doc.jpg", nil), encode("doc.jpg", []byte("unrecognized")), encode("doc.jpg", []byte{255, 216, 255})} {
		if _, err := NewExpenseAsset("id", input); err == nil {
			t.Fatal("accepted invalid upload")
		}
	}
	pdf := make([]byte, maxReceiptBytes+1)
	copy(pdf, "%PDF-1.4")
	if _, err := NewExpenseAsset("id", encode("doc.pdf", pdf[:maxReceiptBytes])); err != nil {
		t.Fatal(err)
	}
	if _, err := NewExpenseAsset("id", encode("doc.pdf", pdf)); err == nil {
		t.Fatal("oversized attachment")
	}
}
