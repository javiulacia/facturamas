package accounting

import (
	"context"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"slices"
)

// After interruption the persisted invoices and the append-only journal are
// sufficient to resume. Never infer a payment from the old paid flag.
func (b *Book) Sync(ctx context.Context, db *mongo.Database, s Sources) error {
	if b.Config == nil {
		return nil
	}
	if b.Config.Auto {
		for _, src := range b.View(s).Pending {
			if src.Kind != "sale" || src.Currency != "EUR" || src.Issue != "" || src.Paid || src.TaxID == "" || b.ever["sale:"+src.ID] || slices.Contains(b.Closed, quarter(src.Date)) || b.vat[quarter(src.Date)] {
				continue
			}
			eligible := len(src.Taxes) > 0
			for _, t := range src.Taxes {
				if t.Base < 0 || (t.Rate != 21 && t.Rate != 10 && t.Rate != 4) {
					eligible = false
				}
			}
			if !eligible {
				continue
			}
			c := Command{RequestID: "auto_" + src.ID, Revision: b.Revision, Kind: "sale", Account: "705", SourceID: src.ID}
			if err := b.Append(ctx, db, c, Sources{Company: s.Company, Items: []Source{src}}); err != nil {
				return err
			}
		}
	}
	paid := map[string]bool{}
	for _, a := range b.Entries {
		if a.Kind == "sale" && !a.Reversed && !a.HistoricPaid {
			paid[a.SourceID] = a.Remaining == 0
		}
	}
	for i, src := range s.Items {
		if src.Kind != "sale" {
			continue
		}
		done, ok := paid[src.ID]
		if !ok || src.Paid == done {
			continue
		}
		id, err := primitive.ObjectIDFromHex(src.ID)
		if err != nil {
			return err
		}
		status := "issued"
		if done {
			status = "paid"
		}
		result, err := db.Collection("invoices").UpdateOne(ctx, bson.M{"_id": id, "profileId": b.profile, "status": bson.M{"$in": bson.A{"issued", "paid"}}}, bson.M{"$set": bson.M{"status": status}})
		if err != nil {
			return err
		}
		if result.MatchedCount != 1 {
			return ErrConflict
		}
		s.Items[i].Paid = done
	}
	return nil
}
