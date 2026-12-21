package repositories

import (
	"context"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"

	"facturamas-api/internal/accounting"
	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type MongoInvoiceRepository struct {
	collection *mongo.Collection
}

func NewMongoInvoiceRepository(db *mongo.Database) *MongoInvoiceRepository {
	return &MongoInvoiceRepository{
		collection: db.Collection("invoices"),
	}
}

func (r *MongoInvoiceRepository) AccountingEnabled(ctx context.Context, profileID string) (bool, error) {
	return accounting.Enabled(ctx, r.collection.Database(), profileID)
}

func (r *MongoInvoiceRepository) Create(ctx context.Context, invoice *domain.Invoice) error {
	if invoice.ID.IsZero() {
		invoice.ID = primitive.NewObjectID()
	}
	invoice.Revision = 1
	invoice.CreatedAt = time.Now().UTC().Truncate(time.Millisecond)
	invoice.UpdatedAt = invoice.CreatedAt

	_, err := r.collection.InsertOne(ctx, invoice)
	return err
}

func (r *MongoInvoiceRepository) GetByID(ctx context.Context, profileID string, id string) (*domain.Invoice, error) {
	objectID, err := primitive.ObjectIDFromHex(id)
	if err != nil {
		return nil, err
	}

	result := &domain.Invoice{}
	filter := bson.M{"_id": objectID, "profileId": profileID}
	err = r.collection.FindOne(ctx, filter).Decode(result)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, domain.ErrInvoiceNotFound
		}
		return nil, err
	}
	return result, nil
}

// Skip potentially large attachments in the dashboard and invoice list.
// Backup exports still use GetAll and carry the full original PDF.
func (r *MongoInvoiceRepository) ListWithoutPDF(ctx context.Context, profileID string) ([]domain.Invoice, error) {
	return r.findInvoices(ctx, bson.M{"profileId": profileID}, options.Find().SetProjection(bson.M{"originalPDF": 0}))
}

// Only read the columns needed for reporting. New invoice fields are excluded
// by default, as are contact details, line descriptions and attachments.
func (r *MongoInvoiceRepository) ListForReport(ctx context.Context, profileID string) ([]domain.Invoice, error) {
	return r.findInvoices(ctx, bson.M{"profileId": profileID}, options.Find().SetProjection(bson.M{
		"profileId": 1, "number": 1, "issueDate": 1, "dueDate": 1, "status": 1,
		"client.id": 1, "client.name": 1, "client.taxId": 1, "currency": 1, "grandTotal": 1,
		"subtotal": 1, "vatAmount": 1, "withholdingAmount": 1,
	}).SetSort(bson.D{{Key: "issueDate", Value: -1}, {Key: "_id", Value: -1}}))
}

// ListForHistory excludes drafts at the database and never loads notes,
// attachments, addresses, contact details or tax breakdowns. The issuer ID
// is only needed to validate a historical snapshot in the service.
func (r *MongoInvoiceRepository) ListForHistory(ctx context.Context, profileID string) ([]domain.Invoice, error) {
	id, err := primitive.ObjectIDFromHex(profileID)
	if err != nil || id.IsZero() || id.Hex() != profileID {
		return nil, domain.ErrProfileNotFound
	}
	filter := bson.M{
		"profileId": profileID,
		"status":    bson.M{"$in": bson.A{domain.InvoiceIssued, domain.InvoicePaid}},
	}
	return r.findInvoices(ctx, filter, options.Find().SetProjection(bson.M{
		"profileId": 1, "emitter.profileId": 1, "number": 1, "issueDate": 1, "status": 1,
		"client.id": 1, "client.name": 1, "client.taxId": 1, "currency": 1, "billingUnit": 1,
		"lines.description": 1, "lines.quantity": 1, "lines.unitPrice": 1,
	}).SetSort(bson.D{{Key: "issueDate", Value: -1}, {Key: "_id", Value: -1}}))
}

func (r *MongoInvoiceRepository) GetAll(ctx context.Context, profileID string) ([]domain.Invoice, error) {
	filter := bson.M{}
	if profileID != "" {
		filter["profileId"] = profileID
	}

	return r.findInvoices(ctx, filter)
}

func (r *MongoInvoiceRepository) findInvoices(ctx context.Context, filter bson.M, opts ...*options.FindOptions) ([]domain.Invoice, error) {
	cursor, err := r.collection.Find(ctx, filter, opts...)
	if err != nil {
		return nil, err
	}
	defer cursor.Close(ctx)

	var invoices []domain.Invoice
	if err = cursor.All(ctx, &invoices); err != nil {
		return nil, err
	}

	if invoices == nil {
		invoices = []domain.Invoice{}
	}

	return invoices, nil
}

