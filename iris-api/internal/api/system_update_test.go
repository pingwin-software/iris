package api

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/updater"
)

func TestSystemUpdate(t *testing.T) {
	server, adminToken, userToken := newServerWithRoles(t)
	admin := &http.Cookie{Name: server.config.SessionCookieName, Value: adminToken}
	user := &http.Cookie{Name: server.config.SessionCookieName, Value: userToken}
	get := func() domain.SystemUpdate {
		t.Helper()
		rec := platformRequest(t, server, admin, http.MethodGet, "/system/update", "")
		var result domain.SystemUpdate
		if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || rec.Code != http.StatusOK {
			t.Fatalf("get = %d %s", rec.Code, rec.Body.String())
		}
		return result
	}
	post := func(cookie *http.Cookie, version string, want int) {
		t.Helper()
		rec := platformRequest(t, server, cookie, http.MethodPost, "/system/update", `{"version":"`+version+`"}`)
		if rec.Code != want {
			t.Errorf("post %q = %d %s, want %d", version, rec.Code, rec.Body.String(), want)
		}
	}

	// The hosted system: off.
	if get().Enabled {
		t.Error("enabled without an update folder")
	}
	post(admin, "2.1.0", http.StatusConflict)

	dir := t.TempDir()
	server.config.UpdateDir = dir
	for _, name := range []string{"status", "requests"} {
		if err := os.Mkdir(filepath.Join(dir, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	report := func(status updater.Status) {
		t.Helper()
		data, _ := json.Marshal(status)
		if err := os.WriteFile(filepath.Join(dir, "status", "status.json"), data, 0o644); err != nil {
			t.Fatal(err)
		}
	}

	// No updater yet, then one that stopped reporting.
	if got := get(); !got.Enabled || got.Online {
		t.Errorf("without a status = %+v", got)
	}
	report(updater.Status{State: updater.StateIdle, CurrentVersion: "2.0.0", AvailableVersion: "2.1.0", HeartbeatAt: time.Now().Add(-time.Hour)})
	post(admin, "2.1.0", http.StatusConflict)

	report(updater.Status{State: updater.StateIdle, CurrentVersion: "2.0.0", AvailableVersion: "2.1.0", HeartbeatAt: time.Now()})
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		if rec := platformRequest(t, server, user, method, "/system/update", `{"version":"2.1.0"}`); rec.Code != http.StatusForbidden {
			t.Errorf("operator %s = %d, want 403", method, rec.Code)
		}
	}
	post(admin, "2.2.0", http.StatusConflict)
	if get().State != updater.StateIdle {
		t.Error("a refused request was left for the updater")
	}
	post(admin, "2.1.0", http.StatusAccepted)
	if got := get(); got.State != updater.StateRequested || got.TargetVersion == nil || *got.TargetVersion != "2.1.0" {
		t.Errorf("after the request = %+v", got)
	}
	post(admin, "2.1.0", http.StatusConflict)
}
