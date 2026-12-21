package services

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

type InvoiceService struct {
	// Keep document edits, deletion and cache publication for the same ID
	// together, without retaining an ever-growing map of per-invoice locks.
	documents         [256]sync.Mutex
	invoiceRepo       domain.InvoiceRepository
	profileRepo       domain.ProfileRepository
	profileService    *ProfileService
	pdfService        *PDFService
	accountingEnabled func(context.Context, string) (bool, error)
}

func NewInvoiceService(invoiceRepo domain.InvoiceRepository, profileRepo domain.ProfileRepository, profileService *ProfileService, pdfService *PDFService, enabled ...func(context.Context, string) (bool, error)) *InvoiceService {
	s := &InvoiceService{
		invoiceRepo:    invoiceRepo,
		profileRepo:    profileRepo,
		profileService: profileService,
		pdfService:     pdfService,
	}
	if len(enabled) > 0 {
		s.accountingEnabled = enabled[0]
	}
	return s
}

var (
	ErrInvoiceLocked       = errors.New("La contabilidad de este perfil está activa. Las facturas emitidas se conservan sin cambios. Registra los cobros en Contabilidad.")
	ErrIdempotencyConflict = errors.New("Esta solicitud ya emitió una factura con otros datos. Revisa el listado antes de volver a emitir.")
	manualKey              = regexp.MustCompile("^[A-Za-z0-9._:-]{1,128}$")
)

func (s *InvoiceService) requireEditable(ctx context.Context, profileID string) error {
	if s.accountingEnabled == nil {
		return nil
	}
	enabled, err := s.accountingEnabled(ctx, profileID)
	if err != nil {
		return err
	}
	if enabled {
		return ErrInvoiceLocked
	}
	return nil
}

func (s *InvoiceService) lockDocument(id string) func() {
	oid, _ := primitive.ObjectIDFromHex(id) // invalid IDs are rejected by the repository
	mu := &s.documents[oid[11]]
	mu.Lock()
	return mu.Unlock
}

// CreateInvoice validates, calculates, and creates an invoice
func (s *InvoiceService) CreateInvoice(ctx context.Context, profileID string, invoice *domain.Invoice) error {
	return s.CreateInvoiceWithKey(ctx, profileID, invoice, "")
}

func (s *InvoiceService) CreateInvoiceWithKey(ctx context.Context, profileID string, invoice *domain.Invoice, key string) error {
	invoice.ScheduledFor = ""
	source := ""
	if key != "" {
		if !manualKey.MatchString(key) {
			return errors.New("Clave de solicitud de factura no válida.")
		}
		source = fmt.Sprintf("manual:%x", sha256.Sum256([]byte(key)))
	}
	return s.createInvoice(ctx, profileID, invoice, source)
}

