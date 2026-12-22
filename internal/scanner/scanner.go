package scanner

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/fsnotify/fsnotify"

	"reclaim/internal/config"
	"reclaim/internal/ffprobe"
	"reclaim/internal/media"
	"reclaim/internal/store"
)

// Broadcaster is the WS hub slice the scanner pushes scan + event notifications
// to. Satisfied by api.Hub; an interface so the scanner is testable without a
// real hub.
type Broadcaster interface {
	Broadcast(event string, data any)
	ScanStarted(kind string)
	ScanCompleted(data map[string]any)
	ScanFailed(errMsg string)
}

// CandidateNotifier receives the IDs of media rows the scanner inserted, so the
// new arrivals among them can be announced as one batch. Satisfied by
// notify.Notifier; an interface so the scanner stays testable without it.
type CandidateNotifier interface {
	Add(ids ...int64)
	Discard(ids ...int64)
}

// Scan trigger values passed to Scan and recorded in scan_runs.
const (
	TriggerStartup   = "startup"
	TriggerScheduled = "scheduled"
	TriggerManual    = "manual"
)

// Scan kinds sent in scan_started WS payloads and POST /api/scan responses.
const (
	ScanKindIncremental = "incremental"
	ScanKindFull        = "full"
)

// ErrScanInProgress is returned when a scan is requested while another is active.
var ErrScanInProgress = errors.New("scan already in progress")

const scanProgressMinInterval = time.Second

const probeTimeout = 60 * time.Second

// ScanKind returns the wire kind for a scan given whether it is forced (full).
func ScanKind(force bool) string {
	if force {
		return ScanKindFull
	}
	return ScanKindIncremental
}

var mediaExtensions = map[string]struct{}{
	".mkv": {}, ".mp4": {}, ".avi": {}, ".m4v": {},
	".ts": {}, ".wmv": {}, ".mov": {}, ".flv": {},
	".webm": {}, ".m2ts": {}, ".mpg": {}, ".mpeg": {},
}

func isMediaFile(path string) bool {
	if media.IsReclaimArtifact(path) {
		return false
	}
	ext := strings.ToLower(filepath.Ext(path))
	_, ok := mediaExtensions[ext]
	return ok
}

// ProbeFunc is the probe function used by the scanner. Defaults to ffprobe.Probe;
// injectable for testing.
type ProbeFunc func(ctx context.Context, path string) (*ffprobe.Result, error)

// Scanner indexes media files, maintains the DB, and drives the fsnotify watcher.
type Scanner struct {
	store    *store.Store
	roots    map[string]string // mountPath -> libraryType
	hub      Broadcaster       // nil-safe; set via SetBroadcaster
	notifier CandidateNotifier // nil-safe; set via SetNotifier

	probeFunc    ProbeFunc
	scanInterval time.Duration
	scanAnchor   string

	// scanIntervalFn / scanAnchorFn / locationFn return the current scheduled-
	// rescan interval, anchor time, and the zone the anchor is read in. They
	// default to the boot values but can be backed by the live config so a
	// settings change reschedules without a restart.
	scanIntervalFn func() time.Duration
	scanAnchorFn   func() string
	locationFn     func() *time.Location

	// missingRetentionFn returns how long a soft-deleted row is kept before the
	// post-scan cleanup hard-deletes it. Zero disables the cleanup.
	missingRetentionFn func() time.Duration

	// replaceLookbackFn returns how long after a file goes missing a newly
	// indexed copy of the same content still counts as its replacement. Zero
	// disables replacement matching.
	replaceLookbackFn func() time.Duration

	// probe bounds concurrent ffprobe subprocesses across every probe entry point
	// (walk, fsnotify watcher, scheduled/manual scans). Capacity comes from the
	// live config when wired via WithLiveConfig. The limit exists to spare the
	// NAS/storage, not Go — goroutines fan out freely and queue here before
	// touching disk.
	probe *probeGate

	// scanMu / scanRunning serialize Scan and StartScan so startup, scheduled,
	// and manual triggers cannot overlap.
	scanMu      sync.Mutex
	scanRunning bool

	// fsnotify watcher and per-path debounce timers
	watcher        *fsnotify.Watcher
	debounceDur    time.Duration // for create/modify events
	debounceRemDur time.Duration // for remove/rename events (slightly longer)
	timerMu        sync.Mutex
	probeTimers    map[string]*time.Timer
	removeTimers   map[string]*time.Timer
}

// Option is a functional option for New.
type Option func(*Scanner)

// WithProbeFunc overrides the probe function (use in tests to avoid ffprobe dependency).
func WithProbeFunc(fn ProbeFunc) Option {
	return func(s *Scanner) { s.probeFunc = fn }
}

// SetBroadcaster wires the hub after construction. Used in main.go where the
// API server (and its hub) is created after the scanner.
func (s *Scanner) SetBroadcaster(b Broadcaster) { s.hub = b }

// SetNotifier wires the new-candidate notifier after construction. Call before
// Start.
func (s *Scanner) SetNotifier(n CandidateNotifier) { s.notifier = n }

func (s *Scanner) tvRoot() string {
	for path, lt := range s.roots {
		if lt == store.LibraryTypeTV {
			return path
		}
	}
	return ""
}

// WithDebounceDur overrides the debounce window (use in tests to avoid 30s waits).
// The remove debounce is set to dur+5s so creates settle before vanished checks run.
func WithDebounceDur(dur time.Duration) Option {
	return func(s *Scanner) {
		s.debounceDur = dur
		s.debounceRemDur = dur + 5*time.Second
	}
}

// liveScanConfig is the subset of config.Live the scanner reads. Declared here
// rather than importing config.Live directly so the option stays test-friendly.
type liveScanConfig interface {
	ScanInterval() time.Duration
	ScanAnchor() string
	ProbeConcurrency() int
	MissingRetention() time.Duration
	ReplaceLookback() time.Duration
	Location() *time.Location
}

// WithLiveConfig backs the scheduled-rescan interval, anchor, timezone, probe
// concurrency, missing-file retention, and replacement lookback with the live
// config so PUT /api/settings takes effect without a restart.
func WithLiveConfig(live liveScanConfig) Option {
	return func(s *Scanner) {
		s.scanIntervalFn = live.ScanInterval
		s.scanAnchorFn = live.ScanAnchor
		s.locationFn = live.Location
		s.probe.capFn = live.ProbeConcurrency
		s.missingRetentionFn = live.MissingRetention
		s.replaceLookbackFn = live.ReplaceLookback
	}
}

