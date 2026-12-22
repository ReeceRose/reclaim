package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"

	_ "modernc.org/sqlite"
)

// MediaStatusActive and MediaStatusMissing are the two lifecycle states of a
// media_files row. Active means the file exists on disk; missing means it was
// not seen on the last scan (soft-delete — row is kept for history).
const (
	MediaStatusActive  = "active"
	MediaStatusMissing = "missing"
)

// LibraryTypeMovies and LibraryTypeTV are the two values for media_files.library_type,
// determined at scan time by which root the file is under.
const (
	LibraryTypeMovies = "movies"
	LibraryTypeTV     = "tv"
)

// Store is the single top-level handle to the database.
// Callers access domain state through the typed sub-stores;
// the underlying connection pools are not exposed.
type Store struct {
	Media    *Media
	Jobs     *Jobs
	Profiles *Profiles
	Scans    *Scans
	Settings *Settings
	Stats    *Stats
	Events   *Events
	Metadata *Metadata
	Savings  *Savings

	SavingsModel *SavingsModel

	w *sql.DB
	r *sql.DB
}

func Open(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, fmt.Errorf("create db dir: %w", err)
	}

	dsn := buildDSN(path)

	w, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open write pool: %w", err)
	}
	w.SetMaxOpenConns(1)

	r, err := sql.Open("sqlite", dsn)
	if err != nil {
		w.Close()
		return nil, fmt.Errorf("open read pool: %w", err)
	}
	r.SetMaxOpenConns(25)

	s := &Store{
		w:        w,
		r:        r,
		Media:    &Media{r: r, w: w},
		Jobs:     &Jobs{r: r, w: w},
		Profiles: &Profiles{r: r, w: w},
		Scans:    &Scans{r: r, w: w},
		Settings: &Settings{r: r, w: w},
		Stats:    &Stats{r: r, w: w},
		Events:   &Events{r: r, w: w},
		Metadata: &Metadata{r: r, w: w},
		Savings:  &Savings{r: r, w: w},
	}
	s.SavingsModel = &SavingsModel{jobs: s.Jobs, media: s.Media, stats: s.Stats, profiles: s.Profiles}

	if err := runMigrations(w); err != nil {
		s.Close()
		return nil, fmt.Errorf("migrate: %w", err)
	}
	if err := s.Settings.ensureSecret(context.Background()); err != nil {
		s.Close()
		return nil, fmt.Errorf("ensure session secret: %w", err)
	}
	if err := s.bootstrapIfNeeded(context.Background()); err != nil {
		s.Close()
		return nil, fmt.Errorf("bootstrap: %w", err)
	}
	if _, err := s.SavingsModel.Refresh(context.Background()); err != nil {
		s.Close()
		return nil, fmt.Errorf("refresh savings model: %w", err)
	}

	return s, nil
}

func (s *Store) Close() error {
	return errors.Join(s.w.Close(), s.r.Close())
}

// Version returns the highest applied migration version.
func (s *Store) Version() (int64, error) {
	return migrationVersion(s.r)
}

