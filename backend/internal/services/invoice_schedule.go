package services

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"facturamas-api/internal/domain"
)

type InvoiceScheduleService struct {
	// Startup, manual runs and edits all touch the same nextRunDate.
	generation     sync.Mutex
	repo           domain.InvoiceScheduleRepository
	profileService *ProfileService
	invoiceService *InvoiceService
}

func NewInvoiceScheduleService(repo domain.InvoiceScheduleRepository, profileService *ProfileService, invoiceService *InvoiceService) *InvoiceScheduleService {
	return &InvoiceScheduleService{
		repo:           repo,
		profileService: profileService,
		invoiceService: invoiceService,
	}
}

func (s *InvoiceScheduleService) CreateSchedule(ctx context.Context, profileID string, schedule *domain.InvoiceSchedule) error {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}

	if err := validateInvoiceSchedule(schedule); err != nil {
		return err
	}

	schedule.ProfileID = profile.ID.Hex()

	if schedule.Status == "" {
		schedule.Status = domain.InvoiceIssued
	}
	if schedule.BillingUnit == "" {
		schedule.BillingUnit = domain.BillingUnitHours
	}
	if schedule.Currency == "" {
		schedule.Currency = profile.DefaultCurrency
	}
	if schedule.NextRunDate.IsZero() {
		schedule.NextRunDate = schedule.StartDate
	}

	return s.repo.Create(ctx, schedule)
}

func (s *InvoiceScheduleService) ListSchedules(ctx context.Context, profileID string) ([]domain.InvoiceSchedule, error) {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return nil, err
	}
	return s.repo.GetAll(ctx, profile.ID.Hex())
}

func (s *InvoiceScheduleService) GetSchedule(ctx context.Context, profileID string, id string) (*domain.InvoiceSchedule, error) {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return nil, err
	}
	return s.repo.GetByID(ctx, profile.ID.Hex(), id)
}

func (s *InvoiceScheduleService) UpdateSchedule(ctx context.Context, profileID string, id string, updates *domain.InvoiceSchedule) error {
	s.generation.Lock()
	defer s.generation.Unlock()
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}

	existing, err := s.repo.GetByID(ctx, profile.ID.Hex(), id)
	if err != nil {
		return err
	}

	if err := validateInvoiceSchedule(updates); err != nil {
		return err
	}

	existing.Name = strings.TrimSpace(updates.Name)
	existing.Client = updates.Client
	existing.BillingUnit = updates.BillingUnit
	existing.Lines = updates.Lines
	existing.Notes = updates.Notes
	existing.Currency = updates.Currency
	existing.Status = normalizeInvoiceStatus(updates.Status)
	existing.Frequency = updates.Frequency
	existing.Interval = updates.Interval
	existing.StartDate = updates.StartDate
	if !updates.NextRunDate.IsZero() {
		existing.NextRunDate = updates.NextRunDate
	}
	existing.EndDate = updates.EndDate
	existing.DueDays = updates.DueDays
	existing.Active = updates.Active
	existing.ProfileID = profile.ID.Hex()

	if existing.NextRunDate.IsZero() {
		existing.NextRunDate = existing.StartDate
	}

	return s.repo.Update(ctx, id, existing)
}

func (s *InvoiceScheduleService) DeleteSchedule(ctx context.Context, profileID string, id string) error {
	s.generation.Lock()
	defer s.generation.Unlock()
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}
	if _, err := s.repo.GetByID(ctx, profile.ID.Hex(), id); err != nil {
		return err
	}
	return s.repo.Delete(ctx, profile.ID.Hex(), id)
}

func (s *InvoiceScheduleService) GenerateDueInvoicesForSchedule(ctx context.Context, profileID string, id string) (*domain.InvoiceSchedule, int, error) {
	s.generation.Lock()
	defer s.generation.Unlock()
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return nil, 0, err
	}

	schedule, err := s.repo.GetByID(ctx, profile.ID.Hex(), id)
	if err != nil {
		return nil, 0, err
	}

	generatedCount, err := s.generateDueInvoicesForSchedule(ctx, schedule, time.Now())
	if err != nil {
		return nil, 0, err
	}

	return schedule, generatedCount, nil
}

// GenerateDueInvoices checks all profiles on application startup only.
func (s *InvoiceScheduleService) GenerateDueInvoices(ctx context.Context) error {
	_, err := s.generateDueInvoices(ctx, "")
	return err
}

func (s *InvoiceScheduleService) GenerateDueInvoicesForProfile(ctx context.Context, profileID string) error {
	_, err := s.GenerateDueCountForProfile(ctx, profileID)
	return err
}

func (s *InvoiceScheduleService) GenerateDueCountForProfile(ctx context.Context, profileID string) (int, error) {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return 0, err
	}
	return s.generateDueInvoices(ctx, profile.ID.Hex())
}