// nextScanDelay is the wait until the next scheduled scan, with the anchor read
// in the configured zone rather than the (UTC) process clock.
func (s *Scanner) nextScanDelay() time.Duration {
	loc := time.UTC
	if s.locationFn != nil {
		if l := s.locationFn(); l != nil {
			loc = l
		}
	}
	return durationUntilNext(time.Now().In(loc), s.scanIntervalFn(), s.scanAnchorFn())
}

// durationUntilNext returns the wait time until the next clock-aligned scan.
// The interval is anchored to anchorHHMM (e.g. "00:00") so scans recur at
// predictable wall-clock times regardless of when the container started.
func durationUntilNext(now time.Time, interval time.Duration, anchorHHMM string) time.Duration {
	if interval <= 0 {
		interval = 24 * time.Hour
	}
	var h, m int
	fmt.Sscanf(anchorHHMM, "%d:%d", &h, &m) //nolint:errcheck — validated on write
	anchorToday := time.Date(now.Year(), now.Month(), now.Day(), h, m, 0, 0, now.Location())
	elapsed := now.Sub(anchorToday) % interval
	if elapsed < 0 {
		elapsed += interval
	}
	remaining := interval - elapsed
	if remaining == 0 {
		remaining = interval
	}
	return remaining
}

// New creates a Scanner. Call Start to activate the watcher and scheduled rescan.
func New(st *store.Store, cfg *config.Config, opts ...Option) (*Scanner, error) {
	w, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	bootProbeConcurrency := cfg.ProbeConcurrency
	bootMissingRetention := cfg.MissingRetention
	bootReplaceLookback := cfg.ReplaceLookback
	s := &Scanner{
		store: st,
		roots: map[string]string{
			cfg.MoviesPath: store.LibraryTypeMovies,
			cfg.TVPath:     store.LibraryTypeTV,
		},
		probeFunc:      ffprobe.Probe,
		probe:          newProbeGate(func() int { return bootProbeConcurrency }),
		scanInterval:   cfg.ScanInterval,
		scanAnchor:     cfg.ScanAnchor,
		watcher:        w,
		debounceDur:    30 * time.Second,
		debounceRemDur: 35 * time.Second,
		probeTimers:    make(map[string]*time.Timer),
		removeTimers:   make(map[string]*time.Timer),
	}
	for _, o := range opts {
		o(s)
	}
	if s.scanIntervalFn == nil {
		s.scanIntervalFn = func() time.Duration { return s.scanInterval }
	}
	if s.scanAnchorFn == nil {
		s.scanAnchorFn = func() string { return s.scanAnchor }
	}
	if s.missingRetentionFn == nil {
		s.missingRetentionFn = func() time.Duration { return bootMissingRetention }
	}
	if s.replaceLookbackFn == nil {
		s.replaceLookbackFn = func() time.Duration { return bootReplaceLookback }
	}
	if s.locationFn == nil {
		bootLocation := cfg.Location
		if bootLocation == nil {
			bootLocation = time.UTC
		}
		s.locationFn = func() *time.Location { return bootLocation }
	}
	return s, nil
}

func (s *Scanner) tryBeginScan() bool {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()
	if s.scanRunning {
		return false
	}
	s.scanRunning = true
	return true
}

func (s *Scanner) endScan() {
	s.scanMu.Lock()
	s.scanRunning = false
	s.scanMu.Unlock()
}

// Scan runs one complete diff scan. trigger describes the initiating action
// ("startup", "scheduled", "manual"). force skips the (size, mtime) equality
// check and re-probes every file. Returns ErrScanInProgress if another scan
// is already running.
func (s *Scanner) Scan(ctx context.Context, trigger string, force bool) (*store.ScanRun, error) {
	if !s.tryBeginScan() {
		return nil, ErrScanInProgress
	}
	defer s.endScan()
	return s.scanWithLifecycle(ctx, trigger, force)
}

// StartScan begins a scan in the background. Returns ErrScanInProgress without
// starting when a scan is already active. Used by the API so 409 can be
// returned before the handler exits.
func (s *Scanner) StartScan(ctx context.Context, trigger string, force bool) error {
	if !s.tryBeginScan() {
		return ErrScanInProgress
	}
	go func() {
		defer s.endScan()
		if _, err := s.scanWithLifecycle(ctx, trigger, force); err != nil {
			slog.Error("scanner: scan failed", "trigger", trigger, "err", err)
		}
	}()
	return nil
}

func (s *Scanner) scanWithLifecycle(ctx context.Context, trigger string, force bool) (*store.ScanRun, error) {
	kind := ScanKind(force)
	if s.hub != nil {
		s.hub.ScanStarted(kind)
	}

	run, err := s.scan(ctx, trigger, force)

	if s.hub != nil {
		if err != nil {
			s.hub.ScanFailed(err.Error())
		} else {
			s.hub.ScanCompleted(map[string]any{
				"scan_run_id":   run.ID,
				"files_scanned": run.FilesScanned,
				"files_added":   run.FilesAdded,
				"files_updated": run.FilesUpdated,
				"files_moved":   run.FilesMoved,
				"files_removed": run.FilesRemoved,
				"errors":        run.Errors,
			})
		}
	}
	return run, err
}