// The unique _id identifies one request, budget or schedule occurrence per
// profile. Keep a separate fingerprint so that changing an invoice or paying
// it later cannot make a retry of the original request issue a second sale.
func (s *InvoiceService) createInvoice(ctx context.Context, profileID string, invoice *domain.Invoice, source string) error {
	if err := validateInvoiceInput(invoice); err != nil {
		return err
	}

	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}

	if err := s.calculateInvoiceTotals(invoice); err != nil {
		return err
	}
	invoice.ID = primitive.NewObjectID()
	invoice.CreationKey = source
	if source != "" {
		digest := sha256.Sum256([]byte(profile.ID.Hex() + ":" + source))
		copy(invoice.ID[:], digest[:])
		if strings.HasPrefix(source, "manual:") {
			body, err := json.Marshal(domain.Invoice{
				Client: invoice.Client, Lines: invoice.Lines, Currency: invoice.Currency, Notes: invoice.Notes,
				IssueDate: invoice.IssueDate, DueDate: invoice.DueDate, BillingUnit: invoice.BillingUnit,
				Status: normalizeInvoiceStatus(invoice.Status),
			})
			if err != nil {
				return err
			}
			invoice.CreationKey += fmt.Sprintf(":%x", sha256.Sum256(body))
		}
	}
	defer s.lockDocument(invoice.ID.Hex())()
	if source != "" {
		existing, err := s.invoiceRepo.GetByID(ctx, profile.ID.Hex(), invoice.ID.Hex())
		switch {
		case err == nil:
			if existing.CreationKey != invoice.CreationKey || existing.ProfileID != profile.ID.Hex() {
				if strings.HasPrefix(source, "manual:") {
					return ErrIdempotencyConflict
				}
				return errors.New("el identificador de factura ya está ocupado")
			}
			if strings.HasPrefix(source, "budget:") {
				if invoice.Client != existing.Client || invoice.Currency != existing.Currency ||
					invoice.BillingUnit != existing.BillingUnit || invoice.Notes != existing.Notes ||
					!slices.Equal(invoice.Lines, existing.Lines) {
					return fmt.Errorf("el presupuesto ha cambiado desde la emisión de la factura %s. Revisa ambos documentos", existing.Number)
				}
			}
			*invoice = *existing
			return nil
		case !errors.Is(err, domain.ErrInvoiceNotFound):
			return err
		}
	}
	if invoice.Status == domain.InvoicePaid {
		if err := s.requireEditable(ctx, profile.ID.Hex()); err != nil {
			// A legacy schedule may set "paid". It can still issue its sale,
			// but must never assert a payment without a recorded settlement.
			if !errors.Is(err, ErrInvoiceLocked) || !strings.HasPrefix(source, "schedule:") {
				return err
			}
			invoice.Status = domain.InvoiceIssued
		}
	}
	sequence, err := s.invoiceRepo.ReserveSequence(ctx, profile.ID.Hex(), profile.DefaultSeries)
	if err != nil {
		return err
	}

	invoice.ProfileID = profile.ID.Hex()
	invoice.Series = profile.DefaultSeries
	invoice.Sequence = sequence
	invoice.Number = fmt.Sprintf("%s-%05d", profile.DefaultSeries, sequence)

	invoice.Emitter = emitterDataFromProfile(profile)

	// Set defaults
	if invoice.Currency == "" {
		invoice.Currency = profile.DefaultCurrency
	}

	if invoice.IssueDate.IsZero() {
		// Store the local calendar day at UTC midnight, just like the invoice form.
		year, month, day := time.Now().Date()
		invoice.IssueDate = time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
	}
	if invoice.DueDate.IsZero() {
		invoice.DueDate = invoice.IssueDate
	}

	invoice.Status = normalizeInvoiceStatus(invoice.Status)
	if invoice.BillingUnit == "" {
		invoice.BillingUnit = domain.BillingUnitHours
	}

	invoice.OriginalPDF = nil
	invoice.PDFFilename = ""
	invoice.NeedsPDF = true
	if err := s.invoiceRepo.Create(ctx, invoice); err != nil {
		return err
	}

	// The insert is the commit point. A failed secondary cache write must
	// not prompt the caller to submit the same invoice a second time.
	if err := s.profileRepo.AdvanceSequence(ctx, profile.ID.Hex(), invoice.Series, sequence); err != nil {
		log.Print("No se pudo actualizar el contador de referencia del perfil. El contador de la serie está guardado.")
	}
	s.cacheInvoicePDF(ctx, invoice)
	return nil
}

func (s *InvoiceService) cacheInvoicePDF(ctx context.Context, invoice *domain.Invoice) {
	if err := s.ensureInvoicePDF(ctx, invoice); err != nil {
		log.Print("No se pudo guardar el PDF de la factura. Se volverá a generar al descargarla.")
	}
}

// GetInvoice retrieves a single invoice
func (s *InvoiceService) GetInvoice(ctx context.Context, profileID string, id string) (*domain.Invoice, error) {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return nil, err
	}

	invoice, err := s.invoiceRepo.GetByID(ctx, profile.ID.Hex(), id)
	if err != nil {
		return nil, err
	}

	result := *invoice
	result.Status = storedInvoiceStatus(result.Status)
	return &result, nil
}

