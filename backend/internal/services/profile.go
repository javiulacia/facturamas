package services

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"sync"
	"time"

	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type ProfileService struct {
	repo     domain.ProfileRepository
	createMu sync.Mutex
}

func NewProfileService(repo domain.ProfileRepository) *ProfileService {
	return &ProfileService{
		repo: repo,
	}
}

func (s *ProfileService) ResolveProfile(ctx context.Context, profileID string) (*domain.Profile, error) {
	if strings.TrimSpace(profileID) == "" {
		return s.repo.GetDefault(ctx)
	}
	return s.repo.GetByID(ctx, profileID)
}

func (s *ProfileService) ListProfiles(ctx context.Context) ([]domain.Profile, error) {
	return s.repo.GetAll(ctx)
}

type CreateProfileInput struct {
	Type          domain.ProfileType `json:"type"`
	Name          string             `json:"name"`
	TaxID         string             `json:"taxId"`
	Address       string             `json:"address"`
	PostalCode    string             `json:"postalCode"`
	City          string             `json:"city"`
	Country       string             `json:"country"`
	Email         string             `json:"email"`
	DefaultSeries string             `json:"defaultSeries"`
}

var ErrInvalidProfile = errors.New("Perfil no válido")

func (s *ProfileService) CreateProfile(ctx context.Context, input CreateProfileInput) (*domain.Profile, error) {
	profileType := domain.ProfileType(strings.TrimSpace(string(input.Type)))
	if profileType != domain.ProfileTypeCompany && profileType != domain.ProfileTypeSelfEmployed {
		return nil, fmt.Errorf("%w. Elige sociedad o autónomo.", ErrInvalidProfile)
	}

	id := primitive.NewObjectID()
	now := time.Now().UTC()
	profile := &domain.Profile{
		ID:              id,
		Key:             "profile-" + id.Hex(),
		Type:            profileType,
		Name:            strings.TrimSpace(input.Name),
		TaxID:           strings.TrimSpace(input.TaxID),
		Address:         strings.TrimSpace(input.Address),
		PostalCode:      strings.TrimSpace(input.PostalCode),
		City:            strings.TrimSpace(input.City),
		Country:         strings.TrimSpace(input.Country),
		Email:           strings.TrimSpace(input.Email),
		DefaultSeries:   strings.TrimSpace(input.DefaultSeries),
		DefaultCurrency: "EUR",
		DefaultVAT:      21,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	if profileType == domain.ProfileTypeSelfEmployed {
		profile.DefaultWithholding = 15
	}

	if err := validateSettings(profile); err != nil {
		return nil, fmt.Errorf("%w. Completa los datos fiscales y la serie de facturas.", ErrInvalidProfile)
	}
	if address, err := mail.ParseAddress(profile.Email); err != nil || address.Address != profile.Email {
		return nil, fmt.Errorf("%w. Introduce un correo electrónico válido.", ErrInvalidProfile)
	}
	// The desktop server shares one service across requests. Serialize the
	// check and insert so only one concurrent first profile becomes default.
	s.createMu.Lock()
	defer s.createMu.Unlock()
	_, err := s.repo.GetDefault(ctx)
	if errors.Is(err, domain.ErrProfileNotFound) {
		profile.IsDefault = true
	} else if err != nil {
		return nil, err
	}
	if err := s.repo.Create(ctx, profile); err != nil {
		return nil, err
	}
	return profile, nil
}

func (s *ProfileService) UpdateProfile(ctx context.Context, id string, profile *domain.Profile) error {
	existing, err := s.repo.GetByID(ctx, id)
	if err != nil {
		return err
	}

	existing.Name = strings.TrimSpace(profile.Name)
	existing.TaxID = strings.TrimSpace(profile.TaxID)
	existing.Address = strings.TrimSpace(profile.Address)
	existing.City = strings.TrimSpace(profile.City)
	existing.PostalCode = strings.TrimSpace(profile.PostalCode)
	existing.Country = strings.TrimSpace(profile.Country)
	existing.Email = strings.TrimSpace(profile.Email)
	existing.Phone = strings.TrimSpace(profile.Phone)
	existing.IBAN = strings.TrimSpace(profile.IBAN)
	existing.LogoURL = strings.TrimSpace(profile.LogoURL)
	existing.DefaultCurrency = strings.TrimSpace(profile.DefaultCurrency)
	existing.DefaultVAT = profile.DefaultVAT
	existing.DefaultWithholding = profile.DefaultWithholding
	existing.DefaultSeries = strings.TrimSpace(profile.DefaultSeries)

	if err := validateSettings((*domain.Settings)(existing)); err != nil {
		return err
	}

	return s.repo.Update(ctx, id, existing)
}