func (s *Scanner) scan(ctx context.Context, trigger string, force bool) (*store.ScanRun, error) {
	startedAt := time.Now().Unix()
	runID, err := s.store.Scans.Create(ctx, trigger, startedAt)
	if err != nil {
		return nil, err
	}

	known, err := s.store.Media.ActiveFileSummaries(ctx)
	if err != nil {
		return nil, err
	}

	var (
		seen, scanned, added, updated, moved, removed, errs int64
	)

	var progressMu sync.Mutex
	var lastProgress time.Time
	emitProgress := func(flush bool) {
		if s.hub == nil {
			return
		}
		now := time.Now()
		progressMu.Lock()
		if !flush && !lastProgress.IsZero() && now.Sub(lastProgress) < scanProgressMinInterval {
			progressMu.Unlock()
			return
		}
		lastProgress = now
		progressMu.Unlock()

		filesScanned := atomic.LoadInt64(&scanned)
		filesAdded := atomic.LoadInt64(&added)
		filesUpdated := atomic.LoadInt64(&updated)
		filesRemoved := atomic.LoadInt64(&removed)
		filesMoved := atomic.LoadInt64(&moved)
		errorCount := atomic.LoadInt64(&errs)
		s.hub.Broadcast("scan_progress", map[string]any{
			"scan_run_id":     runID,
			"kind":            ScanKind(force),
			"trigger":         trigger,
			"started_at":      startedAt,
			"files_seen":      atomic.LoadInt64(&seen),
			"files_processed": filesScanned + filesAdded + filesUpdated + errorCount,
			"files_scanned":   filesScanned,
			"files_added":     filesAdded,
			"files_updated":   filesUpdated,
			"files_moved":     filesMoved,
			"files_removed":   filesRemoved,
			"errors":          errorCount,
		})
	}

	// seenPaths is written only in the sequential WalkDir callback, so no mutex needed.
	seenPaths := make(map[string]struct{})

	// newlyInserted maps fingerprint -> {id, path} for files inserted this scan;
	// written by probe goroutines → protected by newMu. newIDs is the same set
	// of inserts as a plain list, kept for the new-candidate notification (which
	// needs every insert, including the ones with no fingerprint).
	type newInsert struct {
		id   int64
		path string
	}
	newlyInserted := make(map[string]newInsert)
	var newIDs []int64
	var newMu sync.Mutex

	type probeWork struct {
		path  string
		lt    string
		size  int64
		mtime int64
		rec   *store.FileSummary
	}

	workerN := s.probe.capacity()
	tasks := make(chan probeWork, workerN*2)
	var poolWg sync.WaitGroup
	for range workerN {
		poolWg.Add(1)
		go func() {
			defer poolWg.Done()
			for task := range tasks {
				fp, newID, isNew := s.probeAndStore(ctx, task.path, task.lt, task.size, task.mtime, task.rec)
				if newID < 0 {
					atomic.AddInt64(&errs, 1)
					emitProgress(false)
					continue
				}
				if isNew {
					atomic.AddInt64(&added, 1)
					newMu.Lock()
					newIDs = append(newIDs, newID)
					if fp != "" {
						newlyInserted[fp] = newInsert{id: newID, path: task.path}
					}
					newMu.Unlock()
				} else {
					atomic.AddInt64(&updated, 1)
				}
				emitProgress(false)
			}
		}()
	}

	// Paths the walk could not read. A file below one was not seen, but that says
	// nothing about whether it still exists.
	var unreadable []string

	for root, libraryType := range s.roots {
		lt := libraryType // capture
		if s.rootLooksUnmounted(root, known) {
			slog.Error("scanner: library folder is empty but had indexed files; treating it as unmounted", "root", root)
			unreadable = append(unreadable, root)
			atomic.AddInt64(&errs, 1)
			emitProgress(false)
			continue
		}
		werr := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				slog.Warn("scanner: walk error", "path", path, "err", err)
				unreadable = append(unreadable, path)
				atomic.AddInt64(&errs, 1)
				emitProgress(false)
				return nil
			}
			if d.IsDir() {
				return nil
			}
			if !isMediaFile(path) {
				return nil
			}
			atomic.AddInt64(&seen, 1)

			info, err := d.Info()
			if err != nil {
				slog.Warn("scanner: stat error", "path", path, "err", err)
				unreadable = append(unreadable, path)
				atomic.AddInt64(&errs, 1)
				emitProgress(false)
				return nil
			}

			seenPaths[path] = struct{}{}
			size := info.Size()
			mtime := info.ModTime().Unix()
			rec := known[path]

			if !force && rec != nil && !rec.ProbeFailed && rec.SizeBytes == size && rec.Mtime == mtime {
				if links := media.LinkCount(info); links != rec.LinkCount {
					if err := s.store.Media.SetLinkCount(ctx, rec.ID, links); err != nil {
						slog.Warn("scanner: store link count", "path", path, "err", err)
					}
				}
				atomic.AddInt64(&scanned, 1)
				emitProgress(false)
				return nil
			}

			select {
			case tasks <- probeWork{path: path, lt: lt, size: size, mtime: mtime, rec: rec}:
			case <-ctx.Done():
				return ctx.Err()
			}

			return nil
		})
		if werr != nil {
			slog.Error("scanner: walk failed", "root", root, "err", werr)
			unreadable = append(unreadable, root)
			atomic.AddInt64(&errs, 1)
			emitProgress(false)
		}
	}

	close(tasks)
	poolWg.Wait()

	if ctx.Err() != nil {
		return nil, ctx.Err()
	}

	// Vanished paths: a rename (same bytes elsewhere), a container swap (same
	// name, new bytes), or a genuine delete. All inserts are done by now, so
	// both lookups can see rows added during this scan.
	//
	// Unlike the counters above, these are written only here, sequentially.
	// supersededNew holds the surviving rows of a supersede: those were inserted
	// this scan, but they are the same content in a new container rather than an
	// arrival, so they must not be announced as new candidates.
	superseded := 0
	supersededNew := make(map[int64]struct{})
	for path, rec := range known {
		if _, seen := seenPaths[path]; seen {
			continue
		}
		if underAny(path, unreadable) || !s.stillVanished(ctx, path, rec.ID) {
			continue
		}

		// Without a fingerprint we can't tell a rename from a delete, so those
		// rows skip straight to the path-based check below.
		if rec.Fingerprint != "" {
			ni, wasInserted := newlyInserted[rec.Fingerprint]
			if wasInserted {
				if merr := s.store.Media.RecordMove(ctx, rec.ID, ni.id, ni.path, s.replaceKeyFor(ni.path, s.libraryTypeFor(ni.path))); errors.Is(merr, store.ErrJobInFlight) {
					slog.Info("scanner: move deferred while the file encodes", "from", path, "to", ni.path)
				} else if merr != nil {
					slog.Error("scanner: record move", "from", path, "to", ni.path, "err", merr)
					atomic.AddInt64(&errs, 1)
				} else {
					atomic.AddInt64(&moved, 1)
				}
				emitProgress(false)
				continue
			}

			// Fall back to DB lookup in case the new path was already present from a
			// previous scan (e.g. watcher probed it before this diff ran).
			newFile, ferr := s.store.Media.GetByFingerprintOtherThan(ctx, rec.Fingerprint, rec.ID)
			if ferr == nil {
				if merr := s.store.Media.RecordMove(ctx, rec.ID, newFile.ID, newFile.Path, s.replaceKeyFor(newFile.Path, newFile.LibraryType)); errors.Is(merr, store.ErrJobInFlight) {
					slog.Info("scanner: move deferred while the file encodes", "from", path, "to", newFile.Path)
				} else if merr != nil {
					slog.Error("scanner: record move (db lookup)", "from", path, "to", newFile.Path, "err", merr)
					atomic.AddInt64(&errs, 1)
				} else {
					atomic.AddInt64(&moved, 1)
				}
				emitProgress(false)
				continue
			}
		}

		// Same name, different container: an out-of-band re-encode replaced the
		// file instead of moving it, so the fingerprint checks above could never
		// match. Counted as a move — the file is reconciled, not lost.
		if newFile := s.supersede(ctx, path, rec.ID); newFile != nil {
			superseded++
			supersededNew[newFile.ID] = struct{}{}
			atomic.AddInt64(&moved, 1)
			emitProgress(false)
			continue
		}

		if merr := s.store.Media.MarkMissing(ctx, rec.ID, s.replaceKeyFor(path, s.libraryTypeFor(path))); merr != nil {
			slog.Error("scanner: mark missing", "path", path, "err", merr)
			atomic.AddInt64(&errs, 1)
		} else {
			atomic.AddInt64(&removed, 1)
		}
		emitProgress(false)
	}

	// Reconcile incrementally-maintained library_stats against the source of
	// truth after force rescans (which re-probe everything) and after scheduled
	// rescans (drift guard: incremental deltas can accumulate errors over time).
	if force || trigger == TriggerScheduled {
		if err := s.store.Stats.Recompute(ctx); err != nil {
			slog.Error("scanner: stats recompute", "err", err)
			atomic.AddInt64(&errs, 1)
		}
	}
	emitProgress(true)

	now := time.Now().Unix()
	run := &store.ScanRun{
		ID:           runID,
		Trigger:      trigger,
		StartedAt:    startedAt,
		CompletedAt:  &now,
		FilesScanned: int(atomic.LoadInt64(&scanned)),
		FilesAdded:   int(atomic.LoadInt64(&added)),
		FilesUpdated: int(atomic.LoadInt64(&updated)),
		FilesMoved:   int(atomic.LoadInt64(&moved)),
		FilesRemoved: int(atomic.LoadInt64(&removed)),
		Errors:       int(atomic.LoadInt64(&errs)),
	}
	if err := s.store.Scans.Complete(ctx, run); err != nil {
		slog.Error("scanner: complete scan_run", "id", runID, "err", err)
	}

	severity := store.SeverityInfo
	if run.Errors > 0 {
		severity = store.SeverityError
	}
	scanMsg := scanEventMessage(run)
	switch n := len(unreadable); {
	case n == 1:
		scanMsg += fmt.Sprintf(". Couldn't read %s, so its files were left as they were", unreadable[0])
	case n > 1:
		scanMsg += fmt.Sprintf(". Couldn't read %s and %d more, so their files were left as they were", unreadable[0], n-1)
	}
	scanMeta := scanJsonMeta(map[string]any{
		"scan_run_id":   run.ID,
		"files_scanned": run.FilesScanned,
		"files_added":   run.FilesAdded,
		"files_updated": run.FilesUpdated,
		"files_moved":   run.FilesMoved,
		"files_removed": run.FilesRemoved,
		"errors":        run.Errors,
		"trigger":       run.Trigger,
		"unreadable":    unreadable[:min(len(unreadable), 10)],
	})
	eventID, err := s.store.Events.Insert(ctx, store.EventScanCompleted, severity, scanMsg, scanMeta)
	if err != nil {
		slog.Error("scanner: scan event", "err", err)
	} else if s.hub != nil {
		s.hub.Broadcast("event_created", scanEventBroadcast(eventID, severity, scanMsg, scanMeta))
	}

	// One event for the whole batch: a library first indexed after an external
	// transcode pass can supersede hundreds of rows, and that many entries would
	// bury everything else in the activity feed.
	if superseded > 0 {
		msg := fmt.Sprintf("Superseded %d file(s) replaced in a different container", superseded)
		s.emitSupersededEvent(ctx, msg, scanJsonMeta(map[string]any{
			"scan_run_id": runID,
			"superseded":  superseded,
			"trigger":     "scan",
		}))
	}

	// Delete-and-redownload pairs, matched from the arrival side: the vanished
	// loop above has just stamped this scan's disappearances with their content
	// identity, so a file deleted and re-acquired between two scans reconciles
	// here alongside one that was already missing when the scan began.
	var replaced []replacement
	var net int64
	for _, r := range s.matchReplacements(ctx, newIDs, supersededNew) {
		// Consumed either way: a folded arrival's row no longer exists, so it is
		// no more an arrival to announce than the surviving half of a supersede.
		supersededNew[r.newID] = struct{}{}
		if r.returned {
			continue
		}
		replaced = append(replaced, r)
		net += r.delta
	}
	if len(replaced) > 0 {
		s.emitFileEvent(ctx, store.EventFileReplaced,
			replacedEventMessage(len(replaced), net),
			scanJsonMeta(map[string]any{
				"scan_run_id": runID,
				"replaced":    len(replaced),
				"bytes_delta": net,
				"trigger":     "scan",
			}))
	}

	// Queued after the reconciliation loop so renames, container swaps, and
	// replacements have already been folded away — what's left is genuinely new.
	s.queueCandidateNotice(ctx, runID, newIDs, supersededNew)

	// Cleanup runs after the scan event so the two read in order in the activity
	// feed, and only once the diff has had its chance to resurrect rows — a file
	// that reappeared on this pass is active again and no longer a candidate.
	if len(unreadable) == 0 {
		s.pruneMissing(ctx)
	} else {
		slog.Warn("scanner: skipped missing-file cleanup because part of the library was unreadable", "paths", len(unreadable))
	}

	slog.Info("scan complete",
		"trigger", trigger,
		"scanned", run.FilesScanned,
		"added", run.FilesAdded,
		"updated", run.FilesUpdated,
		"moved", run.FilesMoved,
		"removed", run.FilesRemoved,
		"errors", run.Errors,
	)
	return run, nil
}