// ListInvoices retrieves all invoices
func (s *InvoiceService) ListInvoices(ctx context.Context, profileID string) ([]domain.Invoice, error) {
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return nil, err
	}

	invoices, err := s.invoiceRepo.ListWithoutPDF(ctx, profile.ID.Hex())
	if err != nil {
		return nil, err
	}

	// This list feeds sales totals and the legacy two-state invoice UI.
	// Original drafts remain available by ID and in unfiltered backups.
	sales := make([]domain.Invoice, 0, len(invoices))
	for _, invoice := range invoices {
		if invoice.Status != domain.InvoiceDraft {
			invoice.Status = normalizeInvoiceStatus(invoice.Status)
			sales = append(sales, invoice)
		}
	}

	return sales, nil
}

// UpdateInvoice updates an existing invoice and recalculates totals
func (s *InvoiceService) UpdateInvoice(ctx context.Context, profileID string, id string, updates *domain.Invoice) error {
	defer s.lockDocument(id)()
	// Get existing invoice
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}

	if err := s.requireEditable(ctx, profile.ID.Hex()); err != nil {
		return err
	}
	// A payment does not change invoice content, original PDF, or totals.
	if updates.Status != "" && reflect.DeepEqual(*updates, domain.Invoice{Status: updates.Status}) {
		if updates.Status != domain.InvoicePaid && updates.Status != domain.InvoiceIssued {
			return errors.New("estado de factura no válido")
		}
		return s.invoiceRepo.UpdateStatus(ctx, profile.ID.Hex(), id, updates.Status)
	}

	existing, err := s.invoiceRepo.GetByID(ctx, profile.ID.Hex(), id)
	if err != nil {
		return err
	}

	// Update fields
	existing.Client = updates.Client
	existing.Lines = updates.Lines
	existing.Notes = updates.Notes
	existing.Status = normalizeInvoiceStatus(updates.Status)
	existing.IssueDate = updates.IssueDate
	existing.DueDate = updates.DueDate
	if updates.BillingUnit != "" {
		existing.BillingUnit = updates.BillingUnit
	}
	if updates.Currency != "" {
		existing.Currency = updates.Currency
	}
	existing.ProfileID = profile.ID.Hex()
	if err := validateInvoiceInput(existing); err != nil {
		return err
	}
	existing.OriginalPDF = nil
	existing.PDFFilename = ""
	existing.NeedsPDF = true
	// Recalculate totals
	if err := s.calculateInvoiceTotals(existing); err != nil {
		return err
	}

	if err := s.invoiceRepo.Update(ctx, id, existing); err != nil {
		return err
	}

	s.cacheInvoicePDF(ctx, existing)
	return nil
}

// DeleteInvoice deletes an invoice
func (s *InvoiceService) DeleteInvoice(ctx context.Context, profileID string, id string) error {
	defer s.lockDocument(id)()
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return err
	}
	if err := s.requireEditable(ctx, profile.ID.Hex()); err != nil {
		return err
	}

	invoice, err := s.invoiceRepo.GetByID(ctx, profile.ID.Hex(), id)
	if err != nil {
		return err
	}

	if err := s.invoiceRepo.Delete(ctx, profile.ID.Hex(), id); err != nil {
		return err
	}

	if s.pdfService != nil && invoice.PDFFilename == "invoice_"+invoice.ID.Hex()+".pdf" {
		return s.pdfService.RemovePDF(invoice.PDFFilename)
	}
	return nil
}

// DuplicateInvoice creates a copy of an invoice with new number and date
func (s *InvoiceService) DuplicateInvoice(ctx context.Context, profileID string, id string) (*domain.Invoice, error) {
	// Get original invoice
	profile, err := s.profileService.ResolveProfile(ctx, profileID)
	if err != nil {
		return nil, err
	}

	original, err := s.invoiceRepo.GetByID(ctx, profile.ID.Hex(), id)
	if err != nil {
		return nil, err
	}

	// Create copy
	newInvoice := &domain.Invoice{
		Client:      original.Client,
		BillingUnit: original.BillingUnit,
		Lines:       original.Lines,
		Notes:       original.Notes,
		Currency:    original.Currency,
		Status:      domain.InvoiceIssued,
		ProfileID:   profile.ID.Hex(),
	}

	// Create it (which will assign new number)
	if err := s.CreateInvoice(ctx, profile.ID.Hex(), newInvoice); err != nil {
		return nil, err
	}

	return newInvoice, nil
}

