package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"facturamas-api/internal/domain"
	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type profileStore struct {
	domain.ProfileRepository
	rows []domain.Profile
	err  error
}

func (s *profileStore) GetAll(context.Context) ([]domain.Profile, error) {
	return s.rows, s.err
}

func (s *profileStore) GetDefault(context.Context) (*domain.Profile, error) {
	if len(s.rows) == 0 {
		return nil, domain.ErrProfileNotFound
	}
	return &s.rows[0], nil
}

func (s *profileStore) Create(_ context.Context, p *domain.Profile) error {
	if s.err != nil {
		return s.err
	}
	s.rows = append(s.rows, *p)
	return nil
}

const profilePayload = `{"type":" company ","name":" Prueba ","taxId":" B123 ","address":" Calle 1 ",
	"postalCode":" 01001 ","city":" Vitoria ","country":" España ","email":" test@example.com ","defaultSeries":" A "}`

func TestFirstProfileWithoutProfileHeader(t *testing.T) {
	store := &profileStore{rows: []domain.Profile{}}
	handler := NewProfileHandler(services.NewProfileService(store))
	router := gin.New()
	router.GET("/api/profiles", handler.ListProfiles)
	router.POST("/api/profiles", handler.CreateProfile)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/profiles", nil))
	if w.Code != http.StatusOK || w.Body.String() != "[]" {
		t.Fatalf("unexpected first launch response %d: %s", w.Code, w.Body.String())
	}

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/profiles", strings.NewReader(profilePayload)))
	var profile domain.Profile
	if w.Code != http.StatusCreated || json.Unmarshal(w.Body.Bytes(), &profile) != nil ||
		!profile.IsDefault || profile.ID.IsZero() || len(store.rows) != 1 || store.rows[0].ID != profile.ID {
		t.Fatalf("unexpected first profile response %d: %s", w.Code, w.Body.String())
	}
}

func TestCreateProfile(t *testing.T) {
	active := domain.Profile{ID: primitive.NewObjectID(), Key: "autonomo", IsDefault: true, SequenceCounter: 11}
	store := &profileStore{rows: []domain.Profile{active}}
	router := gin.New()
	router.POST("/api/profiles", NewProfileHandler(services.NewProfileService(store)).CreateProfile)
	post := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/profiles", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(profileHeader, active.ID.Hex())
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}
	const payload = profilePayload

	t.Run("independent profiles of the same or different type", func(t *testing.T) {
		keys := map[string]bool{"autonomo": true, "sociedad": true}
		ids := map[primitive.ObjectID]bool{active.ID: true}
		for i, typ := range []domain.ProfileType{domain.ProfileTypeCompany, domain.ProfileTypeCompany, domain.ProfileTypeSelfEmployed} {
			w := post(strings.Replace(payload, "company", string(typ), 1))
			var profile domain.Profile
			if w.Code != http.StatusCreated || json.Unmarshal(w.Body.Bytes(), &profile) != nil {
				t.Fatalf("unexpected response %d: %s", w.Code, w.Body.String())
			}
			if profile.ID.IsZero() || ids[profile.ID] || profile.Key == "" || keys[profile.Key] || profile.IsDefault || profile.SequenceCounter != 0 {
				t.Fatalf("invalid identity, default or counter: %+v", profile)
			}
			ids[profile.ID], keys[profile.Key] = true, true
			if profile.Type != typ || profile.Name != "Prueba" || profile.TaxID != "B123" || profile.Address != "Calle 1" ||
				profile.PostalCode != "01001" || profile.City != "Vitoria" || profile.Country != "España" ||
				profile.Email != "test@example.com" || profile.DefaultSeries != "A" {
				t.Fatalf("invalid profile fields: %+v", profile)
			}
			var retention float64
			if typ == domain.ProfileTypeSelfEmployed {
				retention = 15
			}
			if profile.DefaultCurrency != "EUR" || profile.DefaultVAT != 21 || profile.DefaultWithholding != retention {
				t.Fatalf("unexpected billing defaults: %+v", profile)
			}
			if len(store.rows) != i+2 || store.rows[i+1].ID != profile.ID || store.rows[0] != active {
				t.Fatal("new profile was not appended independently")
			}
		}
	})

	t.Run("invalid or privileged input does not write", func(t *testing.T) {
		before := len(store.rows)
		bodies := []string{"{", payload + "{}", strings.Replace(payload, "company", "other", 1), strings.Replace(payload, "test@example.com", "invalid", 1)}
		for _, field := range []string{"company", "Prueba", "B123", "Calle 1", "01001", "Vitoria", "España", "test@example.com", "A"} {
			bodies = append(bodies, strings.Replace(payload, " "+field+" ", "  ", 1))
		}
		for _, key := range []string{"id", "key", "isDefault", "sequenceCounter", "defaultWithholding"} {
			bodies = append(bodies, `{"`+key+`":null,`+payload[1:])
		}
		for _, body := range bodies {
			w := post(body)
			var result map[string]string
			if w.Code != http.StatusBadRequest || json.Unmarshal(w.Body.Bytes(), &result) != nil || result["error"] == "" || len(store.rows) != before {
				t.Errorf("input %q: unexpected response %d: %s", body, w.Code, w.Body.String())
			}
		}
	})

	t.Run("persistence failure", func(t *testing.T) {
		store.err = errors.New("database detail")
		w := post(payload)
		if w.Code != http.StatusInternalServerError || strings.Contains(w.Body.String(), store.err.Error()) {
			t.Errorf("unexpected response %d: %s", w.Code, w.Body.String())
		}
	})
}