// rootLooksUnmounted reports whether root is an empty directory that several
// indexed files should be in, which is what a mountpoint looks like while its
// share is down.
func (s *Scanner) rootLooksUnmounted(root string, known map[string]*store.FileSummary) bool {
	entries, err := os.ReadDir(root)
	if err != nil || len(entries) > 0 {
		return false
	}
	n := 0
	for path := range known {
		if underAny(path, []string{root}) {
			if n++; n > 1 {
				return true
			}
		}
	}
	return false
}

func underAny(path string, dirs []string) bool {
	for _, d := range dirs {
		if path == d || strings.HasPrefix(path, strings.TrimSuffix(d, string(os.PathSeparator))+string(os.PathSeparator)) {
			return true
		}
	}
	return false
}

// stillVanished re-checks a path the walk did not see against the disk and the
// row as they are now. During a long scan the file can come back, and an encode
// or the watcher can move the row to another path.
func (s *Scanner) stillVanished(ctx context.Context, path string, id int64) bool {
	if _, err := os.Lstat(path); !errors.Is(err, fs.ErrNotExist) {
		return false
	}
	f, err := s.store.Media.GetByID(ctx, id)
	return err == nil && f.Path == path && f.Status == store.MediaStatusActive
}

// queueCandidateNotice hands this scan's inserts to the notifier, which batches
// them and announces the ones that are still re-encode candidates once the
// library goes quiet.
//
// The first scan an instance ever completes is skipped: on a fresh install every
// file in the library is an insert, and "your 12,000 files are candidates" is
// the library baseline, not news. Every later scan — including the startup scan
// after a restart — notifies normally.
func (s *Scanner) queueCandidateNotice(ctx context.Context, runID int64, newIDs []int64, superseded map[int64]struct{}) {
	if s.notifier == nil || len(newIDs) == 0 {
		return
	}

	prior, err := s.store.Scans.CompletedBefore(ctx, runID)
	if err != nil {
		// Without the count there is no way to tell a baseline from an arrival,
		// so stay quiet rather than risk announcing a whole library.
		slog.Warn("scanner: count earlier scans for notification", "err", err)
		return
	}
	if prior == 0 {
		slog.Info("scanner: baseline scan — new-candidate notification skipped", "inserted", len(newIDs))
		return
	}

	ids := make([]int64, 0, len(newIDs))
	for _, id := range newIDs {
		if _, skip := superseded[id]; skip {
			continue
		}
		ids = append(ids, id)
	}
	s.notifier.Add(ids...)
}