func (s *InvoiceService) InvoicePDF(ctx context.Context, profileID, id string) ([]byte, string, error) {
	defer s.lockDocument(id)()
	invoice, err := s.GetInvoice(ctx, profileID, id)
	if err != nil {
		return nil, "", err
	}
	return s.invoicePDF(ctx, invoice)
}

func (s *InvoiceService) invoicePDF(ctx context.Context, invoice *domain.Invoice) ([]byte, string, error) {
	if invoice.OriginalPDF != nil {
		return invoice.OriginalPDF.Data, invoice.OriginalPDF.Filename, nil
	}
	name := "invoice_" + invoice.ID.Hex() + ".pdf"
	path := s.pdfService.GetPDFPath(name)
	cached, err := os.Stat(path)
	if invoice.NeedsPDF || invoice.PDFFilename != name || os.IsNotExist(err) {
		if err := s.ensureInvoicePDF(ctx, invoice); err != nil {
			return nil, "", err
		}
	}
	if invoice.Number != "" {
		name = "invoice_" + invoice.Number + ".pdf"
	}
	data, err := os.ReadFile(path)
	if err == nil && cached != nil && !hasCurrentInvoiceLayout(data) {
		if _, err := s.pdfService.generateInvoicePDF(invoice, cached); err != nil {
			return nil, "", err
		}
		data, err = os.ReadFile(path)
	}
	return data, name, err
}

func (s *InvoiceService) ensureInvoicePDF(ctx context.Context, invoice *domain.Invoice) error {
	if s.pdfService == nil {
		return nil
	}

	if err := s.ensureEmitterData(ctx, invoice); err != nil {
		return err
	}

	filename, err := s.pdfService.GenerateInvoicePDF(invoice)
	if err != nil {
		return err
	}

	invoice.NeedsPDF = false
	invoice.PDFFilename = filename
	err = s.invoiceRepo.Update(ctx, invoice.ID.Hex(), invoice)
	if err != nil {
		// The document lock still belongs to this render. Never publish a
		// cache if the matching revision could not be recorded.
		invoice.PDFFilename = ""
		invoice.NeedsPDF = true
		return errors.Join(err, s.pdfService.RemovePDF(filename))
	}
	return err
}

func (s *InvoiceService) ensureEmitterData(ctx context.Context, invoice *domain.Invoice) error {
	profile, err := s.profileService.ResolveProfile(ctx, invoice.ProfileID)
	if err != nil {
		return err
	}

	if isEmitterEmpty(invoice.Emitter) {
		invoice.Emitter = emitterDataFromProfile(profile)
	} else {
		if invoice.Emitter.ProfileID == "" {
			invoice.Emitter.ProfileID = profile.ID.Hex()
		}
		if invoice.Emitter.ProfileName == "" {
			invoice.Emitter.ProfileName = profile.Name
		}
		if invoice.Emitter.ProfileType == "" {
			invoice.Emitter.ProfileType = string(profile.Type)
		}
		if invoice.Emitter.Name == "" {
			invoice.Emitter.Name = profile.Name
		}
		if invoice.Emitter.TaxID == "" {
			invoice.Emitter.TaxID = profile.TaxID
		}
		if invoice.Emitter.Address == "" {
			invoice.Emitter.Address = profile.Address
		}
		if invoice.Emitter.City == "" {
			invoice.Emitter.City = profile.City
		}
		if invoice.Emitter.PostalCode == "" {
			invoice.Emitter.PostalCode = profile.PostalCode
		}
		if invoice.Emitter.Country == "" {
			invoice.Emitter.Country = profile.Country
		}
		if invoice.Emitter.Email == "" {
			invoice.Emitter.Email = profile.Email
		}
		if invoice.Emitter.Phone == "" {
			invoice.Emitter.Phone = profile.Phone
		}
		if invoice.Emitter.IBAN == "" {
			invoice.Emitter.IBAN = profile.IBAN
		}
		if invoice.Emitter.LogoURL == "" {
			invoice.Emitter.LogoURL = profile.LogoURL
		}
		if invoice.Emitter.DefaultCurrency == "" {
			invoice.Emitter.DefaultCurrency = profile.DefaultCurrency
		}
		if invoice.Emitter.DefaultVAT == 0 {
			invoice.Emitter.DefaultVAT = profile.DefaultVAT
		}
		if invoice.Emitter.DefaultWithholding == 0 {
			invoice.Emitter.DefaultWithholding = profile.DefaultWithholding
		}
	}

	if invoice.Currency == "" {
		invoice.Currency = profile.DefaultCurrency
	}

	return nil
}

