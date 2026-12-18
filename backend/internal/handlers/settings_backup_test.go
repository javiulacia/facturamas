package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"facturamas-api/internal/services"
	"github.com/gin-gonic/gin"
)

func TestBackupDoesNotFallBackToGlobal(t *testing.T) {
	// No repositories should ever be called for these requests.
	h := NewSettingsHandler(&services.SettingsService{})
	router := gin.New()
	router.GET("/backup", h.ExportBackup)
	router.POST("/restore", h.ImportBackup)
	for _, tc := range []struct{ path, id, body string }{
		{"/backup?scope=profile", "", ""},
		{"/backup?scope=profile&profileId=0123456789abcdef01234567", "", ""},
		{"/backup?scope=profile", "invalid", ""},
		{"/backup?scope=profile", "000000000000000000000000", ""},
		{"/backup?scope=", "", ""},
		{"/backup?scope=other", "", ""},
		{"/restore?scope=profile&profileId=a", "", `{"scope":"profile","profileId":"b"}`},
		{"/restore?scope=profile&profileId=a", "", `{"scope":"","profileId":""}`},
	} {
		method := http.MethodGet
		if tc.body != "" {
			method = http.MethodPost
		}
		req := httptest.NewRequest(method, tc.path, strings.NewReader(tc.body))
		req.Header.Set(profileHeader, tc.id)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != http.StatusBadRequest || w.Header().Get("Content-Disposition") != "" {
			t.Errorf("%s unexpectedly returned %d", tc.path, w.Code)
		}
	}
}