// probeAndStore probes path and inserts or updates the DB row.
// Returns the fingerprint, the row ID (or -1 on error), and whether it was a new insert.
func (s *Scanner) probeAndStore(
	ctx context.Context,
	path, libraryType string,
	size, mtime int64,
	existing *store.FileSummary,
) (fp string, rowID int64, isNew bool) {
	// Hold a semaphore slot for the whole probe: both ffprobe and the fingerprint
	// read below hit storage, so bounding the pair is what actually protects the
	// NAS. The DB write is already serialized by the single-writer pool, so
	// keeping it inside the slot is harmless and keeps this the one chokepoint
	// every entry point passes through.
	if err := s.probe.acquire(ctx); err != nil {
		return "", -1, false
	}
	defer s.probe.release()

	probeCtx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	result, err := s.probeFunc(probeCtx, path)

	unchanged := existing != nil && existing.SizeBytes == size && existing.Mtime == mtime
	if err != nil && (ctx.Err() != nil || (unchanged && !existing.ProbeFailed)) {
		slog.Warn("scanner: probe failed; keeping the last good result", "path", path, "err", err)
		return "", -1, false
	}

	fp, ferr := media.Fingerprint(path)
	if ferr != nil {
		slog.Warn("scanner: fingerprint error", "path", path, "err", ferr)
		if unchanged {
			fp = existing.Fingerprint
		}
	}

	var probeErr *string
	if err != nil {
		msg := err.Error()
		probeErr = &msg
		slog.Warn("scanner: probe error", "path", path, "err", err)
	}

	f := &store.MediaFile{
		Path:        path,
		LibraryType: libraryType,
		SizeBytes:   size,
		Mtime:       mtime,
		Fingerprint: fp,
		ProbeError:  probeErr,
		Status:      store.MediaStatusActive,
	}

	if info, err := os.Stat(path); err == nil {
		f.LinkCount = media.LinkCount(info)
	}

	f.ReplaceKey = s.replaceKeyFor(path, libraryType)
	f.StampReleaseIdentity(s.tvRoot(), s.moviesRoot())

	if libraryType == store.LibraryTypeTV {
		title, season, _ := media.ParseTVInfo(path, s.tvRoot())
		if title != "" {
			f.SeriesTitle = &title
		}
		if season >= 0 {
			f.SeasonNumber = &season
		}
	}

	if result != nil {
		now := time.Now().Unix()
		f.VideoCodec = result.VideoCodec
		f.VideoCodecProfile = result.VideoCodecProfile
		f.Width = result.Width
		f.Height = result.Height
		f.DurationSeconds = result.DurationSeconds
		f.BitrateKbps = result.BitrateKbps
		f.AudioCodec = result.AudioCodec
		f.AudioChannels = result.AudioChannels
		f.ContainerFormat = result.ContainerFormat
		f.IsEfficientCodec = result.IsEfficientCodec
		f.LastProbedAt = &now
		// Compute the savings estimate at probe time and store it so the
		// candidate ranking and dashboard never have to recompute it per query.
		f.PredictedSavingsBytes = s.store.SavingsModel.Predict(
			result.VideoCodec, result.IsEfficientCodec, size,
		)
		// Compute the oversize ratio (bitrate vs. codec/resolution expectation)
		// so the Library "oversized" flag, filter, and sort are pure SQL.
		f.OversizeRatio = media.OversizeRatio(
			result.VideoCodec, result.Width, result.Height, size, result.DurationSeconds,
		)
	}

	if existing == nil {
		id, err := s.store.Media.Insert(ctx, f)
		if err != nil {
			// A row may already exist at this path with a non-active status —
			// the watcher marks a file "missing" when it briefly vanishes, and
			// ActiveFileSummaries only loads active rows, so a resurrected file
			// looks new and collides with the UNIQUE(path) constraint. Reconcile
			// by updating the existing row in place (which also reactivates it).
			if prior, gerr := s.store.Media.GetByPath(ctx, path); gerr == nil {
				f.ID = prior.ID
				if uerr := s.store.Media.UpdateProbe(ctx, f); uerr != nil {
					slog.Error("scanner: update probe (resurrected)", "path", path, "err", uerr)
					return fp, -1, false
				}
				return fp, prior.ID, false
			}
			slog.Error("scanner: insert", "path", path, "err", err)
			return fp, -1, true
		}
		return fp, id, true
	}

	f.ID = existing.ID
	if err := s.store.Media.UpdateProbe(ctx, f); err != nil {
		slog.Error("scanner: update probe", "path", path, "err", err)
		return fp, -1, false
	}
	return fp, existing.ID, false
}

