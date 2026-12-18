package repositories

import (
	"context"
	"errors"
	"time"

	"facturamas-api/internal/domain"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type MongoProfileRepository struct {
	collection *mongo.Collection
}

func NewMongoProfileRepository(db *mongo.Database) *MongoProfileRepository {
	return &MongoProfileRepository{
		collection: db.Collection("profiles"),
	}
}

func (r *MongoProfileRepository) Create(ctx context.Context, profile *domain.Profile) error {
	_, err := r.collection.InsertOne(ctx, profile)
	return err
}

func (r *MongoProfileRepository) GetDefault(ctx context.Context) (*domain.Profile, error) {
	profile := &domain.Profile{}
	err := r.collection.FindOne(
		ctx,
		bson.M{},
		options.FindOne().SetSort(bson.D{{Key: "isDefault", Value: -1}, {Key: "createdAt", Value: 1}}),
	).Decode(profile)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, domain.ErrProfileNotFound
		}
		return nil, err
	}
	return profile, nil
}

func (r *MongoProfileRepository) GetByID(ctx context.Context, id string) (*domain.Profile, error) {
	objectID, err := primitive.ObjectIDFromHex(id)
	if err != nil {
		return nil, err
	}

	profile := &domain.Profile{}
	err = r.collection.FindOne(ctx, bson.M{"_id": objectID}).Decode(profile)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, domain.ErrProfileNotFound
		}
		return nil, err
	}

	return profile, nil
}

func (r *MongoProfileRepository) GetAll(ctx context.Context) ([]domain.Profile, error) {
	cursor, err := r.collection.Find(
		ctx,
		bson.M{},
		options.Find().SetSort(bson.D{{Key: "isDefault", Value: -1}, {Key: "createdAt", Value: 1}}),
	)
	if err != nil {
		return nil, err
	}
	defer cursor.Close(ctx)

	var profiles []domain.Profile
	if err := cursor.All(ctx, &profiles); err != nil {
		return nil, err
	}
	if profiles == nil {
		profiles = []domain.Profile{}
	}

	return profiles, nil
}

func (r *MongoProfileRepository) Update(ctx context.Context, id string, profile *domain.Profile) error {
	objectID, err := primitive.ObjectIDFromHex(id)
	if err != nil {
		return err
	}

	profile.UpdatedAt = time.Now()
	if profile.CreatedAt.IsZero() {
		profile.CreatedAt = profile.UpdatedAt
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"_id": objectID}, bson.M{"$set": profile})
	if err == nil && result.MatchedCount == 0 {
		return domain.ErrProfileNotFound
	}
	return err
}

// AdvanceSequence updates only the legacy profile mirror. The counters collection
// is authoritative and concurrent billing must never overwrite profile edits.
func (r *MongoProfileRepository) AdvanceSequence(ctx context.Context, profileID, series string, sequence int64) error {
	id, err := primitive.ObjectIDFromHex(profileID)
	if err != nil {
		return err
	}
	_, err = r.collection.UpdateOne(ctx, bson.M{"_id": id, "defaultSeries": series}, bson.M{"$max": bson.M{"sequenceCounter": sequence}})
	return err
}