func (s *InvoiceScheduleService) generateDueInvoices(ctx context.Context, profileID string) (int, error) {
	s.generation.Lock()
	defer s.generation.Unlock()
	now := time.Now()
	schedules, err := s.repo.GetDueSchedules(ctx, profileID, now)
	if err != nil {
		return 0, err
	}
	var failures []error
	total := 0
	for i := range schedules {
		schedule := schedules[i]

		count, err := s.generateDueInvoicesForSchedule(ctx, &schedule, now)
		total += count
		if err != nil {
			if ctx.Err() != nil {
				return total, ctx.Err()
			}
			failures = append(failures, err)
		}
	}
	return total, errors.Join(failures...)
}

func (s *InvoiceScheduleService) generateDueInvoicesForSchedule(ctx context.Context, schedule *domain.InvoiceSchedule, now time.Time) (int, error) {
	generatedCount := 0

	for !schedule.NextRunDate.IsZero() && !schedule.NextRunDate.After(now) && schedule.Active {
		if !schedule.EndDate.IsZero() && schedule.NextRunDate.After(schedule.EndDate) {
			schedule.Active = false
			return generatedCount, s.repo.Update(ctx, schedule.ID.Hex(), schedule)
		}

		if schedule.ProfileID == "" || schedule.ID.IsZero() {
			return generatedCount, errors.New("programación sin perfil o identificador")
		}
		next := advanceScheduleDate(schedule.NextRunDate, schedule.Frequency, schedule.Interval)
		if !next.After(schedule.NextRunDate) || next.Year() > 9999 {
			return generatedCount, errors.New("intervalo de programación no válido")
		}
		date := schedule.NextRunDate.Format("2006-01-02")
		invoice := &domain.Invoice{
			ScheduledFor: date,
			Client:       schedule.Client,
			BillingUnit:  schedule.BillingUnit,
			Lines:        cloneScheduleLines(schedule.Lines),
			Notes:        schedule.Notes,
			Currency:     schedule.Currency,
			Status:       normalizeInvoiceStatus(schedule.Status),
			IssueDate:    schedule.NextRunDate,
		}
		if schedule.DueDays > 0 {
			invoice.DueDate = schedule.NextRunDate.AddDate(0, 0, schedule.DueDays)
		}

		if err := s.invoiceService.createInvoice(ctx, schedule.ProfileID, invoice, "schedule:"+schedule.ID.Hex()+":"+date); err != nil {
			return generatedCount, err
		}

		generatedCount++
		schedule.LastRunAt = time.Now()
		schedule.NextRunDate = next
		if !schedule.EndDate.IsZero() && next.After(schedule.EndDate) {
			schedule.Active = false
		}
		// Persist each occurrence, even if a later one cannot be issued.
		if err := s.repo.Update(ctx, schedule.ID.Hex(), schedule); err != nil {
			return generatedCount, err
		}
	}

	return generatedCount, nil
}

func validateInvoiceSchedule(schedule *domain.InvoiceSchedule) error {
	if strings.TrimSpace(schedule.Name) == "" {
		return errors.New("schedule name is required")
	}
	if schedule.Client.Name == "" {
		return errors.New("client name is required")
	}
	if len(schedule.Lines) == 0 {
		return errors.New("at least one line is required")
	}
	if schedule.StartDate.IsZero() {
		return errors.New("start date is required")
	}
	if schedule.Interval <= 0 {
		return errors.New("interval must be greater than 0")
	}
	if schedule.Frequency != domain.InvoiceScheduleWeekly && schedule.Frequency != domain.InvoiceScheduleMonthly {
		return errors.New("frequency must be weekly or monthly")
	}
	if schedule.BillingUnit != domain.BillingUnitHours && schedule.BillingUnit != domain.BillingUnitDays && schedule.BillingUnit != domain.BillingUnitService {
		return errors.New("billing unit must be hours, days or service")
	}
	if schedule.DueDays < 0 {
		return errors.New("due days must be 0 or greater")
	}
	for i := range schedule.Lines {
		if schedule.Lines[i].Description == "" {
			return errors.New("line description is required")
		}
		if schedule.BillingUnit == domain.BillingUnitService {
			schedule.Lines[i].Quantity = 1
		}
		if schedule.Lines[i].Quantity == 0 {
			return errors.New("La cantidad no puede ser cero")
		}
		if schedule.Lines[i].UnitPrice < 0 {
			return errors.New("line unit price cannot be negative")
		}
	}
	return nil
}

func advanceScheduleDate(date time.Time, frequency domain.InvoiceScheduleFrequency, interval int) time.Time {
	if interval <= 0 {
		interval = 1
	}
	switch frequency {
	case domain.InvoiceScheduleWeekly:
		return date.AddDate(0, 0, 7*interval)
	default:
		return date.AddDate(0, interval, 0)
	}
}

func cloneScheduleLines(lines []domain.InvoiceLine) []domain.InvoiceLine {
	cloned := make([]domain.InvoiceLine, len(lines))
	copy(cloned, lines)
	return cloned
}