// RescanFiles re-probes an explicit set of existing rows by ID — used for
// user-triggered rescans of a single file, a season, or a whole show from the
// UI (as opposed to the path-driven walk in Scan). Work fans out across the
// same probe gate as regular scans, so a large batch (e.g. a long-running
// show) doesn't exceed the configured ffprobe concurrency. IDs that no longer
// resolve to a row are silently skipped; the returned slice preserves no
// particular order.
func (s *Scanner) RescanFiles(ctx context.Context, ids []int64) ([]store.MediaFile, error) {
	if len(ids) == 0 {
		return nil, nil
	}

	tasks := make(chan int64, len(ids))
	for _, id := range ids {
		tasks <- id
	}
	close(tasks)

	results := make([]store.MediaFile, 0, len(ids))
	var mu sync.Mutex
	var wg sync.WaitGroup
	for range min(s.probe.capacity(), len(ids)) {
		wg.Go(func() {
			for id := range tasks {
				f := s.rescanOne(ctx, id)
				if f != nil {
					mu.Lock()
					results = append(results, *f)
					mu.Unlock()
				}
			}
		})
	}
	wg.Wait()
	return results, nil
}

// rescanOne re-probes a single existing row by ID. A file that has vanished
// from disk is marked missing (or recorded as moved, via checkVanishedFile)
// rather than treated as an error.
func (s *Scanner) rescanOne(ctx context.Context, id int64) *store.MediaFile {
	existing, err := s.store.Media.GetByID(ctx, id)
	if err != nil {
		return nil
	}

	info, statErr := os.Stat(existing.Path)
	if statErr != nil {
		s.checkVanishedFile(ctx, existing.Path)
	} else {
		rec := existing.Summary()
		lt := s.libraryTypeFor(existing.Path)
		if lt == "" {
			lt = existing.LibraryType
		}
		s.probeAndStore(ctx, existing.Path, lt, info.Size(), info.ModTime().Unix(), rec)
	}

	updated, err := s.store.Media.GetByID(ctx, id)
	if err != nil {
		return nil
	}
	return updated
}

// Start launches the fsnotify watcher and scheduled rescan loops. Blocks until
// ctx is cancelled.
func (s *Scanner) Start(ctx context.Context) {
	s.logNetworkMountWarning()

	for root := range s.roots {
		if err := s.addDirWatch(root); err != nil {
			slog.Warn("scanner: failed to add root watch", "path", root, "err", err)
		}
	}

	// A resettable timer (rather than a fixed ticker) lets each scheduled rescan
	// pick up a live SCAN_INTERVAL change applied via PUT /api/settings.
	timer := time.NewTimer(s.nextScanDelay())
	defer timer.Stop()

	// Initial scan on startup. Backfill series metadata first so the browse
	// page shows all TV shows immediately, even for files not yet re-probed,
	// and content identities so an existing library can match replacements
	// without waiting for a full re-probe of every row.
	go func() {
		if err := s.store.Media.BackfillSeriesMeta(ctx, s.tvRoot()); err != nil {
			slog.Warn("scanner: series meta backfill failed", "err", err)
		}
		if err := s.store.Media.BackfillReplaceKeys(ctx, s.tvRoot(), s.moviesRoot()); err != nil {
			slog.Warn("scanner: replace key backfill failed", "err", err)
		}
		if err := s.store.Media.BackfillReleaseIdentity(ctx, s.tvRoot(), s.moviesRoot()); err != nil {
			slog.Warn("scanner: release identity backfill failed", "err", err)
		}
		if _, err := s.Scan(ctx, TriggerStartup, false); err != nil {
			if errors.Is(err, ErrScanInProgress) {
				slog.Debug("scanner: startup scan skipped, another scan in progress")
			} else {
				slog.Error("scanner: startup scan failed", "err", err)
			}
		}
	}()

	for {
		select {
		case <-ctx.Done():
			_ = s.watcher.Close()
			return
		case event, ok := <-s.watcher.Events:
			if !ok {
				return
			}
			s.handleWatchEvent(ctx, event)
		case err, ok := <-s.watcher.Errors:
			if !ok {
				return
			}
			slog.Warn("scanner: watcher error", "err", err)
		case <-timer.C:
			go func() {
				if _, err := s.Scan(ctx, TriggerScheduled, false); err != nil {
					if errors.Is(err, ErrScanInProgress) {
						slog.Debug("scanner: scheduled scan skipped, another scan in progress")
					} else {
						slog.Error("scanner: scheduled scan failed", "err", err)
					}
				}
			}()
			timer.Reset(s.nextScanDelay())
		}
	}
}

// handleWatchEvent classifies the event and queues the appropriate debounced action.
func (s *Scanner) handleWatchEvent(ctx context.Context, event fsnotify.Event) {
	path := event.Name

	// New directory: add recursive watch, and index what it arrived with. A
	// folder moved in whole raises no events for the files already inside it.
	if event.Has(fsnotify.Create) {
		if info, err := os.Stat(path); err == nil && info.IsDir() {
			if err := s.addDirWatch(path); err != nil {
				slog.Warn("scanner: add new dir watch", "path", path, "err", err)
			}
			s.probeDir(ctx, path)
			return
		}
	}

	if !isMediaFile(path) {
		if event.Has(fsnotify.Remove) || event.Has(fsnotify.Rename) {
			s.removeDir(ctx, path)
		}
		return
	}

	if event.Has(fsnotify.Remove) || event.Has(fsnotify.Rename) {
		s.debounceRemoveEvent(ctx, path)
	} else {
		s.debounceProbeEvent(ctx, path)
	}
}

func (s *Scanner) probeDir(ctx context.Context, dir string) {
	_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if !d.IsDir() && isMediaFile(path) {
			s.debounceProbeEvent(ctx, path)
		}
		return nil
	})
}