func (s *InvoiceService) calculateInvoiceTotals(invoice *domain.Invoice) error {
	return calculateTotalsFromLines(
		invoice.Lines,
		&invoice.Subtotal,
		&invoice.VATAmount,
		&invoice.WithholdingAmount,
		&invoice.GrandTotal,
	)
}

func validateInvoiceInput(invoice *domain.Invoice) error {
	if invoice.Client.Name == "" {
		return errors.New("client name is required")
	}
	if invoice.Client.Address == "" {
		return errors.New("client address is required")
	}
	if invoice.Client.City == "" {
		return errors.New("client city is required")
	}
	if invoice.Client.PostalCode == "" {
		return errors.New("client postal code is required")
	}
	if invoice.Client.Country == "" {
		return errors.New("client country is required")
	}

	if len(invoice.Lines) == 0 {
		return errors.New("invoice must have at least one line")
	}

	if invoice.BillingUnit != "" && invoice.BillingUnit != domain.BillingUnitHours && invoice.BillingUnit != domain.BillingUnitDays && invoice.BillingUnit != domain.BillingUnitService {
		return errors.New("billing unit must be hours, days or service")
	}

	for i, line := range invoice.Lines {
		if line.Description == "" {
			return errors.New("line description is required")
		}

		if invoice.BillingUnit == domain.BillingUnitService {
			if line.Quantity == 0 {
				line.Quantity = 1
				invoice.Lines[i].Quantity = 1
			}
		}

		if line.Quantity == 0 {
			return errors.New("La cantidad no puede ser cero")
		}

		if line.UnitPrice < 0 {
			return errors.New("line unit price cannot be negative")
		}

		if line.VAT < 0 || line.VAT > 100 {
			return errors.New("VAT percentage must be between 0 and 100")
		}

		if line.Withholding < 0 || line.Withholding > 100 {
			return errors.New("withholding percentage must be between 0 and 100")
		}

		// Prevent decimal overflow
		if math.Abs(line.Quantity) > 1e10 || line.UnitPrice > 1e10 {
			return errors.New("values too large at line " + fmt.Sprintf("%d", i))
		}
	}

	return nil
}

// A draft from an older database is distinct from a missing legacy status.
// Keep the normal defaults for newly issued invoices and schedules.
func storedInvoiceStatus(status domain.InvoiceStatus) domain.InvoiceStatus {
	if status == domain.InvoiceDraft {
		return status
	}
	return normalizeInvoiceStatus(status)
}

func normalizeInvoiceStatus(status domain.InvoiceStatus) domain.InvoiceStatus {
	if status == domain.InvoicePaid {
		return domain.InvoicePaid
	}

	return domain.InvoiceIssued
}

func isEmitterEmpty(emitter domain.EmitterData) bool {
	return emitter.Name == "" &&
		emitter.TaxID == "" &&
		emitter.Address == "" &&
		emitter.City == "" &&
		emitter.PostalCode == "" &&
		emitter.Country == "" &&
		emitter.Email == "" &&
		emitter.Phone == "" &&
		emitter.IBAN == ""
}
