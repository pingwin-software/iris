package updater

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

// fakeHost is an install with a one-word database.
type fakeHost struct {
	version  string
	data     string
	calls    []string
	fail     map[string]error // by call, e.g. "start 2.1.0"
	migrates bool             // starting a new version changes the data
}

func (h *fakeHost) call(name string) error {
	h.calls = append(h.calls, name)
	return h.fail[name]
}
func (h *fakeHost) CurrentVersion() (string, error)        { return h.version, nil }
func (h *fakeHost) Pull(_ context.Context, v string) error { return h.call("pull " + v) }
func (h *fakeHost) StopApp(context.Context) error          { return h.call("stop") }
func (h *fakeHost) Cleanup(context.Context)                { _ = h.call("cleanup") }
func (h *fakeHost) StartApp(_ context.Context, v string) error {
	h.version = v
	if h.migrates && v == "2.1.0" {
		h.data = "migrated"
	}
	return h.call("start " + v)
}
func (h *fakeHost) Dump(context.Context, string, string) (string, error) {
	return "dump:" + h.data, h.call("dump")
}
func (h *fakeHost) Restore(_ context.Context, dump string) error {
	err := h.call("restore")
	if err == nil {
		h.data = strings.TrimPrefix(dump, "dump:")
	}
	return err
}

