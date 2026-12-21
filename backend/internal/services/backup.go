package services

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"facturamas-api/internal/accounting"
	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// Keep the original JSON, including OCR corrections and bank-specific columns.
// Source paths in a backup are metadata only and must never be opened.
type FinanceRecord struct {
	ID          string              `bson:"_id"`
	ProfileID   string              `bson:"profileId"`
	Payload     []byte              `bson:"payload"`
	Asset       *domain.BackupAsset `bson:"asset,omitempty"`
	AssetType   string              `bson:"assetType,omitempty"`
	CopyPending bool                `bson:"copyPending,omitempty"`
}

func ParseRecord(raw json.RawMessage, kind string) (FinanceRecord, error) {
	var r struct {
		ID, ProfileID, Currency, Date, ExpenseDate, Vendor, Description string
		Amount                                                          *float64
		TotalCents, AmountCents                                         *int64
	}
	if err := json.Unmarshal(raw, &r); err != nil {
		return FinanceRecord{}, err
	}
	if _, err := primitive.ObjectIDFromHex(r.ID); err != nil {
		return FinanceRecord{}, err
	}
	if len(r.Currency) != 3 || strings.Trim(r.Currency, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz") != "" {
		return FinanceRecord{}, errors.New("moneda no válida")
	}
	if kind == "expenses" {
		if r.Amount == nil || len(r.ExpenseDate) < 10 {
			return FinanceRecord{}, errors.New("falta la fecha o el importe del gasto")
		}
		r.Date = r.ExpenseDate[:10]
	} else if r.TotalCents == nil || r.AmountCents == nil {
		return FinanceRecord{}, errors.New("falta el importe del movimiento")
	}
	if _, err := time.Parse("2006-01-02", r.Date); err != nil {
		return FinanceRecord{}, err
	}
	return FinanceRecord{ID: r.ID, ProfileID: r.ProfileID, Payload: raw}, nil
}

// Use the same ownership rules when selecting rows for export and when
// retaining the other profiles during a restore. The ID is validated first.
func backupFilter(b *domain.BackupData, name string) bson.M {
	if b.Scope != "profile" {
		return bson.M{}
	}
	switch name {
	case "profiles":
		return bson.M{"_id": b.Profiles[0].ID}
	case "counters":
		return bson.M{"_id": primitive.Regex{Pattern: "^invoices:" + b.ProfileID + ":"}}
	default:
		return bson.M{"profileId": b.ProfileID}
	}
}

func (s *SettingsService) exportExtras(ctx context.Context, b *domain.BackupData) error {
	events, err := readBackupHistory(ctx, s.db, b)
	if err != nil {
		return err
	}
	b.AccountingEvents = events
	for name, target := range map[string]any{"invoice_schedules": &b.Schedules, "counters": &b.Counters} {
		cur, err := s.db.Collection(name).Find(ctx, backupFilter(b, name))
		if err != nil {
			return err
		}
		if err := cur.All(ctx, target); err != nil {
			return err
		}
	}
	for name, target := range map[string]*[]json.RawMessage{"expenses": &b.Expenses, "bank_movements": &b.BankMovements} {
		cur, err := s.db.Collection(name).Find(ctx, backupFilter(b, name))
		if err != nil {
			return err
		}
		defer cur.Close(ctx)
		for cur.Next(ctx) {
			var r FinanceRecord
			if err := cur.Decode(&r); err != nil {
				return err
			}
			*target = append(*target, r.Payload)
			if r.Asset != nil {
				b.Assets = append(b.Assets, *r.Asset)
			}
		}
		if err := cur.Err(); err != nil {
			return err
		}
	}
	for _, v := range b.Invoices {
		if v.OriginalPDF != nil {
			b.Assets = append(b.Assets, *v.OriginalPDF)
			continue
		}
		name := "invoice_" + v.ID.Hex() + ".pdf"
		if v.NeedsPDF || v.PDFFilename != name {
			continue
		}
		data, err := os.ReadFile(filepath.Join(s.pdfDir, name))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		b.Assets = append(b.Assets, domain.BackupAsset{Kind: "pdf", Reference: v.ID.Hex(), Filename: name, SHA256: fmt.Sprintf("%x", sha256.Sum256(data)), Data: data})
	}
	return nil
}

func validateAsset(a *domain.BackupAsset) error {
	// Older expense backups may contain PDFs up to 15 MiB. Images are
	// accepted only for expenses and under the new upload limit.
	if len(a.Data) > 15<<20 || !strings.EqualFold(a.SHA256, fmt.Sprintf("%x", sha256.Sum256(a.Data))) {
		return errors.New("adjunto dañado o mayor de 15 MiB")
	}
	if !bytes.HasPrefix(a.Data, []byte("%PDF-")) {
		if a.Kind != "expense" || len(a.Data) > maxReceiptBytes {
			return errors.New("formato o tamaño de adjunto no válido")
		}
		suffix, err := expenseSuffix(a.Data)
		if err != nil || !strings.EqualFold(filepath.Ext(a.Filename), suffix) {
			return errors.New("imagen del justificante no válida")
		}
	}
	if a.Filename == "" || filepath.Base(a.Filename) != a.Filename || strings.ContainsAny(a.Filename, "\\\r\n") {
		return errors.New("nombre de adjunto no válido")
	}
	return nil
}