// CommitEncodeSwap atomically updates the media row after a verified filesystem
// swap, marks the job completed, and inserts a job_completed event. The swap
// must already have succeeded — a DB failure here leaves the file encoded on
// disk with the job still in verifying for reconcile to retry. newPath is where
// the encode landed when it moved to another container, "" when it replaced
// the original in place.
func (s *Store) CommitEncodeSwap(ctx context.Context, fileID, jobID int64, newPath string, newSize int64, newFingerprint string, completedAt int64, message, meta string) (int64, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	codec, err := s.Jobs.encodeCodecTx(ctx, tx, jobID)
	if err != nil {
		return 0, err
	}
	if err := s.Savings.RecordTx(ctx, tx, jobID, newSize, completedAt); err != nil {
		return 0, err
	}
	if err := s.Media.ReplaceWithEncodedTx(ctx, tx, fileID, newPath, newSize, newFingerprint, codec, completedAt); err != nil {
		return 0, err
	}
	if err := s.Jobs.MarkCompletedTx(ctx, tx, jobID, newSize, completedAt); err != nil {
		return 0, err
	}
	id, err := s.Events.InsertTx(ctx, tx, EventJobCompleted, SeverityInfo, message, meta)
	if err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// CompleteJob atomically marks a job completed and inserts a job_completed
// event in the same transaction. Returns the new event ID for broadcasting.
func (s *Store) CompleteJob(ctx context.Context, jobID, outputSize, completedAt int64, message, meta string) (int64, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if err := s.Jobs.MarkCompletedTx(ctx, tx, jobID, outputSize, completedAt); err != nil {
		return 0, err
	}
	id, err := s.Events.InsertTx(ctx, tx, EventJobCompleted, SeverityInfo, message, meta)
	if err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// FailJob atomically marks a job failed and inserts a job_failed event.
// Returns the new event ID for broadcasting.
func (s *Store) FailJob(ctx context.Context, jobID int64, errMsg string, failedAt int64, eventMsg, meta string) (int64, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if err := s.Jobs.MarkFailedTx(ctx, tx, jobID, errMsg, failedAt); err != nil {
		return 0, err
	}
	id, err := s.Events.InsertTx(ctx, tx, EventJobFailed, SeverityError, eventMsg, meta)
	if err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// SkipJob marks a verifying job skipped and records why. originalSize is the
// source size it was measured against: a skip excludes the file from the
// candidates only while the file is still that size.
func (s *Store) SkipJob(ctx context.Context, jobID, originalSize, outputSize int64, reason string, at int64, meta string) (int64, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if err := terminalTx(ctx, tx, jobID, "skipped", []string{"verifying"},
		"original_size_bytes = ?, output_size_bytes = ?, error_message = ?, completed_at = ?, output_path = NULL",
		originalSize, outputSize, reason, at,
	); err != nil {
		return 0, err
	}
	id, err := s.Events.InsertTx(ctx, tx, EventJobSkipped, SeverityInfo, reason, meta)
	if err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// CancelJob atomically marks a job cancelled and inserts a job_cancelled event.
// Returns the new event ID for broadcasting.
func (s *Store) CancelJob(ctx context.Context, jobID, cancelledAt int64, meta string) (int64, error) {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if err := s.Jobs.MarkCancelledTx(ctx, tx, jobID, cancelledAt); err != nil {
		return 0, err
	}
	id, err := s.Events.InsertTx(ctx, tx, EventJobCancelled, SeverityInfo, "Job cancelled", meta)
	if err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// CancelQueuedJobs cancels every job in ids that is still queued, in one
// transaction with a single job_cancelled event covering them all — a bulk
// cancel of a few hundred jobs should not bury the event log. Running jobs are
// left alone: stopping one means killing ffmpeg, which is the worker's job.
// Returns how many were cancelled and the event id (0 when none were).
func (s *Store) CancelQueuedJobs(ctx context.Context, ids []int64, cancelledAt int64) (int, int64, error) {
	if len(ids) == 0 {
		return 0, 0, nil
	}
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback()

	args := make([]any, 0, len(ids)+1)
	args = append(args, cancelledAt)
	for _, id := range ids {
		args = append(args, id)
	}
	res, err := tx.ExecContext(ctx,
		`UPDATE transcode_jobs SET status = 'cancelled', completed_at = ?
		 WHERE status = 'queued' AND id IN (`+placeholders(len(ids))+`)`, args...)
	if err != nil {
		return 0, 0, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, 0, err
	}
	if n == 0 {
		return 0, 0, nil
	}
	title := "Cancelled " + strconv.FormatInt(n, 10) + " queued jobs"
	if n == 1 {
		title = "Job cancelled"
	}
	eventID, err := s.Events.InsertTx(ctx, tx, EventJobCancelled, SeverityInfo, title,
		`{"count":`+strconv.FormatInt(n, 10)+`}`)
	if err != nil {
		return 0, 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, 0, err
	}
	return int(n), eventID, nil
}

// buildDSN embeds SQLite PRAGMAs as URI query parameters so they are applied
// to every connection the pool opens — not just the first.
// RawQuery is set directly (not via url.Values) to avoid percent-encoding the
// parentheses that the _pragma parameter syntax requires.
func buildDSN(path string) string {
	u := &url.URL{Scheme: "file", Path: path}
	u.RawQuery = "_pragma=journal_mode(WAL)" +
		"&_pragma=busy_timeout(5000)" +
		"&_pragma=foreign_keys(ON)" +
		"&_pragma=synchronous(NORMAL)"
	return u.String()
}

// rowScanner is satisfied by both *sql.Row and *sql.Rows, letting a single
// scan function handle both single-row queries and iteration loops.
type rowScanner interface {
	Scan(dest ...any) error
}

// ctxRowQuerier is satisfied by both *sql.DB and *sql.Tx, letting helpers run a
// single-row query against either a pool or an open transaction.
type ctxRowQuerier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// btoi converts a bool to the 0/1 integer SQLite expects for boolean columns.
func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}