// ReserveSequence atomically advances a single profile/series counter. Older
// imports can have no counter, a stale one, or gaps in the issued numbers.
func (r *MongoInvoiceRepository) ReserveSequence(ctx context.Context, profileID, series string) (int64, error) {
	id, err := primitive.ObjectIDFromHex(profileID)
	if err != nil || id.IsZero() || series == "" {
		return 0, errors.New("perfil o serie no válidos")
	}

	var last struct {
		Sequence int64 `bson:"sequence"`
	}
	err = r.collection.FindOne(ctx, bson.M{"profileId": profileID, "series": series},
		options.FindOne().SetProjection(bson.M{"sequence": 1, "_id": 0}).SetSort(bson.D{{Key: "sequence", Value: -1}})).Decode(&last)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return 0, err
	}

	// Some restored invoices only have their printed number. Match that
	// number even when series or sequence is missing, and order the numeric
	// suffix so that 100000 follows 99999. Never rewrite historical invoices.
	prefix := series + "-"
	var printed struct {
		Number string `bson:"number"`
	}
	filter := bson.M{"profileId": profileID, "number": primitive.Regex{Pattern: "^" + regexp.QuoteMeta(prefix) + `[0-9]+\z`}}
	opts := options.FindOne().SetProjection(bson.M{"number": 1, "_id": 0}).
		SetSort(bson.D{{Key: "number", Value: -1}}).
		SetCollation(&options.Collation{Locale: "en", NumericOrdering: true})
	err = r.collection.FindOne(ctx, filter, opts).Decode(&printed)
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return 0, err
	}
	if err == nil {
		sequence, err := strconv.ParseInt(strings.TrimPrefix(printed.Number, prefix), 10, 64)
		// Imported suffixes must not push the counter past the maximum
		// accepted by backup validation on the very next export.
		if err != nil || sequence >= 1e15 {
			return 0, errors.New("el número de factura de la serie es demasiado grande")
		}
		last.Sequence = max(last.Sequence, sequence)
	}

	// Avoid a read/modify/write race even on the first insert. Only the
	// counter document is updated; no transactions or replica set required.
	high := bson.M{"$max": bson.A{"$value", max(last.Sequence, 0)}}
	update := mongo.Pipeline{{{Key: "$set", Value: bson.M{"value": bson.M{"$add": bson.A{high, int64(1)}}}}}}
	var counter domain.Counter
	err = r.collection.Database().Collection("counters").FindOneAndUpdate(ctx,
		bson.M{"_id": "invoices:" + profileID + ":" + series}, update,
		options.FindOneAndUpdate().SetUpsert(true).SetReturnDocument(options.After)).Decode(&counter)
	return counter.Value, err
}

func (r *MongoInvoiceRepository) UpdateStatus(ctx context.Context, profileID, id string, status domain.InvoiceStatus) error {
	oid, err := primitive.ObjectIDFromHex(id)
	if err != nil {
		return err
	}
	result, err := r.collection.UpdateOne(ctx, bson.M{"_id": oid, "profileId": profileID}, bson.M{
		"$set": bson.M{"status": status, "updatedAt": time.Now().UTC()},
		"$inc": bson.M{"revision": int64(1)},
	})
	if err == nil && result.MatchedCount == 0 {
		return domain.ErrInvoiceNotFound
	}
	return err
}

func (r *MongoInvoiceRepository) Update(ctx context.Context, id string, invoice *domain.Invoice) error {
	objectID, err := primitive.ObjectIDFromHex(id)
	if err != nil {
		return err
	}

	// A PDF render can finish after a concurrent edit or status change. Only
	// write the snapshot back if nobody has changed the invoice meanwhile.
	filter := bson.M{"_id": objectID, "profileId": invoice.ProfileID, "revision": invoice.Revision}
	if invoice.Revision == 0 {
		filter["revision"] = bson.M{"$in": bson.A{nil, 0}}
	}
	next := *invoice
	next.Revision++
	next.UpdatedAt = time.Now().UTC().Truncate(time.Millisecond)
	result, err := r.collection.UpdateOne(ctx, filter, bson.M{"$set": &next})
	if err != nil {
		return err
	}
	if result.MatchedCount == 0 {
		return domain.ErrInvoiceConflict
	}
	*invoice = next
	return nil
}

func (r *MongoInvoiceRepository) Delete(ctx context.Context, profileID, id string) error {
	objectID, err := primitive.ObjectIDFromHex(id)
	if err != nil {
		return err
	}

	result, err := r.collection.DeleteOne(ctx, bson.M{"_id": objectID, "profileId": profileID})
	if err != nil {
		return err
	}

	if result.DeletedCount == 0 {
		return domain.ErrInvoiceNotFound
	}

	return nil
}

func (r *MongoInvoiceRepository) DeleteAll(ctx context.Context, profileID string) error {
	if _, err := primitive.ObjectIDFromHex(profileID); err != nil {
		return err
	}
	if enabled, err := r.AccountingEnabled(ctx, profileID); err != nil {
		return err
	} else if enabled {
		return errors.New("No se pueden reiniciar las facturas ni su numeración mientras la contabilidad esté activa.")
	}
	if _, err := r.collection.DeleteMany(ctx, bson.M{"profileId": profileID}); err != nil {
		return err
	}
	counters := bson.M{"_id": primitive.Regex{Pattern: "^invoices:" + profileID + ":"}}
	_, err := r.collection.Database().Collection("counters").DeleteMany(ctx, counters)
	return err
}