func prepareBackup(b *domain.BackupData) (map[string][]any, error) {
	if b == nil || b.Version < 1 || b.Version > 5 || len(b.Profiles) == 0 {
		return nil, errors.New("versión o perfiles de la copia no válidos")
	}
	if b.Version == 5 && b.AccountingEvents == nil || b.Version < 5 && len(b.AccountingEvents) > 0 {
		return nil, errors.New("la versión de la copia no corresponde a su historial contable")
	}
	if b.Scope != "" || b.ProfileID != "" {
		if b.Scope != "profile" || b.Version < 4 || len(b.Profiles) != 1 || b.Profiles[0].ID.IsZero() ||
			b.ProfileID != b.Profiles[0].ID.Hex() || b.Settings.ID != b.Profiles[0].ID {
			return nil, errors.New("los datos de la copia no coinciden con el perfil indicado")
		}
	}
	groups := make(map[string][]any, len(backupCollections))
	for _, name := range backupCollections {
		groups[name] = nil
	}
	profiles := map[string]bool{}
	defaultID := ""
	for i := range b.Profiles {
		p := &b.Profiles[i]
		if err := validateSettings((*domain.Settings)(p)); err != nil {
			return nil, fmt.Errorf("perfil %d: %w", i+1, err)
		}
		if p.ID.IsZero() && b.Version == 5 {
			return nil, errors.New("falta el identificador de un perfil")
		}
		if p.ID.IsZero() {
			p.ID = primitive.NewObjectID()
		}
		if profiles[p.ID.Hex()] {
			return nil, errors.New("perfil duplicado en la copia")
		}
		profiles[p.ID.Hex()] = true
		if p.IsDefault {
			defaultID = p.ID.Hex()
		}
		groups["profiles"] = append(groups["profiles"], p)
	}
	for _, event := range b.AccountingEvents {
		if !profiles[event.ProfileID] {
			return nil, errors.New("el historial contable pertenece a otro perfil")
		}
		groups[accountingCollection] = append(groups[accountingCollection], event)
	}
	if err := accounting.ValidateHistory(b.AccountingEvents); err != nil {
		return nil, err
	}
	if defaultID == "" && b.Scope == "" {
		defaultID = b.Profiles[0].ID.Hex()
		b.Profiles[0].IsDefault = true
	}
	add := func(name string, id *primitive.ObjectID, profile *string, v any, err error) error {
		if err != nil {
			return fmt.Errorf("%s #%d: %w", name, len(groups[name])+1, err)
		}
		if b.Scope == "profile" && (*profile != b.ProfileID || id.IsZero()) {
			return fmt.Errorf("identificador o perfil no válido en %s", name)
		}
		if id.IsZero() {
			*id = primitive.NewObjectID()
		}
		if *profile == "" {
			*profile = defaultID
		}
		if !profiles[*profile] {
			return fmt.Errorf("perfil desconocido en %s", name)
		}
		groups[name] = append(groups[name], v)
		return nil
	}
	for i := range b.Clients {
		v := &b.Clients[i]
		if err := add("clients", &v.ID, &v.ProfileID, v, validateClient(v)); err != nil {
			return nil, err
		}
	}
	for i := range b.Contacts {
		v := &b.Contacts[i]
		if err := add("contacts", &v.ID, &v.ProfileID, v, validateContact(v)); err != nil {
			return nil, err
		}
	}
	for i := range b.Budgets {
		v := &b.Budgets[i]
		if b.Scope == "profile" && v.Emitter.ProfileID != "" && v.Emitter.ProfileID != b.ProfileID {
			return nil, errors.New("el emisor de un presupuesto pertenece a otro perfil")
		}
		if err := add("budgets", &v.ID, &v.ProfileID, v, validateBudgetInput(v)); err != nil {
			return nil, err
		}
	}
	for i := range b.Schedules {
		v := &b.Schedules[i]
		if err := add("invoice_schedules", &v.ID, &v.ProfileID, v, validateInvoiceSchedule(v)); err != nil {
			return nil, err
		}
	}
	assets := map[string]*domain.BackupAsset{}
	for i := range b.Assets {
		a := &b.Assets[i]
		if a.Kind == "logo" {
			if err := validateProfileLogo(b, a); err != nil {
				return nil, err
			}
		} else if err := validateAsset(a); err != nil {
			return nil, err
		}
		key := a.Kind + ":" + a.Reference
		if assets[key] != nil {
			return nil, errors.New("adjunto duplicado")
		}
		assets[key] = a
	}
	delete(assets, "logo:"+b.ProfileID)
	for i := range b.Invoices {
		v := &b.Invoices[i]
		if b.Scope == "profile" && v.Emitter.ProfileID != "" && v.Emitter.ProfileID != b.ProfileID {
			return nil, errors.New("el emisor de una factura pertenece a otro perfil")
		}
		v.Status = storedInvoiceStatus(v.Status)
		if err := add("invoices", &v.ID, &v.ProfileID, v, validateInvoiceInput(v)); err != nil {
			return nil, fmt.Errorf("factura %s: %w", v.Number, err)
		}
		key := "pdf:" + v.ID.Hex()
		v.OriginalPDF = assets[key]
		delete(assets, key)
		v.NeedsPDF = v.OriginalPDF == nil
		if v.PDFFilename != "invoice_"+v.ID.Hex()+".pdf" {
			v.PDFFilename = ""
		}
	}
	for _, c := range b.Counters {
		parts := strings.SplitN(c.ID, ":", 3)
		if len(parts) != 3 || parts[0] != "invoices" || !profiles[parts[1]] || c.Value < 0 || c.Value > 1e15 {
			return nil, errors.New("contador de facturas no válido")
		}
		groups["counters"] = append(groups["counters"], c)
	}
	for name, rows := range map[string][]json.RawMessage{"expenses": b.Expenses, "bank_movements": b.BankMovements} {
		for i, raw := range rows {
			r, err := ParseRecord(raw, name)
			if err != nil {
				return nil, fmt.Errorf("%s #%d: %w", name, i+1, err)
			}
			if !profiles[r.ProfileID] {
				return nil, fmt.Errorf("perfil desconocido en %s", name)
			}
			if name == "expenses" {
				key := "expense:" + r.ID
				if asset := assets[key]; asset != nil {
					r.SetReceipt(asset, false)
				}
				delete(assets, key)
			}
			groups[name] = append(groups[name], r)
		}
	}
	if len(assets) > 0 {
		return nil, errors.New("adjuntos sin registro asociado o de tipo desconocido")
	}
	if err := checkHistorySources(b, groups); err != nil {
		return nil, err
	}
	return groups, nil
}

