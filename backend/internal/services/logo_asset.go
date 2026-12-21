package services

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const logoAssetURLPrefix = "/api/assets/logos/"
const maxLogoBytes = 5 << 20

type LogoAssetService struct {
	logoDir string
}

func NewLogoAssetService(logoDir string) *LogoAssetService {
	return &LogoAssetService{logoDir: logoDir}
}

func (s *LogoAssetService) NormalizeLogoURL(ctx context.Context, profileID string, rawURL string) (string, error) {
	logoURL := strings.TrimSpace(rawURL)
	if logoURL == "" {
		return "", nil
	}
	if s.IsLocalAssetURL(logoURL) {
		name := strings.TrimPrefix(logoURL, logoAssetURLPrefix)
		if !storedLogoName.MatchString(name) || !strings.HasPrefix(name, profileID+"-") {
			return "", errors.New("el logotipo no pertenece a este perfil")
		}
		return logoURL, nil
	}

	data, ext, err := downloadLogo(ctx, logoURL)
	if err != nil {
		return "", err
	}
	return s.saveImage(profileID, data, ext)
}

func (s *LogoAssetService) saveUpload(profileID string, data []byte) (string, error) {
	ext, err := logoImageType(data)
	if err != nil {
		return "", err
	}
	return s.saveImage(profileID, data, ext)
}

// Both sources have passed the size and pixel limits in logoImageType.
// Decode before storing so a truncated file with a valid header cannot
// break subsequent invoice generation. GIF uses the first frame in PDFs.
func (s *LogoAssetService) saveImage(profileID string, data []byte, ext string) (string, error) {
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil || img.Bounds().Empty() || (ext == "gif" && data[len(data)-1] != 0x3b) {
		return "", errors.New("el archivo de logotipo está dañado o incompleto")
	}
	filename := logoFilename(profileID, data, ext)
	if !storedLogoName.MatchString(filename) {
		return "", ErrInvalidProfile
	}
	if err := os.MkdirAll(s.logoDir, 0700); err != nil {
		return "", err
	}
	target := filepath.Join(s.logoDir, filename)
	if err := storeLogo(target, data); err != nil {
		return "", err
	}
	return logoAssetURLPrefix + filename, nil
}

func storeLogo(target string, data []byte) error {
	file, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if os.IsExist(err) {
		existing, err := readBackupLogo(target)
		if err != nil || !bytes.Equal(existing, data) {
			return errors.New("ya existe un archivo diferente con el nombre del logotipo")
		}
		return nil
	}
	if err != nil {
		return err
	}
	_, writeErr := file.Write(data)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return errors.Join(err, os.Remove(target))
	}
	return nil
}

// Preserve filenames used by old invoices and backups. Backup integrity is
// checked separately using SHA-256, never this short cache identifier.
func logoFilename(profileID string, data []byte, ext string) string {
	sum := sha1.Sum(data)
	return fmt.Sprintf("%s-%s.%s", profileID, hex.EncodeToString(sum[:8]), ext)
}

func (s *LogoAssetService) IsLocalAssetURL(rawURL string) bool {
	return strings.HasPrefix(strings.TrimSpace(rawURL), logoAssetURLPrefix)
}

func (s *LogoAssetService) ResolveLocalPath(rawURL string) string {
	name, ok := strings.CutPrefix(strings.TrimSpace(rawURL), logoAssetURLPrefix)
	if !ok || !storedLogoName.MatchString(name) {
		return ""
	}
	path := filepath.Join(s.logoDir, name)
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxLogoBytes {
		return ""
	}
	return path
}

var errLogoURL = errors.New("indica una URL pública HTTP o HTTPS para el logotipo")

func checkLogoURL(u *url.URL) error {
	if u == nil || u.Hostname() == "" || u.User != nil ||
		(u.Scheme != "https" && u.Scheme != "http") ||
		(u.Port() != "" && u.Port() != "80" && u.Port() != "443") {
		return errLogoURL
	}
	return nil
}

// Validate each resolved socket address, including redirects, immediately
// before connecting. Do not resolve the hostname a second time after validation.
func checkLogoAddress(_ context.Context, _, address string, _ syscall.RawConn) error {
	endpoint, err := netip.ParseAddrPort(address)
	ip := endpoint.Addr().Unmap()
	if err != nil || !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Zone() != "" ||
		netip.MustParsePrefix("100.64.0.0/10").Contains(ip) ||
		netip.MustParsePrefix("198.18.0.0/15").Contains(ip) ||
		(ip.Is6() && !netip.MustParsePrefix("2000::/3").Contains(ip)) {
		return errLogoURL
	}
	return nil
}

var logoClient = &http.Client{
	Timeout: 10 * time.Second,
	Transport: &http.Transport{
		DialContext:            (&net.Dialer{Timeout: 5 * time.Second, ControlContext: checkLogoAddress}).DialContext,
		IdleConnTimeout:        30 * time.Second,
		MaxResponseHeaderBytes: 32 << 10,
	},
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 4 || (via[0].URL.Scheme == "https" && req.URL.Scheme != "https") {
			return errLogoURL
		}
		return checkLogoURL(req.URL)
	},
}

func downloadLogo(ctx context.Context, rawURL string) ([]byte, string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil || checkLogoURL(req.URL) != nil {
		return nil, "", errLogoURL
	}
	resp, err := logoClient.Do(req)
	if err != nil {
		return nil, "", errors.New("no se pudo descargar el logotipo desde la URL pública indicada")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("no se pudo descargar el logotipo (HTTP %d)", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxLogoBytes+1))
	if err != nil {
		return nil, "", errors.New("no se pudo leer el logotipo")
	}
	ext, err := logoImageType(data)
	return data, ext, err
}

func logoImageType(data []byte) (string, error) {
	if len(data) > maxLogoBytes {
		return "", errors.New("el logotipo supera los 5 MiB")
	}
	cfg, ext, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 8192 || cfg.Height > 8192 ||
		cfg.Width*cfg.Height > 16_000_000 || (ext != "png" && ext != "gif" && ext != "jpeg") {
		return "", errors.New("usa un logotipo PNG, JPEG o GIF válido de hasta 16 megapíxeles")
	}
	if ext == "jpeg" {
		ext = "jpg"
	}
	return ext, nil
}
