package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"fmt"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"
)

// Clock format values for the settings row's clock_format column.
const (
	DefaultClockFormat = "12h"
	ClockFormat24h     = "24h"
)

// ValidClockFormat reports whether v is a clock format the UI can render.
func ValidClockFormat(v string) bool {
	return v == DefaultClockFormat || v == ClockFormat24h
}

// Settings implements api.AuthStore and manages the singleton settings row.
type Settings struct {
	r, w *sql.DB

	mu     sync.RWMutex
	secret []byte
}

// IsSetupComplete reports whether first-run setup has been completed.
// Takes no context to satisfy the api.AuthStore interface.
func (s *Settings) IsSetupComplete() bool {
	var ts sql.NullInt64
	err := s.r.QueryRowContext(context.Background(),
		"SELECT setup_completed_at FROM settings WHERE id = 1",
	).Scan(&ts)
	return err == nil && ts.Valid
}

// ValidateLogin checks credentials. A dummy bcrypt compare runs on username
// mismatch to prevent timing-based username enumeration.
func (s *Settings) ValidateLogin(username, password string) bool {
	var storedUser, hash sql.NullString
	err := s.r.QueryRowContext(context.Background(),
		"SELECT auth_username, auth_password_hash FROM settings WHERE id = 1",
	).Scan(&storedUser, &hash)
	if err != nil || !storedUser.Valid || !hash.Valid {
		return false
	}
	if storedUser.String != strings.ToLower(username) {
		bcrypt.CompareHashAndPassword([]byte(hash.String), []byte(password))
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash.String), []byte(password)) == nil
}

// SessionSecret returns the decoded session signing key, loading and caching
// it from the database on first call.
func (s *Settings) SessionSecret() []byte {
	s.mu.RLock()
	if s.secret != nil {
		defer s.mu.RUnlock()
		return s.secret
	}
	s.mu.RUnlock()

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.secret != nil {
		return s.secret
	}

	var enc sql.NullString
	if err := s.r.QueryRowContext(context.Background(),
		"SELECT session_secret FROM settings WHERE id = 1",
	).Scan(&enc); err != nil || !enc.Valid || enc.String == "" {
		return nil
	}
	decoded, err := base64.StdEncoding.DecodeString(enc.String)
	if err != nil {
		return nil
	}
	s.secret = decoded
	return s.secret
}

// ClockFormat returns the stored display clock preference, defaulting to "12h"
// on a row that predates the column or holds anything unrecognised.
func (s *Settings) ClockFormat(ctx context.Context) string {
	var v sql.NullString
	if err := s.r.QueryRowContext(ctx,
		"SELECT clock_format FROM settings WHERE id = 1",
	).Scan(&v); err != nil || !v.Valid || !ValidClockFormat(v.String) {
		return DefaultClockFormat
	}
	return v.String
}

// SetClockFormat stores the display clock preference. Unlike the env-seeded
// runtime knobs in config.Live, this one is persisted, so it survives restarts.
func (s *Settings) SetClockFormat(ctx context.Context, format string) error {
	if !ValidClockFormat(format) {
		return fmt.Errorf("clock_format must be %q or %q", DefaultClockFormat, ClockFormat24h)
	}
	_, err := s.w.ExecContext(ctx,
		"UPDATE settings SET clock_format = ? WHERE id = 1", format,
	)
	return err
}

// LiveOverrides returns the persisted runtime-settings overrides as the raw
// JSON object PUT /api/settings wrote, "{}" when none have been made.
func (s *Settings) LiveOverrides(ctx context.Context) (string, error) {
	var v sql.NullString
	if err := s.r.QueryRowContext(ctx,
		"SELECT live_overrides FROM settings WHERE id = 1",
	).Scan(&v); err != nil {
		return "", err
	}
	if !v.Valid || v.String == "" {
		return "{}", nil
	}
	return v.String, nil
}

// SetLiveOverrides replaces the persisted runtime-settings overrides.
func (s *Settings) SetLiveOverrides(ctx context.Context, raw string) error {
	_, err := s.w.ExecContext(ctx,
		"UPDATE settings SET live_overrides = ? WHERE id = 1", raw,
	)
	return err
}

// LastSeenVersion returns the build version the user has already been shown
// release notes for. Empty means never acknowledged.
func (s *Settings) LastSeenVersion(ctx context.Context) string {
	var v sql.NullString
	if err := s.r.QueryRowContext(ctx,
		"SELECT last_seen_version FROM settings WHERE id = 1",
	).Scan(&v); err != nil || !v.Valid {
		return ""
	}
	return v.String
}

// SetLastSeenVersion records that this build's release notes have been seen.
func (s *Settings) SetLastSeenVersion(ctx context.Context, v string) error {
	_, err := s.w.ExecContext(ctx,
		"UPDATE settings SET last_seen_version = ? WHERE id = 1", strings.TrimSpace(v),
	)
	return err
}