// A backup cannot change the local default or claim another profile's
// key, including legacy keys from older installations.
func restoreProfileIdentity(incoming *domain.Profile, current []domain.Profile) error {
	for _, profile := range current {
		if profile.ID == incoming.ID {
			if profile.Type != incoming.Type {
				return errors.New("el tipo del perfil no coincide con el de la copia")
			}
			incoming.Key = profile.Key
			incoming.IsDefault = profile.IsDefault
			return nil
		}
	}
	incoming.Key = "profile-" + incoming.ID.Hex()
	incoming.IsDefault = len(current) == 0
	for _, profile := range current {
		if profile.Key == incoming.Key {
			return errors.New("la clave del perfil está en uso")
		}
	}
	return nil
}

// The HTTP layer serializes backup/restore with API requests. Check continuity
// against the live database before staging and keep the original collections
// until every replacement and its indexes have been installed.
func (s *SettingsService) ImportBackup(ctx context.Context, b *domain.BackupData) (err error) {
	groups, err := prepareBackup(b)
	if err != nil {
		return err
	}
	if b.Scope == "profile" {
		current, err := s.profileRepo.GetAll(ctx)
		if err != nil {
			return err
		}
		if err := restoreProfileIdentity(&b.Profiles[0], current); err != nil {
			return err
		}
	}
	db := s.db
	if err := checkBackupContinuity(ctx, db, b); err != nil {
		return err
	}
	journal, err := beginRestore(ctx, db)
	if err != nil {
		return err
	}
	var createdLogo string
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		committed, recoveryErr := finishRestore(cleanup, db)
		if recoveryErr != nil {
			restoreBlocked.Store(true)
			err = errors.Join(err, fmt.Errorf("reinicia Facturamas para completar la recuperación: %w", recoveryErr))
		} else if committed {
			// A lost acknowledgement after a durable commit is still a success.
			err = nil
		} else if createdLogo != "" {
			err = errors.Join(err, os.Remove(createdLogo))
		}
	}()
	for _, name := range backupCollections {
		target := journal.staged(name)
		if err = db.CreateCollection(ctx, target); err != nil {
			return err
		}
		if b.Scope == "profile" && journal.Original[name] {
			// Keep all other profiles as raw BSON, including unknown fields and
			// embedded PDFs. A conflicting _id fails in staging before commit.
			cursor, copyErr := db.Collection(name).Aggregate(ctx, bson.A{
				bson.M{"$match": bson.M{"$nor": bson.A{backupFilter(b, name)}}},
				bson.M{"$out": target},
			})
			if copyErr != nil {
				return fmt.Errorf("no se pudo conservar %s: %w", name, copyErr)
			}
			if err = cursor.Close(ctx); err != nil {
				return err
			}
		}
		if rows := groups[name]; len(rows) > 0 {
			if _, err = db.Collection(target).InsertMany(ctx, rows); err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
		}
		if name == accountingCollection {
			if err := accounting.EnsureIndexes(ctx, db.Collection(target)); err != nil {
				return err
			}
		}
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	if createdLogo, err = s.restoreProfileLogo(b); err != nil {
		return err
	}
	commit, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	return journal.install(commit, db)
}
