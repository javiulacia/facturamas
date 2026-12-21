package main

import (
	"context"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/joho/godotenv"

	"facturamas-api/internal/accounting"
	"facturamas-api/internal/config"
	"facturamas-api/internal/handlers"
	"facturamas-api/internal/middleware"
	"facturamas-api/internal/repositories"
	"facturamas-api/internal/services"
)

func main() {
	// A lock may arrive while startup is still generating scheduled invoices.
	macDesktop := runtime.GOOS == "darwin" && os.Getenv("FACTURAMAS_MAC_DESKTOP") == "1"
	shutdown, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if !macDesktop {
		_ = godotenv.Load()
	}
	cfg := config.NewConfig()
	token := os.Getenv("FACTURAMAS_MAC_TOKEN")
	if macDesktop && (cfg.ServerHost != "127.0.0.1" || len(token) < 32) {
		log.Fatal("Falta la sesión local de Facturamas")
	}

	// Initialize MongoDB
	db, err := config.NewMongoDB(cfg)
	if err != nil {
		log.Fatalf("Failed to connect to MongoDB: %v", err)
	}

	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := db.Client().Disconnect(ctx); err != nil {
			log.Print("No se pudo cerrar la conexión a la base de datos.")
		}
	}()

	if err := services.RecoverRestore(shutdown, db); err != nil {
		log.Fatal("No se pudo recuperar una restauración interrumpida. Conserva la carpeta de datos.")
	}
	if err := accounting.EnsureIndexes(shutdown, db.Collection(accounting.Collection)); err != nil {
		log.Fatal("No se pudo preparar el Diario contable.")
	}

	// Initialize repositories
	invoiceRepo := repositories.NewMongoInvoiceRepository(db)
	budgetRepo := repositories.NewMongoBudgetRepository(db)
	scheduleRepo := repositories.NewMongoInvoiceScheduleRepository(db)
	profileRepo := repositories.NewMongoProfileRepository(db)
	clientRepo := repositories.NewMongoClientRepository(db)
	contactRepo := repositories.NewMongoContactRepository(db)

	// Initialize services
	profileService := services.NewProfileService(profileRepo)
	logoAssetService := services.NewLogoAssetService(cfg.LogoDir)
	pdfService := services.NewPDFService(cfg.PDFDir, cfg.LogoDir)
	invoiceService := services.NewInvoiceService(invoiceRepo, profileRepo, profileService, pdfService, invoiceRepo.AccountingEnabled)
	budgetService := services.NewBudgetService(budgetRepo, profileService, invoiceService)
	invoiceScheduleService := services.NewInvoiceScheduleService(scheduleRepo, profileService, invoiceService)
	settingsService := services.NewSettingsService(profileService, profileRepo, invoiceRepo, budgetRepo, clientRepo, contactRepo, logoAssetService, db, cfg.PDFDir)
	clientService := services.NewClientService(clientRepo, profileService)
	contactService := services.NewContactService(contactRepo, profileService)
	if err := invoiceScheduleService.GenerateDueInvoices(context.Background()); err != nil {
		log.Print("No se pudieron procesar todas las facturas programadas. Se reintentará al listar las facturas del perfil.")
	}

	handlers.ResumeAccounting(shutdown, db)

	// Initialize handlers
	invoiceHandler := handlers.NewInvoiceHandler(invoiceService, invoiceScheduleService)
	budgetHandler := handlers.NewBudgetHandler(budgetService)
	invoiceScheduleHandler := handlers.NewInvoiceScheduleHandler(invoiceScheduleService)
	settingsHandler := handlers.NewSettingsHandler(settingsService)
	profileHandler := handlers.NewProfileHandler(profileService)
	clientHandler := handlers.NewClientHandler(clientService)
	contactHandler := handlers.NewContactHandler(contactService)
	logoAssetHandler := handlers.NewLogoAssetHandler(logoAssetService)

	// Create Gin router
	gin.SetMode(gin.ReleaseMode)
	router := gin.New()
	// Do not log request headers, tokens, invoice IDs or query parameters.
	router.Use(gin.CustomRecoveryWithWriter(io.Discard, func(c *gin.Context, _ any) {
		log.Printf("Error interno en %s %s", c.Request.Method, c.FullPath())
		c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "Error interno de Facturamas."})
	}))
	router.Use(middleware.CORS())

	// Health check
	router.GET("/health", func(c *gin.Context) {
		if macDesktop {
			c.Header("X-Facturamas-Instance", os.Getenv("FACTURAMAS_MAC_INSTANCE"))
		}
		c.JSON(200, gin.H{"status": "OK"})
	})

	if macDesktop {
		router.Use(middleware.DesktopSession(token))
	}
	router.Use(middleware.RequestLimits())
	var requests sync.RWMutex
	router.Use(func(c *gin.Context) {
		path := c.FullPath()
		if macDesktop && (path == "/api/settings/backup" || path == "/api/expenses/:id/pdf" || path == "/api/expenses/:id/copied") {
			c.Header("X-Facturamas-Instance", os.Getenv("FACTURAMAS_MAC_INSTANCE"))
		}
		write := c.Request.Method != http.MethodGet || path == "/api/settings/backup"
		if write {
			requests.Lock()
			defer requests.Unlock()
		} else {
			requests.RLock()
			defer requests.RUnlock()
		}
		if services.RestoreNeedsRecovery() {
			c.AbortWithStatusJSON(503, gin.H{"error": "Reinicia Facturamas para recuperar la restauración interrumpida."})
			return
		}
		c.Next()
		if write && c.Writer.Status() < 300 {
			if path == "/api/settings/import-backup" {
				handlers.ResumeAccounting(shutdown, db)
			} else if strings.HasPrefix(path, "/api/invoices") || strings.HasPrefix(path, "/api/invoice-schedules") || strings.HasSuffix(path, "/convert-to-invoice") {
				pid := c.GetHeader("X-Profile-Id")
				if pid == "" {
					pid = c.Query("profileId")
				}
				if pid != "" && handlers.SyncAccounting(shutdown, db, pid) != nil {
					log.Print("Revisa las facturas pendientes en Contabilidad.")
				}
			}
		}
	})
	api := router.Group("/api")
	handlers.RegisterFinance(api, db)
	handlers.RegisterAccounting(api, db)
	{
		api.GET("/profiles", profileHandler.ListProfiles)
		api.POST("/profiles", profileHandler.CreateProfile)
		api.GET("/profiles/:id", profileHandler.GetProfile)
		api.PUT("/profiles/:id", profileHandler.UpdateProfile)
		api.GET("/assets/logos/:filename", logoAssetHandler.GetLogo)

		api.GET("/settings", settingsHandler.GetSettings)
		api.GET("/settings/backup", settingsHandler.ExportBackup)
		api.PUT("/settings", settingsHandler.UpdateSettings)
		api.POST("/settings/import-backup", settingsHandler.ImportBackup)
		api.POST("/settings/sync-profiles", settingsHandler.SyncProfiles)
		api.POST("/settings/reset-invoices", settingsHandler.ResetInvoices)
		api.POST("/settings/reset-clients", settingsHandler.ResetClients)
		api.POST("/settings/reset-contacts", settingsHandler.ResetContacts)
	}

	// Clients routes
	{
		clients := api.Group("/clients")
		clients.POST("", clientHandler.CreateClient)
		clients.GET("", clientHandler.ListClients)
		clients.GET("/:id", clientHandler.GetClient)
		clients.PUT("/:id", clientHandler.UpdateClient)
		clients.DELETE("/:id", clientHandler.DeleteClient)
	}

	// Contacts routes
	{
		contacts := api.Group("/contacts")
		contacts.POST("", contactHandler.CreateContact)
		contacts.GET("", contactHandler.ListContacts)
		contacts.GET("/:id", contactHandler.GetContact)
		contacts.PUT("/:id", contactHandler.UpdateContact)
		contacts.DELETE("/:id", contactHandler.DeleteContact)
	}

	// Invoices routes
	{
		api.GET("/reports/invoices", invoiceHandler.Report)
		api.GET("/reports/history", invoiceHandler.History)
		invoices := api.Group("/invoices")
		invoices.POST("", invoiceHandler.CreateInvoice)
		invoices.POST("/download-zip", invoiceHandler.DownloadInvoiceZIP)
		invoices.GET("", invoiceHandler.ListInvoices)
		invoices.GET("/:id", invoiceHandler.GetInvoice)
		invoices.GET("/:id/pdf", invoiceHandler.GetInvoicePDF)
		invoices.GET("/:id/pdf/download", invoiceHandler.DownloadInvoicePDF)
		invoices.PUT("/:id", invoiceHandler.UpdateInvoice)
		invoices.DELETE("/:id", invoiceHandler.DeleteInvoice)
		invoices.POST("/:id/duplicate", invoiceHandler.DuplicateInvoice)
	}

	{
		budgets := api.Group("/budgets")
		budgets.POST("", budgetHandler.CreateBudget)
		budgets.GET("", budgetHandler.ListBudgets)
		budgets.POST("/:id/duplicate", budgetHandler.DuplicateBudget)
		budgets.POST("/:id/convert-to-invoice", budgetHandler.ConvertBudgetToInvoice)
		budgets.GET("/:id", budgetHandler.GetBudget)
		budgets.PUT("/:id", budgetHandler.UpdateBudget)
		budgets.DELETE("/:id", budgetHandler.DeleteBudget)
	}

	{
		schedules := api.Group("/invoice-schedules")
		schedules.POST("/generate-due", invoiceHandler.GenerateDueInvoicesForProfile)
		schedules.POST("", invoiceScheduleHandler.CreateSchedule)
		schedules.GET("", invoiceScheduleHandler.ListSchedules)
		schedules.POST("/:id/generate-due", invoiceScheduleHandler.GenerateDueInvoices)
		schedules.GET("/:id", invoiceScheduleHandler.GetSchedule)
		schedules.PUT("/:id", invoiceScheduleHandler.UpdateSchedule)
		schedules.DELETE("/:id", invoiceScheduleHandler.DeleteSchedule)
	}

	if shutdown.Err() != nil {
		return
	}
	listener, err := net.Listen("tcp", net.JoinHostPort(cfg.ServerHost, cfg.ServerPort))
	if err != nil {
		log.Fatalf("Failed to start server: %v", err)
	}
	server := &http.Server{
		Handler:           router.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       2 * time.Minute,
		WriteTimeout:      5 * time.Minute,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    32 << 10,
	}
	log.Printf("Facturamas API en %s", listener.Addr())
	if err := serve(shutdown, server, listener); err != nil {
		log.Fatalf("Server failed: %v", err)
	}
}

func serve(shutdown context.Context, server *http.Server, listener net.Listener) error {
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	select {
	case err := <-done:
		return err
	case <-shutdown.Done():
		// Serve returns as soon as the listener closes. Wait for all writes
		// to finish before Electron sees the process exit and stops MongoDB.
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		return server.Shutdown(ctx)
	}
}
