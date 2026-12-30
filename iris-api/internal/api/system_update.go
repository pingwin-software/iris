package api

import (
	"log"
	"net/http"
	"time"

	"github.com/LosBobes/iris/iris-api/internal/domain"
	"github.com/LosBobes/iris/iris-api/internal/updater"
)

// Updates of an on-premises install (GET/POST /system/update, D-033). The API
// has no access to Docker: it reads the updater's status and leaves a request
// in Config.UpdateDir. Without that folder (the hosted system) the feature
// reports enabled: false.

func systemUpdate(status updater.Status, now time.Time) domain.SystemUpdate {
	optional := func(value string) *string {
		if value == "" {
			return nil
		}
		return &value
	}
	stamp := func(at *time.Time) *string {
		if at == nil {
			return nil
		}
		return optional(at.UTC().Format(time.RFC3339))
	}
	return domain.SystemUpdate{
		Enabled:          true,
		Online:           now.Sub(status.HeartbeatAt) < updater.OnlineWithin,
		State:            status.State,
		CurrentVersion:   status.CurrentVersion,
		AvailableVersion: optional(status.AvailableVersion),
		TargetVersion:    optional(status.TargetVersion),
		CheckedAt:        stamp(status.CheckedAt),
		FinishedAt:       stamp(status.FinishedAt),
	}
}

func (s *Server) readSystemUpdate(now time.Time) domain.SystemUpdate {
	status, err := updater.ReadStatus(s.config.UpdateDir, now)
	if err != nil {
		log.Printf("update status: %v", err)
		return domain.SystemUpdate{Enabled: true, State: updater.StateIdle, CurrentVersion: s.config.Version}
	}
	return systemUpdate(status, now)
}

func (s *Server) handleSystemUpdate(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if s.config.UpdateDir == "" {
		writeJSON(w, http.StatusOK, domain.SystemUpdate{State: updater.StateIdle, CurrentVersion: s.config.Version})
		return
	}
	writeJSON(w, http.StatusOK, s.readSystemUpdate(time.Now()))
}

func (s *Server) handleStartSystemUpdate(w http.ResponseWriter, r *http.Request) {
	if s.config.UpdateDir == "" {
		writeAPIError(w, r, http.StatusConflict, "Ova instalacija se ne ažurira iz aplikacije.", nil)
		return
	}
	var input domain.SystemUpdateRequest
	if !decodeJSONBody(w, r, &input) {
		return
	}
	now := time.Now()
	current := s.readSystemUpdate(now)
	switch {
	case !current.Online:
		writeAPIError(w, r, http.StatusConflict, "Servis za ažuriranje trenutno ne radi.", nil)
		return
	case (updater.Status{State: current.State}).Busy():
		writeAPIError(w, r, http.StatusConflict, "Ažuriranje je već u toku.", nil)
		return
	case current.AvailableVersion == nil || input.Version != *current.AvailableVersion:
		writeAPIError(w, r, http.StatusConflict, "Ta verzija više nije ponuđena. Osvežite stranicu.", nil)
		return
	}
	if err := updater.WriteRequest(s.config.UpdateDir, input.Version, now); err != nil {
		writeServerError(w, r, err)
		return
	}
	log.Printf("update to %s requested by user %q", input.Version, currentUser(r).ID)
	writeJSON(w, http.StatusAccepted, s.readSystemUpdate(now))
}
