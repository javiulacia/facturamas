package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"time"

	"facturamas-api/internal/accounting"
	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
)

func SyncAccounting(ctx context.Context, db *mongo.Database, pid string) error {
	enabled, err := accounting.Enabled(ctx, db, pid)
	if err != nil || !enabled {
		return err
	}
	b, err := accounting.Read(ctx, db, pid)
	if err != nil {
		return err
	}
	sources, err := services.LoadAccountingSources(ctx, db, pid)
	if err != nil {
		return err
	}
	return b.Sync(ctx, db, sources)
}
func ResumeAccounting(ctx context.Context, db *mongo.Database) {
	profiles, err := db.Collection(accounting.Collection).Distinct(ctx, "profileId", bson.M{})
	if err != nil {
		log.Print("No se pudieron comprobar las operaciones contables pendientes.")
		return
	}
	for _, pid := range profiles {
		if id, ok := pid.(string); ok && SyncAccounting(ctx, db, id) != nil {
			log.Print("Hay operaciones pendientes de revisión en Contabilidad.")
		}
	}
}

// Router middleware serializes this with source mutations and restoration.
func RegisterAccounting(api *gin.RouterGroup, db *mongo.Database) {
	handler := func(c *gin.Context) {
		ctx := c.Request.Context()
		pid := c.GetHeader(profileHeader)
		sources, err := services.LoadAccountingSources(ctx, db, pid)
		if err != nil {
			c.JSON(400, gin.H{"error": "Selecciona un perfil válido con documentos accesibles."})
			return
		}
		b, err := accounting.Read(ctx, db, pid)
		if err != nil {
			c.JSON(500, gin.H{"error": "No se pudo reconstruir el Diario. Conserva los datos y revisa la última copia."})
			return
		}
		c.Header("Cache-Control", "no-store")
		if c.Request.Method == http.MethodPost {
			var cmd accounting.Command
			d := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 4<<20))
			d.DisallowUnknownFields()
			if d.Decode(&cmd) != nil || d.Decode(new(any)) != io.EOF {
				c.JSON(400, gin.H{"error": "Operación contable no válida."})
				return
			}
			if err = b.Append(ctx, db, cmd, sources); err != nil {
				status := 422
				if errors.Is(err, accounting.ErrConflict) {
					status = 409
				}
				c.JSON(status, gin.H{"error": err.Error()})
				return
			}
			if err = b.Sync(ctx, db, sources); err != nil {
				c.JSON(503, gin.H{"error": "Operación registrada. Queda pendiente la sincronización de facturas. Actualiza la vista y revisa el Diario."})
				return
			}
		}
		v := b.View(sources)
		if c.FullPath() == "/api/accounting/export" {
			from, to := c.Query("from"), c.Query("to")
			_, x := time.Parse(time.DateOnly, from)
			_, y := time.Parse(time.DateOnly, to)
			if b.Config == nil || x != nil || y != nil || to < from {
				c.JSON(400, gin.H{"error": "Activa los libros y elige un intervalo de fechas válido."})
				return
			}
			buf, err := accounting.Workbook(v, from, to)
			if err != nil {
				c.JSON(422, gin.H{"error": "No se pudieron exportar los libros. Revisa las fechas y el número de filas."})
				return
			}
			c.Header("Content-Disposition", "attachment; filename=Facturamas-"+from+"-"+to+".xlsx")
			c.Data(200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buf)
			return
		}
		c.JSON(200, v)
	}
	api.GET("/accounting", handler)
	api.POST("/accounting", handler)
	api.GET("/accounting/export", handler)
}
