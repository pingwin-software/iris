package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/LosBobes/iris/iris-api/internal/store"
	"github.com/LosBobes/iris/iris-api/internal/testutil"
)

func newWebHost(t *testing.T) http.Handler {
	t.Helper()
	webDir := t.TempDir()
	for name, body := range map[string]string{
		"index.html":         "<html>app</html>",
		"version.json":       `{"version":"1"}`,
		"assets/app-abc1.js": "export {}",
	} {
		path := filepath.Join(webDir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return NewServer(store.NewFixtureStore(testutil.FixtureDir(t)), Config{WebDir: webDir, APIPrefix: "/api"}).Routes()
}

func TestHostWebAndAPIRoutesByPrefix(t *testing.T) {
	handler := newWebHost(t)
	cases := []struct {
		method, path string
		status       int
		body, cache  string
	}{
		{"GET", "/api/healthz", 200, `"ok"`, ""},
		{"GET", "/api/work-orders", 401, "", ""},
		{"GET", "/api/no-such-route", 404, "", ""},
		// Without the prefix these are pages of the web app, not API routes.
		{"GET", "/work-orders", 200, "<html>app</html>", "no-cache"},
		{"GET", "/login/grafika-cobanovic", 200, "<html>app</html>", "no-cache"},
		{"GET", "/apiary", 200, "<html>app</html>", "no-cache"},
		{"POST", "/auth/login", 405, "", ""},
		{"GET", "/version.json", 200, "version", "no-store"},
		{"GET", "/assets/app-abc1.js", 200, "export {}", "public, immutable, max-age=31536000"},
		{"GET", "/assets/gone.js", 404, "", ""},
	}
	for _, tc := range cases {
		t.Run(tc.method+" "+tc.path, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			handler.ServeHTTP(recorder, httptest.NewRequest(tc.method, tc.path, nil))
			if recorder.Code != tc.status {
				t.Fatalf("status = %d, want %d (%s)", recorder.Code, tc.status, recorder.Body)
			}
			if !strings.Contains(recorder.Body.String(), tc.body) {
				t.Fatalf("body = %q, want it to contain %q", recorder.Body, tc.body)
			}
			if got := recorder.Header().Get("Cache-Control"); tc.cache != "" && got != tc.cache {
				t.Fatalf("Cache-Control = %q, want %q", got, tc.cache)
			}
		})
	}
}

func TestHostWebAndAPIIgnoresClientSuppliedRealIP(t *testing.T) {
	server := NewServer(store.NewFixtureStore(testutil.FixtureDir(t)), Config{})
	var seen string
	handler := server.hostWebAndAPI("/api", http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		seen = r.URL.Path + " " + r.Header.Get("X-Real-IP")
	}))
	request := httptest.NewRequest("GET", "/api/auth/session", nil)
	request.Header.Set("X-Real-IP", "10.0.0.9")
	handler.ServeHTTP(httptest.NewRecorder(), request)
	if seen != "/auth/session " {
		t.Fatalf("API saw %q, want the stripped path and no X-Real-IP", seen)
	}
}

func TestNormalizeAPIPrefix(t *testing.T) {
	for input, want := range map[string]string{"": "", "/": "", "api": "/api", "/api/": "/api"} {
		if got := normalizeAPIPrefix(input); got != want {
			t.Errorf("normalizeAPIPrefix(%q) = %q, want %q", input, got, want)
		}
	}
}
