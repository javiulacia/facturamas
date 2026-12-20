package services

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"facturamas-api/internal/domain"
)

var storedLogoName = regexp.MustCompile(`^[a-f0-9]{24}-[a-f0-9]{16}\.(png|jpg|gif)$`)

// Only the active profile's content-addressed file is eligible. External
// URLs and missing files stay as metadata, just like in a legacy backup.
func (s *SettingsService) exportProfileLogo(b *domain.BackupData) error {
	if s.logoAssets == nil || !s.logoAssets.IsLocalAssetURL(b.Settings.LogoURL) {
		return nil
	}
	name := strings.TrimPrefix(b.Settings.LogoURL, logoAssetURLPrefix)
	if !storedLogoName.MatchString(name) || !strings.HasPrefix(name, b.ProfileID+"-") {
		return nil
	}
	data, err := readBackupLogo(filepath.Join(s.logoAssets.logoDir, name))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	b.Assets = append(b.Assets, domain.BackupAsset{
		Kind: "logo", Reference: b.ProfileID, Filename: name, Data: data,
		SHA256: fmt.Sprintf("%x", sha256.Sum256(data)),
	})
	return nil
}

func readBackupLogo(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > maxLogoBytes {
		return nil, errors.New("archivo de logotipo no válido")
	}
	return os.ReadFile(path)
}

func validateProfileLogo(b *domain.BackupData, a *domain.BackupAsset) error {
	if b.Scope != "profile" || a.Reference != b.ProfileID || len(a.Data) > maxLogoBytes ||
		!strings.EqualFold(a.SHA256, fmt.Sprintf("%x", sha256.Sum256(a.Data))) {
		return errors.New("el logotipo no es válido o pertenece a otro perfil")
	}
	ext, err := logoImageType(a.Data)
	if err != nil || !storedLogoName.MatchString(a.Filename) ||
		logoFilename(b.ProfileID, a.Data, ext) != a.Filename ||
		b.Profiles[0].LogoURL != logoAssetURLPrefix+a.Filename {
		return errors.New("el logotipo no coincide con la imagen del perfil")
	}
	return nil
}

// Called only after validation and staging. Reuse an identical local file,
// never replace one. Return the new path for cleanup if the DB commit fails.
func (s *SettingsService) restoreProfileLogo(b *domain.BackupData) (string, error) {
	for _, a := range b.Assets {
		if a.Kind != "logo" {
			continue
		}
		if s.logoAssets == nil {
			return "", errors.New("almacenamiento de logotipos no disponible")
		}
		path := filepath.Join(s.logoAssets.logoDir, a.Filename)
		// Publish only complete, flushed files. An interrupted write cannot
		// leave a partial image blocking the next restore at its final name.
		f, err := os.CreateTemp(s.logoAssets.logoDir, ".restore-logo-*")
		if err != nil {
			return "", err
		}
		defer os.Remove(f.Name())
		_, writeErr := f.Write(a.Data)
		if err := errors.Join(writeErr, f.Sync(), f.Close()); err != nil {
			return "", err
		}
		err = os.Link(f.Name(), path)
		if os.IsExist(err) {
			data, err := readBackupLogo(path)
			if err != nil || !bytes.Equal(data, a.Data) {
				return "", errors.New("ya existe un archivo diferente con el nombre del logotipo")
			}
			return "", nil
		}
		if err != nil {
			return "", err
		}
		dir, err := os.Open(s.logoAssets.logoDir)
		if err != nil {
			return path, err
		}
		return path, errors.Join(dir.Sync(), dir.Close())
	}
	return "", nil
}
