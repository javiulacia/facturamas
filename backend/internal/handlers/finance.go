package handlers

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"strings"
	"time"

	"facturamas-api/internal/accounting"
	"facturamas-api/internal/domain"
	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

func RegisterFinance(api *gin.RouterGroup, db *mongo.Database) {
	for route, name := range map[string]string{"/expenses": "expenses", "/bank-movements": "bank_movements"} {
		col := db.Collection(name)
		kind := "expense"
		if name == "bank_movements" {
			kind = "bank"
		}
		group := api.Group(route, func(c *gin.Context) {
			id, err := primitive.ObjectIDFromHex(getProfileID(c))
			if err != nil || db.Collection("profiles").FindOne(c.Request.Context(), bson.M{"_id": id}).Err() != nil {
				c.AbortWithStatusJSON(400, gin.H{"error": "Selecciona un perfil válido"})
				return
			}
			c.Next()
		})
		group.GET("", func(c *gin.Context) {
			ctx := c.Request.Context()
			cursor, err := col.Find(ctx, bson.M{"profileId": getProfileID(c)}, options.Find().SetProjection(bson.M{"asset.data": 0}))
			if err != nil {
				c.AbortWithStatus(500)
				return
			}
			defer cursor.Close(ctx)
			rows := []json.RawMessage{}
			attached := []string{}
			pending := []string{}
			types := map[string]string{}
			for cursor.Next(ctx) {
				var r services.FinanceRecord
				if err := cursor.Decode(&r); err != nil {
					c.AbortWithStatus(500)
					return
				}
				rows = append(rows, r.Payload)
				if r.Asset != nil {
					attached = append(attached, r.ID)
					types[r.ID] = r.ReceiptType()
					if r.CopyPending {
						pending = append(pending, r.ID)
					}
				}
			}
			if cursor.Err() != nil {
				c.AbortWithStatus(500)
				return
			}
			response := gin.H{"rows": rows, "attached": attached}
			if name == "expenses" {
				response["pendingCopies"] = pending
				response["attachmentTypes"] = types
			}
			c.JSON(200, response)
		})
		save := func(c *gin.Context) {
			var payload map[string]json.RawMessage
			if err := c.ShouldBindJSON(&payload); err != nil || payload == nil {
				c.AbortWithStatus(400)
				return
			}
			id := c.Param("id")
			now := time.Now().UTC().Format(time.RFC3339)
			set := func(key, value string) { payload[key], _ = json.Marshal(value) }
			if id == "" {
				id = primitive.NewObjectID().Hex()
				if name == "expenses" {
					set("createdAt", now)
				} else {
					set("importedAt", now)
				}
			}
			var receipt *domain.BackupAsset
			if input, ok := payload["attachment"]; ok {
				if name != "expenses" {
					c.AbortWithStatusJSON(400, gin.H{"error": "Solo los gastos admiten justificantes."})
					return
				}
				var err error
				receipt, err = services.NewExpenseAsset(id, input)
				if err != nil {
					c.AbortWithStatusJSON(400, gin.H{"error": err.Error()})
					return
				}
				delete(payload, "attachment")
				set("sourceFilename", receipt.Filename)
			} else if name == "expenses" && c.Param("id") != "" {
				// The receipt name belongs to the stored file, even if a partial
				// edit omits it or comes from an older tab.
				var prior services.FinanceRecord
				filter := bson.M{"profileId": getProfileID(c), "_id": id}
				projection := options.FindOne().SetProjection(bson.M{"asset.filename": 1})
				err := col.FindOne(c.Request.Context(), filter, projection).Decode(&prior)
				if errors.Is(err, mongo.ErrNoDocuments) {
					c.AbortWithStatus(404)
					return
				}
				if err != nil {
					c.AbortWithStatus(500)
					return
				}
				if prior.Asset != nil {
					set("sourceFilename", prior.Asset.Filename)
				}
			}
			if name == "expenses" {
				set("updatedAt", now)
			}
			set("id", id)
			set("profileId", getProfileID(c))
			raw, err := json.Marshal(payload)
			if err != nil {
				c.AbortWithStatus(400)
				return
			}
			if len(raw) > 4<<20 {
				c.AbortWithStatusJSON(413, gin.H{"error": "El registro supera los 4 MiB."})
				return
			}
			r, err := services.ParseRecord(raw, name)
			if err != nil {
				c.JSON(400, gin.H{"error": err.Error()})
				return
			}
			if receipt != nil {
				r.SetReceipt(receipt, true)
			}
			ctx := c.Request.Context()
			if c.Param("id") == "" {
				_, err = col.InsertOne(ctx, r)
			} else {
				fields := bson.M{"payload": r.Payload}
				if r.Asset != nil {
					fields["asset"], fields["assetType"], fields["copyPending"] = r.Asset, r.AssetType, true
				}
				var result *mongo.UpdateResult
				result, err = col.UpdateOne(ctx, bson.M{"profileId": r.ProfileID, "_id": id}, bson.M{"$set": fields})
				if err == nil && result.MatchedCount == 0 {
					c.AbortWithStatus(404)
					return
				}
			}
			if err != nil {
				c.AbortWithStatus(500)
				return
			}
			c.JSON(200, gin.H{"id": id})
		}
		group.POST("", save)
		requireUnlinked := func(c *gin.Context) {
			linked, err := accounting.Linked(c.Request.Context(), db, getProfileID(c), kind, c.Param("id"))
			if err != nil {
				c.AbortWithStatusJSON(500, gin.H{"error": "No se pudo verificar el vínculo contable. Vuelve a intentarlo."})
				return
			}
			if linked {
				c.AbortWithStatusJSON(409, gin.H{"error": "Este registro está vinculado a la contabilidad. Revisa el asiento o la conciliación antes de modificarlo."})
				return
			}
			c.Next()
		}
		group.PUT("/:id", requireUnlinked, save)
		group.DELETE("/:id", requireUnlinked, func(c *gin.Context) {
			result, err := col.DeleteOne(c.Request.Context(), bson.M{"profileId": getProfileID(c), "_id": c.Param("id")})
			if err != nil {
				c.AbortWithStatus(500)
				return
			}
			if result.DeletedCount == 0 {
				c.AbortWithStatus(404)
				return
			}
			c.Status(204)
		})
		if name == "expenses" {
			registerReceipts(group, col)
		}
	}
}

