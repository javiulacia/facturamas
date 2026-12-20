package accounting

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const Collection = "accounting_events"

var requestPattern = regexp.MustCompile("^[A-Za-z0-9_-]{1,100}$")
var ErrConflict = errors.New("La contabilidad ha cambiado. Actualiza la vista antes de continuar.")

type event struct {
	Version int       `json:"version"`
	At      time.Time `json:"at"`
	Command Command   `json:"command"`
	Source  *Source   `json:"source,omitempty"`
	Company bool      `json:"company"`
}

func NewRecord(profileID string, cmd Command, source *Source, company bool) (EventRecord, error) {
	if profileID == "" || !requestPattern.MatchString(cmd.RequestID) || cmd.Revision < 0 {
		return EventRecord{}, errors.New("Falta identificar la operación o el perfil.")
	}
	data, err := json.Marshal(event{1, time.Now().UTC(), cmd, source, company})
	if len(data) > 4<<20 {
		return EventRecord{}, errors.New("Operación demasiado grande.")
	}
	return EventRecord{ID: profileID + ":" + cmd.RequestID, ProfileID: profileID, Sequence: cmd.Revision + 1, Payload: data}, err
}

func EnsureIndexes(ctx context.Context, col *mongo.Collection) error {
	_, err := col.Indexes().CreateOne(ctx, mongo.IndexModel{Keys: bson.D{{Key: "profileId", Value: 1}, {Key: "sequence", Value: 1}}, Options: options.Index().SetUnique(true)})
	return err
}
func Enabled(ctx context.Context, db *mongo.Database, pid string) (bool, error) {
	err := db.Collection(Collection).FindOne(ctx, bson.M{"profileId": pid}, options.FindOne().SetProjection(bson.M{"_id": 1})).Err()
	if errors.Is(err, mongo.ErrNoDocuments) {
		return false, nil
	}
	return err == nil, err
}

func Linked(ctx context.Context, db *mongo.Database, pid, kind, id string) (bool, error) {
	b, err := Read(ctx, db, pid)
	if err != nil {
		return false, err
	}
	return b.ever[kind+":"+id], nil
}
func Read(ctx context.Context, db *mongo.Database, pid string) (*Book, error) {
	cur, err := db.Collection(Collection).Find(ctx, bson.M{"profileId": pid}, options.Find().SetSort(bson.D{{Key: "sequence", Value: 1}}))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)
	b := NewBook(pid)
	for cur.Next(ctx) {
		var r EventRecord
		if err := cur.Decode(&r); err != nil {
			return nil, err
		}
		if err := b.Apply(r); err != nil {
			return nil, err
		}
	}
	return b, cur.Err()
}

func ValidateHistory(rows []EventRecord) error {
	ordered := append([]EventRecord{}, rows...)
	sort.Slice(ordered, func(i, j int) bool {
		if ordered[i].ProfileID != ordered[j].ProfileID {
			return ordered[i].ProfileID < ordered[j].ProfileID
		}
		return ordered[i].Sequence < ordered[j].Sequence
	})
	var b *Book
	for _, r := range ordered {
		if b == nil || b.profile != r.ProfileID {
			b = NewBook(r.ProfileID)
		}
		if err := b.Apply(r); err != nil {
			return fmt.Errorf("historial contable no válido en operación %d: %w", r.Sequence, err)
		}
	}
	return nil
}

// Apply replays exactly the fiscal inputs captured at posting time. Never reuse
// an in-memory book after an error: durable state is only the inserted record.
func (b *Book) Apply(r EventRecord) error {
	var e event
	d := json.NewDecoder(bytes.NewReader(r.Payload))
	d.DisallowUnknownFields()
	if d.Decode(&e) != nil || d.Decode(new(any)) != io.EOF || e.Version != 1 || e.At.IsZero() || r.ProfileID == "" || r.ProfileID != b.profile || r.Sequence != b.Revision+1 || r.ID != b.profile+":"+e.Command.RequestID || !requestPattern.MatchString(e.Command.RequestID) || e.Command.Revision != b.Revision {
		return errors.New("Evento contable incompleto o fuera de secuencia.")
	}
	if _, ok := b.seen[e.Command.RequestID]; ok || strings.HasPrefix(e.Command.RequestID, "yr_") {
		return ErrConflict
	}
	if err := b.post(e); err != nil {
		return err
	}
	b.seen[e.Command.RequestID] = e.Command
	b.Revision++
	return nil
}

func (b *Book) Append(ctx context.Context, db *mongo.Database, c Command, s Sources) error {
	if old, ok := b.seen[c.RequestID]; ok {
		if reflect.DeepEqual(old, c) {
			return nil
		}
		return ErrConflict
	}
	if c.Revision != b.Revision {
		return ErrConflict
	}
	var src *Source
	kind, id := sourceKey(c)
	if kind != "" {
		for _, row := range s.Items {
			if row.Kind == kind && row.ID == id {
				found := row
				src = &found
				break
			}
		}
		if src == nil {
			return errors.New("El documento de origen no existe en el perfil activo.")
		}
	}
	if c.Kind == "yearEnd" {
		for _, p := range b.View(s).Pending {
			if !validDate(p.Date) || p.Date <= c.Date {
				return errors.New("Hay operaciones pendientes antes del cierre.")
			}
		}
	}
	if c.Kind == "close" || c.Kind == "vat" {
		for _, p := range b.View(s).Pending {
			if !validDate(p.Date) || quarter(p.Date) == c.Period {
				return errors.New("Revisa los documentos y movimientos pendientes antes de liquidar o cerrar.")
			}
		}
	}
	r, err := NewRecord(b.profile, c, src, s.Company)
	if err != nil {
		return err
	}
	if err = b.Apply(r); err != nil {
		return err
	}
	_, err = db.Collection(Collection).InsertOne(ctx, r)
	if mongo.IsDuplicateKeyError(err) {
		return ErrConflict
	}
	if err != nil {
		return errors.New("No se pudo confirmar la operación. Actualiza la vista para comprobar el resultado.")
	}
	return nil
}