// removeDir queues a vanished-file check for every indexed file below a path
// that was removed or renamed. A path that was not a directory has none.
func (s *Scanner) removeDir(ctx context.Context, dir string) {
	paths, err := s.store.Media.ActivePathsUnder(ctx, dir)
	if err != nil {
		slog.Warn("scanner: list files under removed directory", "path", dir, "err", err)
		return
	}
	for _, p := range paths {
		s.debounceRemoveEvent(ctx, p)
	}
}

func (s *Scanner) debounceProbeEvent(ctx context.Context, path string) {
	s.timerMu.Lock()
	defer s.timerMu.Unlock()
	if t, ok := s.probeTimers[path]; ok {
		t.Stop()
	}
	s.probeTimers[path] = time.AfterFunc(s.debounceDur, func() {
		s.timerMu.Lock()
		delete(s.probeTimers, path)
		s.timerMu.Unlock()
		s.probeSingleFile(ctx, path)
	})
}

func (s *Scanner) debounceRemoveEvent(ctx context.Context, path string) {
	s.timerMu.Lock()
	defer s.timerMu.Unlock()
	if t, ok := s.removeTimers[path]; ok {
		t.Stop()
	}
	s.removeTimers[path] = time.AfterFunc(s.debounceRemDur, func() {
		s.timerMu.Lock()
		delete(s.removeTimers, path)
		s.timerMu.Unlock()
		s.checkVanishedFile(ctx, path)
	})
}

// probeSingleFile probes one file and inserts/updates the DB row.
// Called from the watcher debounce timer goroutine.
func (s *Scanner) probeSingleFile(ctx context.Context, path string) {
	info, err := os.Stat(path)
	if err != nil {
		// File disappeared between the event and the timer firing.
		s.checkVanishedFile(ctx, path)
		return
	}

	existing, _ := s.store.Media.GetByPath(ctx, path)
	var rec *store.FileSummary
	if existing != nil {
		rec = existing.Summary()
	}

	lt := s.libraryTypeFor(path)
	_, id, isNew := s.probeAndStore(ctx, path, lt, info.Size(), info.ModTime().Unix(), rec)

	if !isNew || id <= 0 {
		return
	}

	// An import can be the second half of a delete-and-redownload the watcher
	// saw the first half of days ago. Check before announcing: if it is, the
	// file is a replacement rather than an arrival, and the reclaimed bytes
	// belong in the ledger.
	if cutoff, on := s.replaceCutoff(); on {
		if r := s.matchReplacement(ctx, id, cutoff); r != nil {
			// A returned file is the row the library already had, back under a
			// new name — neither a replacement to book nor an arrival to
			// announce.
			if !r.returned {
				s.emitReplacedEvent(ctx, *r)
			}
			return
		}
	}

	// A file the watcher sees for the first time is an arrival — a Sonarr/Radarr
	// import, a manual copy. The notifier decides whether it is worth announcing.
	if s.notifier != nil {
		s.notifier.Add(id)
	}
}

// checkVanishedFile handles a file that no longer exists on disk: if another
// active row has the same fingerprint the file was renamed; otherwise missing.
func (s *Scanner) checkVanishedFile(ctx context.Context, path string) {
	if _, err := os.Stat(path); err == nil {
		// A create/rename event on the same path (e.g. the worker's
		// atomic swap) can supersede this remove event by the time the
		// debounce timer fires. The file is back — refresh it instead
		// of marking it missing.
		s.probeSingleFile(ctx, path)
		return
	} else if !errors.Is(err, fs.ErrNotExist) {
		slog.Warn("scanner: can't tell whether file still exists; leaving it", "path", path, "err", err)
		return
	}
	if !s.rootReadable(path) {
		slog.Warn("scanner: library folder unavailable; leaving file as it was", "path", path)
		return
	}

	f, err := s.store.Media.GetByPath(ctx, path)
	if err != nil {
		return // not in DB
	}
	if f.Status != store.MediaStatusActive {
		return
	}
	if f.Fingerprint != "" {
		newFile, err := s.store.Media.GetByFingerprintOtherThan(ctx, f.Fingerprint, f.ID)
		if err == nil {
			if merr := s.store.Media.RecordMove(ctx, f.ID, newFile.ID, newFile.Path, s.replaceKeyFor(newFile.Path, newFile.LibraryType)); merr != nil && !errors.Is(merr, store.ErrJobInFlight) {
				slog.Error("scanner: watcher record move", "from", path, "to", newFile.Path, "err", merr)
			}
			return
		}
	}

	// Same name, different container — see the matching branch in Scan.
	if newFile := s.supersede(ctx, path, f.ID); newFile != nil {
		// The surviving row was inserted moments ago by the watcher's probe
		// path, which queued it as an arrival. It isn't one.
		if s.notifier != nil {
			s.notifier.Discard(newFile.ID)
		}
		s.emitSupersededEvent(ctx,
			fmt.Sprintf("Superseded %s, replaced by %s", filepath.Base(path), filepath.Base(newFile.Path)),
			scanJsonMeta(map[string]any{
				"superseded": 1,
				"from":       path,
				"to":         newFile.Path,
				"trigger":    "watcher",
			}))
		return
	}

	// The import may have landed before the delete: an upgrade replaces the file
	// under a new name and only then removes the old one, and the remove
	// debounce deliberately trails the probe debounce, so by now the replacement
	// is usually already indexed and active. Matching from this side is what
	// catches that ordering — the arrival-side check ran before this row went
	// missing and found nothing.
	if r := s.matchArrivedReplacement(ctx, f); r != nil {
		return
	}

	if merr := s.store.Media.MarkMissing(ctx, f.ID, s.replaceKeyFor(path, f.LibraryType)); merr != nil {
		slog.Error("scanner: watcher mark missing", "path", path, "err", merr)
	}
}

func (s *Scanner) rootReadable(path string) bool {
	for root := range s.roots {
		if underAny(path, []string{root}) {
			_, err := os.ReadDir(root)
			return err == nil
		}
	}
	return true
}

// libraryTypeFor returns the library type of the root that contains path.
func (s *Scanner) libraryTypeFor(path string) string {
	for root, lt := range s.roots {
		if strings.HasPrefix(path, root+string(os.PathSeparator)) || path == root {
			return lt
		}
	}
	return "unknown"
}

// addDirWatch adds path and all its subdirectories to the fsnotify watcher.
func (s *Scanner) addDirWatch(root string) error {
	return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil // skip unreadable dirs
		}
		if !d.IsDir() {
			return nil
		}
		if werr := s.watcher.Add(path); werr != nil {
			slog.Warn("scanner: add watch", "path", path, "err", werr)
		}
		return nil
	})
}