func registerReceipts(group *gin.RouterGroup, col *mongo.Collection) {
	// Keep the existing download URL for old links as well as images.
	group.GET("/:id/pdf", func(c *gin.Context) {
		var record services.FinanceRecord
		filter := bson.M{"profileId": getProfileID(c), "_id": c.Param("id")}
		if err := col.FindOne(c.Request.Context(), filter).Decode(&record); err != nil || record.Asset == nil {
			c.AbortWithStatus(404)
			return
		}
		c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": record.Asset.Filename}))
		c.Header("Content-Length", fmt.Sprint(len(record.Asset.Data)))
		c.Header("X-Facturamas-Profile-Id", record.ProfileID)
		c.Header("X-Facturamas-SHA256", strings.ToLower(record.Asset.SHA256))
		c.Data(200, record.ReceiptType(), record.Asset.Data)
	})

	// A receipt may have been replaced while the desktop was writing the
	// previous copy. Confirm exactly the bytes that reached the destination.
	group.POST("/:id/copied", func(c *gin.Context) {
		var body struct{ SHA256 string }
		if err := c.ShouldBindJSON(&body); err != nil || len(body.SHA256) != 64 {
			c.AbortWithStatus(400)
			return
		}
		if _, err := hex.DecodeString(body.SHA256); err != nil {
			c.AbortWithStatus(400)
			return
		}
		filter := bson.M{"profileId": getProfileID(c), "_id": c.Param("id"), "asset.sha256": strings.ToLower(body.SHA256)}
		result, err := col.UpdateOne(c.Request.Context(), filter, bson.M{"$unset": bson.M{"copyPending": ""}})
		if err != nil {
			c.AbortWithStatus(500)
			return
		}
		if result.MatchedCount == 0 {
			c.AbortWithStatusJSON(409, gin.H{"error": "El justificante ha cambiado. Actualiza la lista de gastos."})
			return
		}
		c.Header("X-Facturamas-Profile-Id", getProfileID(c))
		c.Status(204)
	})
}
