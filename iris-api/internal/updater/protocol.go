// Package updater updates an on-premises install from a button in Iris (D-033).
//
// Two processes talk through a shared folder and nothing else. The updater
// (cmd/updater) controls Docker, which on the host is as good as root; the API
// does not. The API may only leave a request for the version the updater itself
// offers, and read the status:
//
//	<dir>/status/status.json     written by the updater, read-only for the API
//	<dir>/requests/request.json  written by the API, consumed by the updater
package updater

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// States of Status.State. The last three are results of the latest update.
const (
	StateIdle        = "idle"
	StateRequested   = "requested" // set by the API only: asked for, not picked up yet
	StateDownloading = "downloading"
	StateBackingUp   = "backing-up"
	StateInstalling  = "installing"
	StateRollingBack = "rolling-back"
	StateSucceeded   = "succeeded"
	StateRolledBack  = "rolled-back" // the new version did not start; old version and data are back
	StateFailed      = "failed"      // stopped before anything was changed
)

const (
	heartbeatInterval = 30 * time.Second
	// OnlineWithin is how fresh the heartbeat of a working updater is.
	OnlineWithin = 3 * time.Minute
	// A request nobody picked up for this long is dropped, so an updater that
	// comes back days later does not restart Iris out of the blue.
	requestTTL   = 10 * time.Minute
	maxFileBytes = 16 << 10
)

type Status struct {
	State            string     `json:"state"`
	CurrentVersion   string     `json:"currentVersion"`
	AvailableVersion string     `json:"availableVersion,omitempty"`
	TargetVersion    string     `json:"targetVersion,omitempty"`
	CheckedAt        *time.Time `json:"checkedAt,omitempty"`
	FinishedAt       *time.Time `json:"finishedAt,omitempty"`
	HeartbeatAt      time.Time  `json:"heartbeatAt"`
}

// Busy reports whether an update is under way.
func (s Status) Busy() bool {
	switch s.State {
	case StateRequested, StateDownloading, StateBackingUp, StateInstalling, StateRollingBack:
		return true
	}
	return false
}

type Request struct {
	Version     string    `json:"version"`
	RequestedAt time.Time `json:"requestedAt"`
}

func statusPath(dir string) string  { return filepath.Join(dir, "status", "status.json") }
func requestPath(dir string) string { return filepath.Join(dir, "requests", "request.json") }

// ReadStatus is the API's view: the updater's status, or StateRequested while
// a fresh request waits to be picked up.
func ReadStatus(dir string, now time.Time) (Status, error) {
	var status Status
	if err := readJSON(statusPath(dir), &status); err != nil {
		return Status{}, err
	}
	var request Request
	if !status.Busy() && readJSON(requestPath(dir), &request) == nil && now.Sub(request.RequestedAt) < requestTTL {
		status.State = StateRequested
		status.TargetVersion = request.Version
	}
	return status, nil
}

// WriteRequest asks the updater to install version.
func WriteRequest(dir, version string, now time.Time) error {
	return writeJSON(requestPath(dir), Request{Version: version, RequestedAt: now.UTC()}, 0o644)
}

// takeRequest reads and removes a waiting request; nil when there is none
// worth acting on.
func takeRequest(dir string, now time.Time) (*Request, error) {
	path := requestPath(dir)
	var request Request
	err := readJSON(path, &request)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if removeErr := os.Remove(path); removeErr != nil {
		return nil, removeErr
	}
	if err != nil {
		return nil, err
	}
	if age := now.Sub(request.RequestedAt); age > requestTTL || age < -requestTTL {
		return nil, fmt.Errorf("request for %q ignored: %s old", request.Version, age.Round(time.Second))
	}
	return &request, nil
}

// readJSON reads a small regular file. The other side of the folder is not
// trusted, so a link, pipe or oversized file is refused.
func readJSON(path string, target any) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() > maxFileBytes {
		return fmt.Errorf("%s is not a small regular file", path)
	}
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	return json.NewDecoder(io.LimitReader(file, maxFileBytes)).Decode(target)
}

func writeJSON(path string, value any, mode os.FileMode) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return writeFileAtomic(path, data, mode)
}

// writeFileAtomic replaces path in one step and survives a power cut.
func writeFileAtomic(path string, data []byte, mode os.FileMode) error {
	temp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if _, err = temp.Write(data); err == nil {
		err = temp.Chmod(mode)
	}
	if err == nil {
		err = temp.Sync()
	}
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err := os.Rename(temp.Name(), path); err != nil {
		return err
	}
	if dir, err := os.Open(filepath.Dir(path)); err == nil {
		_ = dir.Sync()
		dir.Close()
	}
	return nil
}

var versionPattern = regexp.MustCompile(`^\d{1,6}\.\d{1,6}\.\d{1,6}$`)

// ValidVersion accepts released versions only. It is also what keeps anything
// else out of image names and the .env file.
func ValidVersion(version string) bool { return versionPattern.MatchString(version) }

// Newer reports whether a is a later version than b.
func Newer(a, b string) bool {
	if !ValidVersion(a) || !ValidVersion(b) {
		return false
	}
	left, right := strings.Split(a, "."), strings.Split(b, ".")
	for i := range left {
		l, _ := strconv.Atoi(left[i])
		r, _ := strconv.Atoi(right[i])
		if l != r {
			return l > r
		}
	}
	return false
}
