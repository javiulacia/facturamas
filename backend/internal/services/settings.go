package services

import (
	"context"
	"errors"

	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
)

type SettingsService struct {
	db             *mongo.Database
	pdfDir         string
	profileService *ProfileService
	profileRepo    domain.ProfileRepository
	invoiceRepo    domain.InvoiceRepository
	budgetRepo     domain.BudgetRepository
	clientRepo     domain.ClientRepository
	contactRepo    domain.ContactRepository
	logoAssets     *LogoAssetService
}

func NewSettingsService(profileService *ProfileService, profileRepo domain.ProfileRepository, invoiceRepo domain.InvoiceRepository, budgetRepo domain.BudgetRepository, clientRepo domain.ClientRepository, contactRepo domain.ContactRepository, logoAssets *LogoAssetService, db *mongo.Database, pdfDir string) *SettingsService {
	return &SettingsService{db: db, pdfDir: pdfDir,
		profileService: profileService,
		profileRepo:    profileRepo,
		invoiceRepo:    invoiceRepo,
		budgetRepo:     budgetRepo,
		clientRepo:     clientRepo,
		contactRepo:    contactRepo,
		logoAssets:     logoAssets,
	}
}

func (s *SettingsService) GetSettings(ctx context.Context, profileID string) (*domain.Settings, error) {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return nil, err
	}
	return (*domain.Settings)(profile), nil
}

func (s *SettingsService) UpdateSettings(ctx context.Context, profileID string, settings *domain.Settings, logo []byte) error {
	if err := validateSettings(settings); err != nil {
		return err
	}
	if logo != nil {
		if settings.LogoURL != "" {
			return errors.New("elige un archivo o una URL para el logotipo, solo una opción")
		}
		if profileID == "" || s.logoAssets == nil {
			return errors.New("no se pudo guardar el logotipo del perfil")
		}
	}
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}
	settings.ID = profile.ID
	settings.Key = profile.Key
	settings.Type = profile.Type
	settings.IsDefault = profile.IsDefault
	settings.SequenceCounter = profile.SequenceCounter
	settings.CreatedAt = profile.CreatedAt

	if logo != nil {
		settings.LogoURL, err = s.logoAssets.saveUpload(profile.ID.Hex(), logo)
	} else if s.logoAssets != nil {
		settings.LogoURL, err = s.logoAssets.NormalizeLogoURL(ctx, profile.ID.Hex(), settings.LogoURL)
	}
	if err != nil {
		return err
	}

	return s.profileRepo.Update(ctx, profile.ID.Hex(), (*domain.Profile)(settings))
}

func (s *SettingsService) ResetInvoices(ctx context.Context, profileID string) error {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}

	if err := s.invoiceRepo.DeleteAll(ctx, profile.ID.Hex()); err != nil {
		return err
	}

	profile.SequenceCounter = 0
	return s.profileRepo.Update(ctx, profile.ID.Hex(), profile)
}

func (s *SettingsService) ResetClients(ctx context.Context, profileID string) error {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}
	return s.clientRepo.DeleteAll(ctx, profile.ID.Hex())
}

func (s *SettingsService) ResetContacts(ctx context.Context, profileID string) error {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}
	return s.contactRepo.DeleteAll(ctx, profile.ID.Hex())
}

func (s *SettingsService) ExportBackup(ctx context.Context) (*domain.BackupData, error) {
	profiles, err := s.profileRepo.GetAll(ctx)
	if err != nil {
		return nil, err
	}
	return s.exportBackup(ctx, profiles, "")
}

func (s *SettingsService) ExportProfileBackup(ctx context.Context, id string) (*domain.BackupData, error) {
	// An absent profile must never fall back to the default or to a full export.
	oid, err := primitive.ObjectIDFromHex(id)
	if err != nil || oid.IsZero() {
		return nil, ErrInvalidProfile
	}
	profile, err := s.profileRepo.GetByID(ctx, oid.Hex())
	if err != nil {
		return nil, err
	}
	if profile.ID != oid {
		return nil, ErrInvalidProfile
	}
	return s.exportBackup(ctx, []domain.Profile{*profile}, oid.Hex())
}

func (s *SettingsService) exportBackup(ctx context.Context, profiles []domain.Profile, profileID string) (*domain.BackupData, error) {
	clients, err := s.clientRepo.GetAll(ctx, profileID)
	if err != nil {
		return nil, err
	}

	contacts, err := s.contactRepo.GetAll(ctx, profileID)
	if err != nil {
		return nil, err
	}

	invoices, err := s.invoiceRepo.GetAll(ctx, profileID)
	if err != nil {
		return nil, err
	}

	budgets, err := s.budgetRepo.GetAll(ctx, profileID)
	if err != nil {
		return nil, err
	}

	currentSettings := domain.Settings{}
	if len(profiles) > 0 {
		currentSettings = domain.Settings(profiles[0])
	}

	backup := &domain.BackupData{Version: 5, ExportedAt: primitive.NewObjectID().Timestamp(), Settings: currentSettings, Profiles: profiles, Clients: clients, Contacts: contacts, Invoices: invoices, Budgets: budgets}
	if profileID != "" {
		backup.Scope, backup.ProfileID = "profile", profileID
	}
	if err := s.exportExtras(ctx, backup); err != nil {
		return nil, err
	}
	if profileID != "" {
		if err := s.exportProfileLogo(backup); err != nil {
			return nil, err
		}
	}
	// Verify ownership in finance JSON, issuer snapshots, accounting history
	// and attachments before writing a backup that could not be restored.
	if _, err := prepareBackup(backup); err != nil {
		return nil, err
	}
	return backup, nil
}

func validateSettings(settings *domain.Settings) error {
	if settings.Name == "" {
		return errors.New("name is required")
	}
	if settings.TaxID == "" {
		return errors.New("tax ID is required")
	}
	if settings.Address == "" {
		return errors.New("address is required")
	}
	if settings.PostalCode == "" {
		return errors.New("postal code is required")
	}
	if settings.City == "" {
		return errors.New("city is required")
	}
	if settings.Country == "" {
		return errors.New("country is required")
	}
	if settings.Email == "" {
		return errors.New("email is required")
	}
	if settings.DefaultCurrency == "" {
		return errors.New("default currency is required")
	}
	if settings.DefaultVAT < 0 || settings.DefaultVAT > 100 {
		return errors.New("default VAT must be between 0 and 100")
	}
	if settings.DefaultWithholding < 0 || settings.DefaultWithholding > 100 {
		return errors.New("default withholding must be between 0 and 100")
	}
	if settings.DefaultSeries == "" {
		return errors.New("default series is required")
	}
	return nil
}
