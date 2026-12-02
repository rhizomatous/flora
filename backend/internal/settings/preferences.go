package settings

import "context"

// PreferencePatch contains the editable settings supplied by one page. Omitted
// fields retain their current stored values, including internal size limits.
type PreferencePatch struct {
	CPUs            *float64 `json:"cpus,omitempty"`
	MemoryBytes     *int64   `json:"memoryBytes,omitempty"`
	PidsLimit       *int64   `json:"pidsLimit,omitempty"`
	SetupSeconds    *int     `json:"setupSeconds,omitempty"`
	AuthorName      *string  `json:"authorName,omitempty"`
	AuthorEmail     *string  `json:"authorEmail,omitempty"`
	MaxRunning      *int     `json:"maxRunning,omitempty"`
	ActivitySeconds *int     `json:"activitySeconds,omitempty"`
	SessionSeconds  *int     `json:"sessionSeconds,omitempty"`
	Sound           *bool    `json:"sound,omitempty"`
}

func replaceSupplied[T any](target *T, value *T) {
	if value != nil {
		*target = *value
	}
}

// PatchPreferences serializes partial edits with other settings saves, merges
// them into the latest record, and validates the entire result before writing.
func (s *Service) PatchPreferences(ctx context.Context, patch PreferencePatch) (View, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, err := s.Store.Preferences(ctx)
	if err != nil {
		return View{}, err
	}
	replaceSupplied(&p.CPUs, patch.CPUs)
	replaceSupplied(&p.MemoryBytes, patch.MemoryBytes)
	replaceSupplied(&p.PidsLimit, patch.PidsLimit)
	replaceSupplied(&p.SetupSeconds, patch.SetupSeconds)
	replaceSupplied(&p.AuthorName, patch.AuthorName)
	replaceSupplied(&p.AuthorEmail, patch.AuthorEmail)
	replaceSupplied(&p.MaxRunning, patch.MaxRunning)
	replaceSupplied(&p.ActivitySeconds, patch.ActivitySeconds)
	replaceSupplied(&p.SessionSeconds, patch.SessionSeconds)
	replaceSupplied(&p.Sound, patch.Sound)
	if err := p.Validate(); err != nil {
		return View{}, invalid(err.Error())
	}
	if err := s.Store.SavePreferences(ctx, p); err != nil {
		return View{}, err
	}
	return s.View(ctx)
}
