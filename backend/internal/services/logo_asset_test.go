package services

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"testing"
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
