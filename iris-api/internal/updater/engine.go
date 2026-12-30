package updater

import (
	"context"
	"errors"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Host is what the engine does to the machine (docker.go).
type Host interface {
	// CurrentVersion is the version the install is pinned to.
	CurrentVersion() (string, error)
	// Pull downloads a version without touching the running one.
	Pull(ctx context.Context, version string) error
	// StopApp stops the web app and the API; the database keeps running.
	StopApp(ctx context.Context) error
	// StartApp pins version, starts it and returns once it answers.
	StartApp(ctx context.Context, version string) error
	// Dump writes a verified copy of the database and returns its path.
	Dump(ctx context.Context, from, to string) (string, error)
	// Restore replaces the database with a dump.
	Restore(ctx context.Context, dump string) error
	// Cleanup drops images and dumps that are no longer needed.
	Cleanup(ctx context.Context)
}

// journal survives a restart, so an update cut short by a power failure is
// finished or undone instead of leaving Iris down.
type journal struct {
	State string `json:"state"`
	From  string `json:"from"`
	To    string `json:"to"`
	Dump  string `json:"dump,omitempty"`
}

type Engine struct {
	Dir string
	// Home holds the journal, where the API cannot reach it.
	Home string
	Host Host
	// Offered returns the version approved for installs ("stable").
	Offered       func(ctx context.Context) (string, error)
	CheckInterval time.Duration
	Poll          time.Duration
	Now           func() time.Time

	// Only Run's goroutine changes status; the heartbeat publishes it as well.
	mu     sync.Mutex
	status Status
}

func (e *Engine) journalPath() string { return filepath.Join(e.Home, "update-journal.json") }

// Run serves requests until ctx ends.
func (e *Engine) Run(ctx context.Context) error {
	current, err := e.Host.CurrentVersion()
	if err != nil {
		return err
	}
	e.status = Status{State: StateIdle, CurrentVersion: current}
	// Keep showing how the last update ended across an updater restart.
	var last Status
	if readJSON(statusPath(e.Dir), &last) == nil && !last.Busy() && last.CurrentVersion == current {
		e.status = last
	}

	// A heartbeat of its own, because a download can take many minutes.
	e.publish()
	beating, stopBeating := context.WithCancel(ctx)
	defer stopBeating()
	go func() {
		ticker := time.NewTicker(heartbeatInterval)
		defer ticker.Stop()
		for {
			select {
			case <-beating.Done():
				return
			case <-ticker.C:
				e.publish()
			}
		}
	}()

	var lastCheck, lastRecovery time.Time
	for {
		now := e.Now()
		if lastRecovery.IsZero() || now.Sub(lastRecovery) >= time.Minute {
			lastRecovery = now
			if err := e.recover(ctx); err != nil {
				log.Printf("recovery failed, trying again in a minute: %v", err)
			}
		}
		if !e.pending() {
			if lastCheck.IsZero() || now.Sub(lastCheck) >= e.CheckInterval {
				lastCheck = now
				e.check(ctx)
			}
			request, err := takeRequest(e.Dir, now)
			if err != nil {
				log.Printf("update request: %v", err)
			}
			if request != nil {
				e.handle(ctx, *request)
			}
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(e.Poll):
		}
	}
}

func (e *Engine) pending() bool {
	_, err := os.Lstat(e.journalPath())
	return err == nil
}

// update changes what people see and publishes it.
func (e *Engine) update(change func(status *Status)) {
	e.mu.Lock()
	change(&e.status)
	e.mu.Unlock()
	e.publish()
}

func (e *Engine) publish() {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.status.HeartbeatAt = e.Now().UTC()
	if err := writeJSON(statusPath(e.Dir), e.status, 0o644); err != nil {
		log.Printf("write status: %v", err)
	}
}

func (e *Engine) check(ctx context.Context) {
	offered, err := e.Offered(ctx)
	if err != nil {
		// Offline is normal for a shop; the last known offer stays.
		log.Printf("check for a new version: %v", err)
		return
	}
	now := e.Now().UTC()
	e.update(func(status *Status) {
		status.CheckedAt = &now
		status.AvailableVersion = ""
		if Newer(offered, status.CurrentVersion) {
			status.AvailableVersion = offered
		}
	})
}

func (e *Engine) handle(ctx context.Context, request Request) {
	if request.Version == "" || request.Version != e.status.AvailableVersion || !Newer(request.Version, e.status.CurrentVersion) {
		log.Printf("request for %q refused: the offered version is %q", request.Version, e.status.AvailableVersion)
		return
	}
	e.install(ctx, journal{From: e.status.CurrentVersion, To: request.Version})
}

// enter records a step before it is taken: first where a restart would resume,
// then what people see.
func (e *Engine) enter(j *journal, state string) error {
	j.State = state
	if err := writeJSON(e.journalPath(), j, 0o600); err != nil {
		return err
	}
	e.update(func(status *Status) {
		status.State, status.TargetVersion, status.FinishedAt = state, j.To, nil
	})
	log.Printf("%s: %s -> %s", state, j.From, j.To)
	return nil
}

func (e *Engine) finish(state, current string) error {
	if err := os.Remove(e.journalPath()); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	now := e.Now().UTC()
	e.update(func(status *Status) {
		status.State, status.CurrentVersion, status.FinishedAt = state, current, &now
		if !Newer(status.AvailableVersion, current) {
			status.AvailableVersion = ""
		}
	})
	log.Printf("%s: running %s", state, current)
	return nil
}

func (e *Engine) install(ctx context.Context, j journal) {
	if err := e.enter(&j, StateDownloading); err != nil {
		log.Printf("update not started: %v", err)
		return
	}
	if err := e.Host.Pull(ctx, j.To); err != nil {
		log.Printf("download %s: %v", j.To, err)
		e.logged(e.finish(StateFailed, j.From))
		return
	}
	if err := e.enter(&j, StateBackingUp); err != nil {
		log.Printf("update stopped: %v", err)
		return // the journal still says "downloading": recover reports the failure
	}
	err := e.Host.StopApp(ctx)
	if err == nil {
		j.Dump, err = e.Host.Dump(ctx, j.From, j.To)
	}
	if err != nil {
		log.Printf("backup before %s: %v", j.To, err)
		e.logged(e.resumeOld(ctx, j))
		return
	}
	if err := e.enter(&j, StateInstalling); err != nil {
		log.Printf("update stopped: %v", err)
		e.logged(e.resumeOld(ctx, j))
		return
	}
	e.logged(e.start(ctx, j))
}

// resumeOld starts the old version again; the database was not touched.
func (e *Engine) resumeOld(ctx context.Context, j journal) error {
	if err := e.Host.StartApp(ctx, j.From); err != nil {
		return err
	}
	return e.finish(StateFailed, j.From)
}

func (e *Engine) start(ctx context.Context, j journal) error {
	err := e.Host.StartApp(ctx, j.To)
	if err == nil {
		if err := e.finish(StateSucceeded, j.To); err != nil {
			return err
		}
		e.Host.Cleanup(ctx)
		return nil
	}
	if ctx.Err() != nil {
		return err // being shut down says nothing about the new version
	}
	log.Printf("%s did not start: %v", j.To, err)
	if err := e.enter(&j, StateRollingBack); err != nil {
		return err
	}
	return e.rollBack(ctx, j)
}

// rollBack can run any number of times: nobody has worked in Iris since the
// dump, because it only comes back up as its last step.
func (e *Engine) rollBack(ctx context.Context, j journal) error {
	if err := e.Host.StopApp(ctx); err != nil {
		return err
	}
	if err := e.Host.Restore(ctx, j.Dump); err != nil {
		return err
	}
	if err := e.Host.StartApp(ctx, j.From); err != nil {
		return err
	}
	return e.finish(StateRolledBack, j.From)
}

// recover resumes an update that a restart or an error left half done.
func (e *Engine) recover(ctx context.Context) error {
	var j journal
	if err := readJSON(e.journalPath(), &j); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	log.Printf("resuming an unfinished update (%s, %s -> %s)", j.State, j.From, j.To)
	e.update(func(status *Status) { status.State, status.TargetVersion = j.State, j.To })
	switch j.State {
	case StateDownloading:
		return e.finish(StateFailed, j.From)
	case StateBackingUp:
		return e.resumeOld(ctx, j)
	case StateInstalling:
		// Docker may already have started the new version by itself after a
		// reboot, so go forward first: rolling back could discard new work.
		return e.start(ctx, j)
	case StateRollingBack:
		return e.rollBack(ctx, j)
	}
	return errors.New("unknown journal state " + j.State)
}

func (e *Engine) logged(err error) {
	if err != nil {
		log.Printf("update left unfinished, will be resumed: %v", err)
	}
}
