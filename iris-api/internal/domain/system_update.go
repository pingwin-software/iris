package domain

// SystemUpdate is the state of updates on an on-premises install (D-033).
// Enabled is false on the hosted system, where the other fields mean nothing.
type SystemUpdate struct {
	Enabled bool `json:"enabled"`
	// Online: the updater has reported recently and can take a request.
	Online bool `json:"online"`
	// State is one of internal/updater's states.
	State            string  `json:"state"`
	CurrentVersion   string  `json:"currentVersion"`
	AvailableVersion *string `json:"availableVersion"`
	TargetVersion    *string `json:"targetVersion"`
	CheckedAt        *string `json:"checkedAt"`
	FinishedAt       *string `json:"finishedAt"`
}

type SystemUpdateRequest struct {
	Version string `json:"version"`
}
