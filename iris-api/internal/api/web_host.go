package api

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/go-chi/chi/v5/middleware"
)

// normalizeAPIPrefix turns "api", "/api" and "/api/" into "/api". Empty and
// "/" mean no prefix.
func normalizeAPIPrefix(prefix string) string {
	prefix = strings.Trim(strings.TrimSpace(prefix), "/")
	if prefix == "" {
		return ""
	}
	return "/" + prefix
}

// hostWebAndAPI serves the web app and the API from one origin the way
// frontend/nginx.conf does in the container installs: requests under prefix go
// to the API with the prefix stripped, everything else is a file of the web
// build or its index.html. The native Windows install (deploy/windows) uses it
// so the same web build works with no nginx.
func (s *Server) hostWebAndAPI(prefix string, api http.Handler) http.Handler {
	web := middleware.Compress(5)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
			return
		}
		// Same caching rules as nginx.conf: hashed assets forever, the open-tab
		// version check never, everything with a fixed name revalidated.
		switch {
		case strings.HasPrefix(r.URL.Path, "/assets/"):
			// A missing asset must be a 404, not index.html: a chunk of an
			// older build would otherwise be cached forever as HTML.
			if !s.webFileExists(r.URL.Path) {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Cache-Control", "public, immutable, max-age=31536000")
		case r.URL.Path == "/version.json":
			w.Header().Set("Cache-Control", "no-store")
		default:
			w.Header().Set("Cache-Control", "no-cache")
		}
		s.handleWebFallback(w, r)
	}))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != prefix && !strings.HasPrefix(r.URL.Path, prefix+"/") {
			web.ServeHTTP(w, r)
			return
		}
		inner := new(http.Request)
		*inner = *r
		inner.URL = new(url.URL)
		*inner.URL = *r.URL
		inner.URL.Path = stripAPIPrefix(r.URL.Path, prefix)
		if r.URL.RawPath != "" {
			inner.URL.RawPath = stripAPIPrefix(r.URL.RawPath, prefix)
		}
		// Browsers connect directly here, so nobody may name another address
		// for the sign-in rate limits to count (see proxyRealIP).
		inner.Header = r.Header.Clone()
		inner.Header.Del("X-Real-IP")
		api.ServeHTTP(w, inner)
	})
}

func stripAPIPrefix(path string, prefix string) string {
	if stripped := strings.TrimPrefix(path, prefix); stripped != "" {
		return stripped
	}
	return "/"
}