func newEngine(t *testing.T, host *fakeHost) *Engine {
	t.Helper()
	home := t.TempDir()
	dir := filepath.Join(home, "updates")
	for _, name := range []string{"status", "requests"} {
		if err := os.MkdirAll(filepath.Join(dir, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return &Engine{
		Dir: dir, Home: home, Host: host, Now: time.Now, Poll: time.Millisecond, CheckInterval: time.Hour,
		Offered: func(context.Context) (string, error) { return "2.1.0", nil },
		status:  Status{State: StateIdle, CurrentVersion: "2.0.0", AvailableVersion: "2.1.0"},
	}
}

func expect(t *testing.T, e *Engine, host *fakeHost, state, version, data string, calls ...string) {
	t.Helper()
	status, err := ReadStatus(e.Dir, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if status.State != state || status.CurrentVersion != version || host.version != version || host.data != data {
		t.Errorf("state %q, reports %s, runs %s with data %q; want %q %s %q",
			status.State, status.CurrentVersion, host.version, host.data, state, version, data)
	}
	if !reflect.DeepEqual(host.calls, calls) {
		t.Errorf("calls = %v\nwant    %v", host.calls, calls)
	}
}

func TestUpdateSucceeds(t *testing.T) {
	host := &fakeHost{version: "2.0.0", data: "orders", migrates: true}
	e := newEngine(t, host)
	e.handle(context.Background(), Request{Version: "2.1.0"})
	expect(t, e, host, StateSucceeded, "2.1.0", "migrated", "pull 2.1.0", "stop", "dump", "start 2.1.0", "cleanup")
	if e.pending() || e.status.AvailableVersion != "" {
		t.Errorf("pending %v, still offers %q", e.pending(), e.status.AvailableVersion)
	}
}

func TestBrokenVersionBringsBackTheOldOneAndItsData(t *testing.T) {
	host := &fakeHost{version: "2.0.0", data: "orders", migrates: true, fail: map[string]error{"start 2.1.0": errors.New("unhealthy")}}
	e := newEngine(t, host)
	e.handle(context.Background(), Request{Version: "2.1.0"})
	expect(t, e, host, StateRolledBack, "2.0.0", "orders",
		"pull 2.1.0", "stop", "dump", "start 2.1.0", "stop", "restore", "start 2.0.0")
}

func TestFailedDownloadTouchesNothing(t *testing.T) {
	host := &fakeHost{version: "2.0.0", data: "orders", fail: map[string]error{"pull 2.1.0": errors.New("offline")}}
	e := newEngine(t, host)
	e.handle(context.Background(), Request{Version: "2.1.0"})
	expect(t, e, host, StateFailed, "2.0.0", "orders", "pull 2.1.0")
}

func TestNoUpdateWithoutABackup(t *testing.T) {
	host := &fakeHost{version: "2.0.0", data: "orders", fail: map[string]error{"dump": errors.New("disk full")}}
	e := newEngine(t, host)
	e.handle(context.Background(), Request{Version: "2.1.0"})
	expect(t, e, host, StateFailed, "2.0.0", "orders", "pull 2.1.0", "stop", "dump", "start 2.0.0")
}

func TestOnlyTheOfferedVersionInstalls(t *testing.T) {
	for _, version := range []string{"", "2.0.0", "1.9.0", "2.2.0", "latest", "2.1.0\nX=1"} {
		host := &fakeHost{version: "2.0.0"}
		e := newEngine(t, host)
		e.handle(context.Background(), Request{Version: version})
		if len(host.calls) != 0 {
			t.Errorf("request %q ran %v", version, host.calls)
		}
	}
}

func TestAPowerCutIsResumed(t *testing.T) {
	broken := map[string]error{"start 2.1.0": errors.New("unhealthy")}
	tests := []struct {
		state, running, data string
		fail                 map[string]error
		wantState, wantData  string
		wantVersion          string
		calls                []string
	}{
		{StateDownloading, "2.0.0", "orders", nil, StateFailed, "orders", "2.0.0", nil},
		{StateBackingUp, "2.0.0", "orders", nil, StateFailed, "orders", "2.0.0", []string{"start 2.0.0"}},
		// Docker had already started it: work entered since then is kept.
		{StateInstalling, "2.1.0", "new work", nil, StateSucceeded, "new work", "2.1.0", []string{"start 2.1.0", "cleanup"}},
		{StateInstalling, "2.1.0", "half", broken, StateRolledBack, "orders", "2.0.0", []string{"start 2.1.0", "stop", "restore", "start 2.0.0"}},
		{StateRollingBack, "2.1.0", "half", nil, StateRolledBack, "orders", "2.0.0", []string{"stop", "restore", "start 2.0.0"}},
	}
	for _, tt := range tests {
		t.Run(tt.state+"/"+tt.wantState, func(t *testing.T) {
			host := &fakeHost{version: tt.running, data: tt.data, fail: tt.fail}
			e := newEngine(t, host)
			j := journal{State: tt.state, From: "2.0.0", To: "2.1.0", Dump: "dump:orders"}
			if err := writeJSON(e.journalPath(), j, 0o600); err != nil {
				t.Fatal(err)
			}
			if err := e.recover(context.Background()); err != nil {
				t.Fatal(err)
			}
			expect(t, e, host, tt.wantState, tt.wantVersion, tt.wantData, tt.calls...)
		})
	}
}

func TestAFailedRollbackIsRetried(t *testing.T) {
	host := &fakeHost{version: "2.0.0", data: "orders", migrates: true,
		fail: map[string]error{"start 2.1.0": errors.New("unhealthy"), "restore": errors.New("database busy")}}
	e := newEngine(t, host)
	e.handle(context.Background(), Request{Version: "2.1.0"})
	if !e.pending() || e.status.State != StateRollingBack {
		t.Fatalf("pending %v, state %s", e.pending(), e.status.State)
	}
	delete(host.fail, "restore")
	host.calls = nil
	if err := e.recover(context.Background()); err != nil {
		t.Fatal(err)
	}
	expect(t, e, host, StateRolledBack, "2.0.0", "orders", "stop", "restore", "start 2.0.0")
}

func TestRunServesARequestFromTheFolder(t *testing.T) {
	host := &fakeHost{version: "2.0.0", data: "orders"}
	e := newEngine(t, host)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	done := make(chan error, 1)
	go func() { done <- e.Run(ctx) }()
	asked := false
	for ctx.Err() == nil {
		status, err := ReadStatus(e.Dir, time.Now())
		if err == nil && status.AvailableVersion == "2.1.0" && !asked {
			asked = true
			if err := WriteRequest(e.Dir, "2.1.0", time.Now()); err != nil {
				t.Fatal(err)
			}
		}
		if status.State == StateSucceeded {
			break
		}
		time.Sleep(time.Millisecond)
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	expect(t, e, host, StateSucceeded, "2.1.0", "orders", "pull 2.1.0", "stop", "dump", "start 2.1.0", "cleanup")
}

func TestRequestFolderIsNotTrusted(t *testing.T) {
	e := newEngine(t, &fakeHost{})
	now := time.Now()
	if err := WriteRequest(e.Dir, "2.1.0", now.Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	if request, err := takeRequest(e.Dir, now); request != nil || err == nil {
		t.Errorf("stale request = %v, %v", request, err)
	}
	secret := filepath.Join(e.Home, "secret.json")
	if err := WriteRequest(e.Dir, "2.1.0", now); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(requestPath(e.Dir), secret); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(secret, requestPath(e.Dir)); err != nil {
		t.Fatal(err)
	}
	if request, err := takeRequest(e.Dir, now); request != nil || err == nil {
		t.Errorf("linked request = %v, %v", request, err)
	}
	if _, err := os.Stat(secret); err != nil {
		t.Error("the link's target was removed")
	}
}

func TestNewer(t *testing.T) {
	for _, tt := range []struct {
		a, b string
		want bool
	}{{"2.10.0", "2.9.9", true}, {"2.1.0", "2.1.0", false}, {"2.0.9", "2.1.0", false}, {"3.0.0-rc1", "2.0.0", false}, {"", "1.0.0", false}} {
		if got := Newer(tt.a, tt.b); got != tt.want {
			t.Errorf("Newer(%q, %q) = %v", tt.a, tt.b, got)
		}
	}
}

func TestPinKeepsTheRestOfTheEnvFile(t *testing.T) {
	c := Compose{Home: t.TempDir()}
	write := func(text string) {
		if err := os.WriteFile(c.envPath(), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("POSTGRES_PASSWORD=a$1b\nIRIS_VERSION=2.0.0\nIRIS_ENV=production\n")
	if err := c.pin("2.1.0"); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(c.envPath())
	if string(data) != "POSTGRES_PASSWORD=a$1b\nIRIS_VERSION=2.1.0\nIRIS_ENV=production\n" {
		t.Errorf(".env = %q", data)
	}
	if version, err := c.CurrentVersion(); err != nil || version != "2.1.0" {
		t.Errorf("version = %q, %v", version, err)
	}
	if c.pin("2.1.0\nX=1") == nil {
		t.Error("a line break was accepted")
	}
	write("IRIS_ENV=production\n")
	if c.pin("2.1.0") == nil {
		t.Error("an unpinned install was accepted")
	}
}

func TestRegistryStable(t *testing.T) {
	versions := map[string]string{"o/backend": "2.1.0", "o/frontend": "2.1.0"}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		image := "o/backend"
		if strings.Contains(r.URL.String(), "frontend") {
			image = "o/frontend"
		}
		switch {
		case r.URL.Path == "/token":
			w.Write([]byte(`{"token":"t"}`))
		case r.Header.Get("Authorization") != "Bearer t":
			w.WriteHeader(http.StatusUnauthorized)
		case strings.HasSuffix(r.URL.Path, "/manifests/stable"):
			w.Write([]byte(`{"manifests":[{"digest":"sha256:att","platform":{"os":"unknown","architecture":"unknown"}},` +
				`{"digest":"sha256:img","platform":{"os":"linux","architecture":"` + runtime.GOARCH + `"}}]}`))
		case strings.HasSuffix(r.URL.Path, "/manifests/sha256:img"):
			w.Write([]byte(`{"config":{"digest":"sha256:cfg"}}`))
		case strings.HasSuffix(r.URL.Path, "/blobs/sha256:cfg"):
			w.Write([]byte(`{"config":{"Labels":{"org.opencontainers.image.version":"` + versions[image] + `"}}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	registry := Registry{BaseURL: server.URL, Images: []string{"o/backend", "o/frontend"}}
	if version, err := registry.Stable(context.Background()); err != nil || version != "2.1.0" {
		t.Fatalf("stable = %q, %v", version, err)
	}
	versions["o/frontend"] = "2.0.0"
	if version, err := registry.Stable(context.Background()); err == nil {
		t.Errorf("a half promoted version was offered: %q", version)
	}
	versions["o/frontend"] = ""
	if _, err := registry.Stable(context.Background()); err == nil {
		t.Error("an image without a version was offered")
	}
}
