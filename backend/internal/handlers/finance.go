package handlers

import (
	"encoding/json"
	"fmt"
	"mime"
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
			for cursor.Next(ctx) {
				var r services.FinanceRecord
				if err := cursor.Decode(&r); err != nil {
					c.AbortWithStatus(500)
					return
				}
				rows = append(rows, r.Payload)
				if r.Asset != nil {
					attached = append(attached, r.ID)
				}
			}
			if cursor.Err() != nil {
				c.AbortWithStatus(500)
				return
			}
			c.JSON(200, gin.H{"rows": rows, "attached": attached})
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
			r, err := services.ParseRecord(raw, name)
			if err != nil {
				c.JSON(400, gin.H{"error": err.Error()})
				return
			}
			ctx := c.Request.Context()
			if c.Param("id") == "" {
				_, err = col.InsertOne(ctx, r)
			} else {
				var result *mongo.UpdateResult
				result, err = col.UpdateOne(ctx, bson.M{"profileId": r.ProfileID, "_id": id}, bson.M{"$set": bson.M{"payload": r.Payload}})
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
			group.GET("/:id/pdf", func(c *gin.Context) {
				var record struct {
					Asset *domain.BackupAsset `bson:"asset"`
				}
				if err := col.FindOne(c.Request.Context(), bson.M{"profileId": getProfileID(c), "_id": c.Param("id")}).Decode(&record); err != nil || record.Asset == nil {
					c.AbortWithStatus(404)
					return
				}
				c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": record.Asset.Filename}))
				c.Header("Content-Length", fmt.Sprint(len(record.Asset.Data)))
				c.Data(200, "application/pdf", record.Asset.Data)
			})
		}
	}
}
