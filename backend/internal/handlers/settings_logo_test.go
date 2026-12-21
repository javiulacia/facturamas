package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/middleware"
	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type logoProfiles struct {
	domain.ProfileRepository
	profiles map[string]domain.Profile
}

func (s *logoProfiles) GetByID(_ context.Context, id string) (*domain.Profile, error) {
	p, ok := s.profiles[id]
	if !ok {
		return nil, domain.ErrProfileNotFound
	}
	return &p, nil
}

func (s *logoProfiles) Update(_ context.Context, id string, p *domain.Profile) error {
	s.profiles[id] = *p
	return nil
}

func TestSettingsLogoUpload(t *testing.T) {
	p := domain.Profile{
		ID: primitive.NewObjectID(), Name: "Prueba", TaxID: "DEMO", Email: "a@example.org",
		Address: "Calle 1", PostalCode: "01001", City: "Vitoria", Country: "España",
		DefaultSeries: "A", DefaultCurrency: "EUR", SequenceCounter: 42,
	}
	other := p
	other.ID = primitive.NewObjectID()
	id := p.ID.Hex()
	store := &logoProfiles{profiles: map[string]domain.Profile{id: p, other.ID.Hex(): other}}
	dir := t.TempDir()
	logos := services.NewLogoAssetService(dir)
	svc := services.NewSettingsService(services.NewProfileService(store), store, nil, nil, nil, nil, logos, nil, "")
	router := gin.New()
	router.Use(middleware.RequestLimits())
	router.PUT("/api/settings", NewSettingsHandler(svc).UpdateSettings)

	put := func(header string, settings domain.Settings, data any, want int) domain.Settings {
		t.Helper()
		body, err := json.Marshal(struct {
			domain.Settings
			Data any `json:"logoData,omitempty"`
		}{settings, data})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPut, "/api/settings?profileId="+id, bytes.NewReader(body))
		if header != "" {
			req.Header.Set(profileHeader, header)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		var saved domain.Settings
		if w.Code != want || bytes.Contains(w.Body.Bytes(), []byte(`"logoData"`)) ||
			(w.Code == 200 && json.Unmarshal(w.Body.Bytes(), &saved) != nil) {
			t.Fatalf("unexpected response %d (want %d): %.200s", w.Code, want, w.Body.String())
		}
		return saved
	}

	var img bytes.Buffer
	if err := png.Encode(&img, image.NewRGBA(image.Rect(0, 0, 16, 8))); err != nil {
		t.Fatal(err)
	}
	// A query parameter must not select the destination for an upload.
	put("", p, img.Bytes(), 400)
	put("invalid", p, img.Bytes(), 400)
	put(other.ID.Hex(), p, img.Bytes(), 400)
	invalid := p
	invalid.Name = ""
	put(id, invalid, img.Bytes(), 400)
	invalid = p
	invalid.LogoURL = "https://example.org/logo.png"
	put(id, invalid, img.Bytes(), 400)
	invalid = p
	invalid.Name = strings.Repeat("x", 4<<20)
	put(id, invalid, img.Bytes(), 413)
	for _, invalidFile := range []any{"", "not-base64", json.RawMessage("null"), []byte("text"), img.Bytes()[:img.Len()-5], make([]byte, 5<<20+1)} {
		put(id, p, invalidFile, 400)
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 0 || store.profiles[id] != p {
		t.Fatal("invalid input wrote to disk or changed the profile")
	}
	p.SequenceCounter = 0
	saved := put(id, p, img.Bytes(), 200)
	if !strings.HasPrefix(saved.LogoURL, "/api/assets/logos/"+id+"-") || saved != store.profiles[id] || saved.SequenceCounter != 42 {
		t.Fatal("profile did not retain the owned local URL and original sequence")
	}
	if repeated := put(id, saved, nil, 200); repeated != saved {
		t.Fatal("saving other settings changed the logo")
	}
	copy := other
	copy.LogoURL = saved.LogoURL
	put(other.ID.Hex(), copy, nil, 400)
	if store.profiles[other.ID.Hex()] != other {
		t.Fatal("changed the other profile")
	}
	if removed := put(id, p, nil, 200); removed.LogoURL != "" {
		t.Fatal("could not clear the logo")
	}
	if data, err := os.ReadFile(logos.ResolveLocalPath(saved.LogoURL)); err != nil || !bytes.Equal(data, img.Bytes()) {
		t.Fatal("the original file must remain available to issued documents")
	}
}
