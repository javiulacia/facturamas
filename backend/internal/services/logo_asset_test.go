package services

import (
	"bytes"
	"context"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"facturamas-api/internal/domain"
)

func TestLogoSources(t *testing.T) {
	for _, address := range []string{"127.0.0.1:80", "[::1]:443", "[::ffff:192.168.1.1]:80", "10.0.0.1:443", "100.64.1.2:443", "169.254.1.1:80", "[fe80::1]:80", "[fc00::1]:443", "localhost:443"} {
		if checkLogoAddress(context.Background(), "tcp", address, nil) == nil {
			t.Errorf("unexpectedly accepted %q", address)
		}
	}
	for _, raw := range []string{"file:///example.png", "data:,image", "http://user:pass@example.org", "http://example.org:8080"} {
		u, err := url.Parse(raw)
		if err == nil && checkLogoURL(u) == nil {
			t.Errorf("unexpectedly accepted %q", raw)
		}
	}
	u, _ := url.Parse("https://example.org/logo")
	if checkLogoURL(u) != nil {
		t.Fatal("valid URL rejected")
	}
	other, _ := url.Parse("http://example.org/logo")
	if logoClient.CheckRedirect(&http.Request{URL: other}, []*http.Request{{URL: u}}) == nil {
		t.Fatal("accepted HTTPS downgrade")
	}
}

type logoResponse []byte

func (body logoResponse) RoundTrip(*http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(body))}, nil
}

func TestLogoURLAndFileShareProfileStorage(t *testing.T) {
	const profile = "0123456789abcdef01234567"
	var imageData bytes.Buffer
	if err := png.Encode(&imageData, image.NewRGBA(image.Rect(0, 0, 64, 32))); err != nil {
		t.Fatal(err)
	}
	previous := logoClient
	t.Cleanup(func() { logoClient = previous })
	logoClient = &http.Client{Transport: logoResponse(imageData.Bytes())}
	assets := NewLogoAssetService(t.TempDir())
	ref, err := assets.NormalizeLogoURL(context.Background(), profile, "https://example.org/logo.png")
	if err != nil || assets.ResolveLocalPath(ref) == "" {
		t.Fatalf("URL did not produce a local copy: %v", err)
	}
	if upload, err := assets.saveUpload(profile, imageData.Bytes()); err != nil || upload != ref {
		t.Fatalf("same image should reuse the downloaded file: %v", err)
	}
}

func TestUploadedLogoInPDF(t *testing.T) {
	const profile = "0123456789abcdef01234567"
	logos := NewLogoAssetService(t.TempDir())
	pdfs := NewPDFService(t.TempDir(), logos.logoDir)
	var normal, alpha16, photo, animation bytes.Buffer
	pixel := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	if err := png.Encode(&normal, pixel); err != nil {
		t.Fatal(err)
	}
	if err := png.Encode(&alpha16, image.NewNRGBA64(image.Rect(0, 0, 8, 8))); err != nil {
		t.Fatal(err)
	}
	if err := jpeg.Encode(&photo, pixel, nil); err != nil {
		t.Fatal(err)
	}
	if err := gif.Encode(&animation, pixel, nil); err != nil {
		t.Fatal(err)
	}
	// A 1x1 PNG uses the same scanline with or without Adam7 interlacing.
	interlaced := bytes.Clone(normal.Bytes())
	interlaced[28] = 1
	binary.BigEndian.PutUint32(interlaced[29:33], crc32.ChecksumIEEE(interlaced[12:29]))
	// Adobe APP14 transform 0 identifies a three-component RGB JPEG.
	rgb := append([]byte("\xff\xd8\xff\xee\x00\x0eAdobe\x00\x64\x00\x00\x00\x00\x00"), photo.Bytes()[2:]...)
	for _, tc := range []struct {
		name    string
		data    []byte
		convert bool
	}{
		{"png", normal.Bytes(), false},
		{"png-interlaced", interlaced, true},
		{"png-alpha16", alpha16.Bytes(), true},
		{"jpg", photo.Bytes(), false},
		{"jpg-rgb", rgb, true},
		{"gif", animation.Bytes(), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			url, err := logos.saveUpload(profile, tc.data)
			if err != nil {
				t.Fatal(err)
			}
			data, ext, err := pdfs.fetchLogoImage(profile, url)
			if err != nil || !bytes.Equal(data, tc.data) {
				t.Fatalf("missing original: %v", err)
			}
			encoded, err := logoForPDF(data, ext)
			if err != nil || bytes.Equal(encoded, data) == tc.convert {
				t.Fatalf("unexpected PDF conversion: %v", err)
			}
			invoice := &domain.Invoice{Number: "F-001", ProfileID: profile}
			invoice.Emitter.LogoURL = url
			file, err := pdfs.GenerateInvoicePDF(invoice)
			if err != nil {
				t.Fatal(err)
			}
			doc, err := os.ReadFile(pdfs.GetPDFPath(file))
			if err != nil || !bytes.Contains(doc, []byte("/Subtype /Image")) {
				t.Fatalf("logo missing in PDF: %v", err)
			}
			if _, err := logos.saveUpload(profile, tc.data[:len(tc.data)-1]); err == nil {
				t.Fatal("accepted truncated image")
			}
		})
	}
}

func TestLogoDataAndOwnership(t *testing.T) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 10, 10))); err != nil {
		t.Fatal(err)
	}
	if ext, err := logoImageType(buf.Bytes()); err != nil || ext != "png" {
		t.Fatal("valid PNG rejected")
	}
	for _, data := range [][]byte{[]byte("txt"), make([]byte, maxLogoBytes+1)} {
		if _, err := logoImageType(data); err == nil {
			t.Fatal("invalid image accepted")
		}
	}
	for _, dims := range [][2]uint32{{8193, 1}, {1, 8193}, {4000, 4001}} {
		data := bytes.Clone(buf.Bytes())
		binary.BigEndian.PutUint32(data[16:20], dims[0])
		binary.BigEndian.PutUint32(data[20:24], dims[1])
		binary.BigEndian.PutUint32(data[29:33], crc32.ChecksumIEEE(data[12:29]))
		if _, err := logoImageType(data); err == nil {
			t.Errorf("accepted oversized header %v", dims)
		}
	}
	dir := t.TempDir()
	logos := NewLogoAssetService(dir)
	profile := "0123456789abcdef01234567"
	name := logoFilename(profile, buf.Bytes(), "png")
	target := filepath.Join(dir, name)
	for i := 0; i < 2; i++ {
		if err := storeLogo(target, buf.Bytes()); err != nil {
			t.Fatal(err)
		}
	}
	if err := storeLogo(target, []byte("different")); err == nil {
		t.Fatal("overwriting stored file")
	}
	raw := logoAssetURLPrefix + name
	if logos.ResolveLocalPath(raw) != target {
		t.Fatal("valid logo not resolved")
	}
	if _, err := logos.NormalizeLogoURL(context.Background(), "1234567890abcdef01234567", raw); err == nil {
		t.Fatal("accepted foreign logo")
	}
	for _, bad := range []string{"..", "a/" + name, "other.txt"} {
		if logos.ResolveLocalPath(logoAssetURLPrefix+bad) != "" {
			t.Fatal("unexpected filename accepted")
		}
	}
	link := logoFilename(profile, []byte("other"), "png")
	if os.Symlink(target, filepath.Join(dir, link)) == nil && logos.ResolveLocalPath(logoAssetURLPrefix+link) != "" {
		t.Fatal("followed symlink")
	}
}