// logNetworkMountWarning reads /proc/mounts and warns if any media root appears
// to be on an NFS or SMB mount where inotify events may not fire reliably.
func (s *Scanner) logNetworkMountWarning() {
	f, err := os.Open("/proc/mounts")
	if err != nil {
		return // not Linux or not readable
	}
	defer f.Close()

	networkFS := map[string]bool{
		"nfs": true, "nfs4": true, "cifs": true, "smbfs": true, "smb2": true,
	}

	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) < 3 {
			continue
		}
		mountPoint, fsType := fields[1], fields[2]
		if !networkFS[fsType] {
			continue
		}
		for root := range s.roots {
			if strings.HasPrefix(root, mountPoint) {
				slog.Warn("scanner: media root is on a network filesystem — inotify events may not fire reliably; rely on the scheduled rescan",
					"root", root, "fstype", fsType, "mountpoint", mountPoint)
			}
		}
	}
}

func scanTriggerLabel(trigger string) string {
	switch trigger {
	case TriggerManual:
		return "Manual"
	case TriggerScheduled:
		return "Scheduled"
	case TriggerStartup:
		return "Startup"
	default:
		return trigger
	}
}

func scanEventMessage(run *store.ScanRun) string {
	label := scanTriggerLabel(run.Trigger)
	totalChanges := run.FilesAdded + run.FilesUpdated + run.FilesMoved + run.FilesRemoved
	if totalChanges == 0 && run.Errors == 0 {
		return fmt.Sprintf("%s scan: no changes", label)
	}
	msg := fmt.Sprintf("%s scan: %d added, %d updated, %d moved, %d removed",
		label, run.FilesAdded, run.FilesUpdated, run.FilesMoved, run.FilesRemoved)
	if run.Errors > 0 {
		msg += fmt.Sprintf(", %d errors", run.Errors)
	}
	return msg
}

// supersede folds a vanished row into a surviving file with the same name but a
// different extension — an out-of-band re-encode that changed container. It
// returns the surviving row, or nil when there is no unambiguous match and the
// caller should fall back to marking the file missing.
//
// Failures are logged rather than counted as scan errors: like pruneMissing,
// this is best-effort reconciliation on top of an otherwise healthy scan, and
// the fallback (missing) is always safe.
func (s *Scanner) supersede(ctx context.Context, path string, oldID int64) *store.MediaFile {
	newFile, err := s.store.Media.FindSuperseder(ctx, path, oldID)
	if err != nil {
		if !errors.Is(err, store.ErrNotFound) {
			slog.Error("scanner: find superseder", "path", path, "err", err)
		}
		return nil
	}
	if err := s.store.Media.Supersede(ctx, oldID, newFile.ID); err != nil {
		if !errors.Is(err, store.ErrJobInFlight) {
			slog.Error("scanner: supersede", "from", path, "to", newFile.Path, "err", err)
		}
		return nil
	}
	slog.Info("scanner: superseded file", "from", path, "to", newFile.Path)
	return newFile
}

// emitSupersededEvent logs a supersede batch to the audit feed and pushes it to
// connected clients.
func (s *Scanner) emitSupersededEvent(ctx context.Context, msg, meta string) {
	s.emitFileEvent(ctx, store.EventFileSuperseded, msg, meta)
}

// emitFileEvent writes one reconciliation event and broadcasts it.
func (s *Scanner) emitFileEvent(ctx context.Context, eventType, msg, meta string) {
	eventID, err := s.store.Events.Insert(ctx, eventType, store.SeverityInfo, msg, meta)
	if err != nil {
		slog.Error("scanner: reconciliation event", "type", eventType, "err", err)
		return
	}
	if s.hub != nil {
		s.hub.Broadcast("event_created", eventBroadcast(eventID, eventType, store.SeverityInfo, msg, meta))
	}
}

// pruneMissing hard-deletes rows that have been soft-deleted for longer than the
// configured retention. A retention of zero (the default) disables it entirely,
// so rows are kept forever unless the operator opts in. Failures are logged
// rather than surfaced: a scan that indexed fine should not report as failed
// because the optional cleanup didn't run.
func (s *Scanner) pruneMissing(ctx context.Context) {
	retention := s.missingRetentionFn()
	if retention <= 0 {
		return
	}

	cutoff := time.Now().Add(-retention).Unix()
	deleted, err := s.store.Media.PruneMissing(ctx, cutoff)
	if err != nil {
		slog.Error("scanner: prune missing files", "err", err)
		return
	}
	if deleted == 0 {
		return
	}

	slog.Info("scanner: pruned missing files", "count", deleted, "retention", retention.String())

	msg := fmt.Sprintf("Removed %d missing file(s) not seen for %s", deleted, retention.String())
	meta := scanJsonMeta(map[string]any{
		"deleted":   deleted,
		"retention": retention.String(),
		"trigger":   "retention",
	})
	eventID, err := s.store.Events.Insert(ctx, store.EventMissingPruned, store.SeverityInfo, msg, meta)
	if err != nil {
		slog.Error("scanner: prune event", "err", err)
		return
	}
	if s.hub != nil {
		s.hub.Broadcast("event_created", eventBroadcast(eventID, store.EventMissingPruned, store.SeverityInfo, msg, meta))
	}
}

// eventBroadcast builds the WS payload for an event_created push.
func eventBroadcast(id int64, eventType, severity, message, meta string) map[string]any {
	m := map[string]any{
		"id":         id,
		"type":       eventType,
		"severity":   severity,
		"message":    message,
		"created_at": time.Now().Unix(),
		"metadata":   nil,
	}
	if meta != "" {
		var v any
		if err := json.Unmarshal([]byte(meta), &v); err == nil {
			m["metadata"] = v
		}
	}
	return m
}

// scanJsonMeta serializes v to a JSON string for events.metadata.
func scanJsonMeta(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// scanEventBroadcast builds the WS payload for an event_created scan event.
func scanEventBroadcast(id int64, severity, message, meta string) map[string]any {
	m := map[string]any{
		"id":         id,
		"type":       store.EventScanCompleted,
		"severity":   severity,
		"message":    message,
		"created_at": time.Now().Unix(),
		"metadata":   nil,
	}
	if meta != "" {
		var v any
		if err := json.Unmarshal([]byte(meta), &v); err == nil {
			m["metadata"] = v
		}
	}
	return m
}
