package middleware

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestSessionAndBrowserOrigin(t *testing.T) {
	const trusted = "http://127.0.0.1:5174"
	const token = "test-only-private-session"
	t.Setenv("CORS_ALLOWED_ORIGINS", trusted)
	router := gin.New()
	router.Use(CORS(), DesktopSession(token), RequestLimits())
	calls := 0
	router.POST("/api/settings/reset-invoices", func(c *gin.Context) {
		calls++
		if c.GetHeader("X-Facturamas-Token") != "" {
			t.Fatal("credential reached application handler")
		}
		c.Status(200)
	})
	for _, test := range []struct {
		method, origin, credential, profile string
		want                                int
	}{
		{"OPTIONS", trusted, "", "", 204},
		{"OPTIONS", "https://untrusted.invalid", "", "", 403},
		{"POST", "https://untrusted.invalid", token, "id", 403},
		{"POST", "null", token, "id", 403},
		{"POST", trusted, "", "id", 401},
		{"POST", "", "old-session", "id", 401},
		{"POST", trusted, token, "", 400},
		{"POST", trusted, token, "0123456789abcdef01234567", 200},
	} {
		req := httptest.NewRequest(test.method, "/api/settings/reset-invoices", nil)
		req.Header.Set("Origin", test.origin)
		req.Header.Set("X-Facturamas-Token", test.credential)
		req.Header.Set("X-Profile-Id", test.profile)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != test.want || strings.Contains(w.Body.String(), token) {
			t.Errorf("%s %q: got %d want %d", test.method, test.origin, w.Code, test.want)
		}
		if w.Code == 200 && (w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Access-Control-Allow-Origin") != trusted) {
			t.Error("missing response policy")
		}
	}
	if calls != 1 {
		t.Fatalf("%d writes", calls)
	}
}

func TestRequestLimits(t *testing.T) {
	router := gin.New()
	router.Use(RequestLimits())
	handle := func(c *gin.Context) {
		if _, err := io.Copy(io.Discard, c.Request.Body); err != nil {
			c.Status(http.StatusRequestEntityTooLarge)
			return
		}
		c.Status(http.StatusOK)
	}
	router.POST("/api/clients", handle)
	router.POST("/api/settings/import-backup", handle)
	data := strings.Repeat("x", 4<<20+1)
	for _, test := range []struct {
		path string
		size int64
		want int
	}{
		{"/api/clients", int64(len(data)), 413},
		{"/api/clients", -1, 413},
		{"/api/settings/import-backup", int64(len(data)), 200},
		{"/api/settings/import-backup", 512<<20 + 1, 413},
	} {
		req := httptest.NewRequest("POST", test.path, strings.NewReader(data))
		req.ContentLength = test.size
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != test.want {
			t.Errorf("%s got %d want %d", test.path, w.Code, test.want)
		}
	}
}

func TestOnlyAttachmentAndLogoWritesAcceptLargerBodies(t *testing.T) {
	router := gin.New()
	router.Use(RequestLimits())
	end := func(c *gin.Context) { c.Status(204) }
	router.POST("/api/expenses", end)
	router.PUT("/api/expenses/:id", end)
	router.POST("/api/expenses/:id/copied", end)
	router.POST("/api/bank-movements", end)
	router.GET("/api/expenses", end)
	router.GET("/api/settings", end)
	router.PUT("/api/settings", end)
	router.POST("/api/settings/reset-invoices", end)
	for _, test := range []struct {
		method, path string
		length       int64
		want         int
	}{
		{"POST", "/api/expenses", 8<<20 + 512, 204},
		{"PUT", "/api/expenses/id", 8<<20 + 512, 204},
		{"POST", "/api/expenses", 12<<20 + 1, 413},
		{"POST", "/api/expenses/id/copied", 4<<20 + 1, 413},
		{"POST", "/api/bank-movements", 4<<20 + 1, 413},
		{"GET", "/api/expenses", 4<<20 + 1, 413},
		{"PUT", "/api/settings", 7 << 20, 204},
		{"PUT", "/api/settings", 11<<20 + 1, 413},
		{"GET", "/api/settings", 4<<20 + 1, 413},
		{"POST", "/api/settings/reset-invoices", 4<<20 + 1, 413},
	} {
		req := httptest.NewRequest(test.method, test.path, nil)
		req.Header.Set("X-Profile-Id", "0123456789abcdef01234567")
		req.ContentLength = test.length
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		if response.Code != test.want {
			t.Errorf("%s %s got %d want %d", test.method, test.path, response.Code, test.want)
		}
	}
}