// SeedLastSeenVersion stamps the running version on an instance that has never
// acknowledged one *and* has not finished first-run setup — that combination
// only describes a fresh install, which should not be shown a changelog for a
// release it was never upgraded from. An existing install is left empty so its
// first boot on a release-notes-capable build does offer them.
func (s *Settings) SeedLastSeenVersion(ctx context.Context, v string) error {
	if s.LastSeenVersion(ctx) != "" || s.IsSetupComplete() {
		return nil
	}
	return s.SetLastSeenVersion(ctx, v)
}

// CompleteSetup stores bcrypt-hashed credentials and marks setup as done.
func (s *Settings) CompleteSetup(ctx context.Context, username, plaintext string) error {
	if s.IsSetupComplete() {
		return ErrSetupAlreadyComplete
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(plaintext), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	_, err = s.w.ExecContext(ctx, `
		UPDATE settings SET auth_username = ?, auth_password_hash = ?, setup_completed_at = ?
		WHERE id = 1`,
		strings.ToLower(username), string(hash), time.Now().Unix(),
	)
	return err
}

// ChangeCredentials replaces username and password on an already-configured
// instance and rotates the session secret, signing out every existing session.
func (s *Settings) ChangeCredentials(ctx context.Context, username, plaintext string) error {
	if !s.IsSetupComplete() {
		return ErrSetupNotComplete
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(plaintext), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	enc, secret, err := newSessionSecret()
	if err != nil {
		return err
	}
	if _, err := s.w.ExecContext(ctx, `
		UPDATE settings SET auth_username = ?, auth_password_hash = ?, session_secret = ? WHERE id = 1`,
		strings.ToLower(username), string(hash), enc,
	); err != nil {
		return err
	}
	s.cacheSecret(secret)
	return nil
}

func (s *Settings) cacheSecret(secret []byte) {
	s.mu.Lock()
	s.secret = secret
	s.mu.Unlock()
}

func newSessionSecret() (encoded string, secret []byte, err error) {
	secret = make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", nil, fmt.Errorf("generate secret: %w", err)
	}
	return base64.StdEncoding.EncodeToString(secret), secret, nil
}

// ResetAuth clears credentials so first-run setup is required again.
func (s *Settings) ResetAuth(ctx context.Context) error {
	enc, secret, err := newSessionSecret()
	if err != nil {
		return err
	}
	if _, err := s.w.ExecContext(ctx, `
		UPDATE settings
		SET auth_username = NULL, auth_password_hash = NULL, setup_completed_at = NULL,
			session_secret = ?
		WHERE id = 1`, enc,
	); err != nil {
		return err
	}
	s.cacheSecret(secret)
	return nil
}

// ensureSecret generates and persists a 32-byte random session secret if one
// does not already exist. Called once from Open after repos are initialized.
func (s *Settings) ensureSecret(ctx context.Context) error {
	var enc sql.NullString
	if err := s.w.QueryRowContext(ctx,
		"SELECT session_secret FROM settings WHERE id = 1",
	).Scan(&enc); err != nil {
		return err
	}
	if enc.Valid && enc.String != "" {
		return nil
	}

	fresh, _, err := newSessionSecret()
	if err != nil {
		return err
	}
	_, err = s.w.ExecContext(ctx,
		"UPDATE settings SET session_secret = ? WHERE id = 1", fresh,
	)
	return err
}

// QueuePause is the operator's hold on the encode queue. A pause with a nil
// ResumeAt lasts until it is lifted by hand; one with ResumeAt lapses on its
// own at that unix time.
type QueuePause struct {
	Paused   bool
	ResumeAt *int64
}

// ActiveAt reports whether the pause still holds the queue at now (unix).
func (p QueuePause) ActiveAt(now int64) bool {
	return p.Paused && (p.ResumeAt == nil || now < *p.ResumeAt)
}

// QueuePause returns the stored queue pause.
func (s *Settings) QueuePause(ctx context.Context) (QueuePause, error) {
	var paused bool
	var resume sql.NullInt64
	if err := s.r.QueryRowContext(ctx,
		"SELECT queue_paused, queue_resume_at FROM settings WHERE id = 1",
	).Scan(&paused, &resume); err != nil {
		return QueuePause{}, err
	}
	p := QueuePause{Paused: paused}
	if resume.Valid {
		p.ResumeAt = &resume.Int64
	}
	return p, nil
}

// SetQueuePause replaces the stored queue pause. The zero value resumes.
func (s *Settings) SetQueuePause(ctx context.Context, p QueuePause) error {
	var resume any
	if p.Paused && p.ResumeAt != nil {
		resume = *p.ResumeAt
	}
	_, err := s.w.ExecContext(ctx,
		"UPDATE settings SET queue_paused = ?, queue_resume_at = ? WHERE id = 1",
		p.Paused, resume,
	)
	return err
}
