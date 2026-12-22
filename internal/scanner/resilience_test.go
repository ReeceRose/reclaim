package scanner

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"reclaim/internal/ffprobe"
	"reclaim/internal/store"
)

func scanOK(t *testing.T, sc *Scanner, force bool) *store.ScanRun {
	t.Helper()
	run, err := sc.Scan(context.Background(), TriggerManual, force)
	if err != nil {
		t.Fatalf("scan: %v", err)
	}
	return run
}

func assertStatus(t *testing.T, st *store.Store, path, want string) *store.MediaFile {
	t.Helper()
	f, err := st.Media.GetByPath(context.Background(), path)
	if err != nil {
		t.Fatalf("%s: %v", path, err)
	}
	if f.Status != want {
		t.Errorf("%s: status = %q, want %q", filepath.Base(path), f.Status, want)
	}
	return f
}

func seedLibrary(t *testing.T) (movies string, sc *Scanner, st *store.Store, a, b string) {
	t.Helper()
	movies = filepath.Join(t.TempDir(), "movies")
	sc, st = newTestScanner(t, movies, t.TempDir())
	a, b = filepath.Join(movies, "A", "a.mkv"), filepath.Join(movies, "B", "b.mkv")
	writeUnique(t, a, "aaaa")
	writeUnique(t, b, "bbbb")
	scanOK(t, sc, false)
	return movies, sc, st, a, b
}

func writeUnique(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestScanKeepsFilesUnderUnreadableDirectory(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root ignores directory permissions")
	}
	_, sc, st, a, b := seedLibrary(t)
	if err := os.Chmod(filepath.Dir(a), 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(filepath.Dir(a), 0o755) })
	if err := os.Remove(b); err != nil {
		t.Fatal(err)
	}

	run := scanOK(t, sc, false)
	if run.Errors == 0 {
		t.Error("an unreadable directory should count as an error")
	}
	assertStatus(t, st, a, "active")
	assertStatus(t, st, b, "missing")
}

func TestScanKeepsLibraryWhenRootDisappears(t *testing.T) {
	for name, emptyMount := range map[string]bool{"root gone": false, "empty mountpoint": true} {
		t.Run(name, func(t *testing.T) {
			movies, sc, st, a, b := seedLibrary(t)
			sc.missingRetentionFn = func() time.Duration { return time.Nanosecond }
			if err := os.Rename(movies, movies+".away"); err != nil {
				t.Fatal(err)
			}
			if emptyMount {
				if err := os.Mkdir(movies, 0o755); err != nil {
					t.Fatal(err)
				}
			}
			run := scanOK(t, sc, false)
			if run.Errors == 0 || run.FilesRemoved != 0 {
				t.Errorf("errors = %d, removed = %d", run.Errors, run.FilesRemoved)
			}
			assertStatus(t, st, a, "active")
			assertStatus(t, st, b, "active")
		})
	}
}

func TestProbeFailureIsRetriedAndKeepsGoodData(t *testing.T) {
	_, sc, st, a, _ := seedLibrary(t)
	failing := func(context.Context, string) (*ffprobe.Result, error) { return nil, errors.New("stale handle") }

	sc.probeFunc = failing
	if run := scanOK(t, sc, true); run.Errors != 2 {
		t.Errorf("errors = %d, want 2", run.Errors)
	}
	f := assertStatus(t, st, a, "active")
	if f.VideoCodec == nil || f.ProbeError != nil || f.Fingerprint == "" {
		t.Errorf("a failed re-probe overwrote good data: %+v", f)
	}

	c := filepath.Join(filepath.Dir(a), "c.mkv")
	writeUnique(t, c, "cccc")
	scanOK(t, sc, false)
	if f := assertStatus(t, st, c, "active"); f.ProbeError == nil {
		t.Fatal("a new file that fails to probe should record the error")
	}
	sc.probeFunc = mockProbe
	scanOK(t, sc, false)
	if f := assertStatus(t, st, c, "active"); f.ProbeError != nil || f.VideoCodec == nil {
		t.Error("the next scan should retry a failed probe")
	}
}

func TestScanIgnoresRowMovedWhileItRan(t *testing.T) {
	ctx := context.Background()
	_, sc, st, a, _ := seedLibrary(t)
	f := assertStatus(t, st, a, "active")
	moved := filepath.Join(filepath.Dir(a), "moved.mkv")

	writeUnique(t, filepath.Join(filepath.Dir(a), "trigger.mkv"), "tttt")
	sc.probeFunc = func(c context.Context, p string) (*ffprobe.Result, error) {
		if filepath.Base(p) == "trigger.mkv" {
			if err := os.Rename(a, moved); err != nil {
				return nil, err
			}
			if err := st.Media.RecordMove(ctx, f.ID, -1, moved, ""); err != nil {
				return nil, err
			}
		}
		return mockProbe(c, p)
	}
	if err := os.Chtimes(a, time.Now(), time.Now()); err != nil {
		t.Fatal(err)
	}
	scanOK(t, sc, false)
	got, err := st.Media.GetByID(ctx, f.ID)
	if err != nil || got.Status != "active" || got.Path != moved {
		t.Errorf("row = %+v (%v), want it active at the new path", got, err)
	}
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if ok() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestWatcherHandlesWholeDirectories(t *testing.T) {
	movies, sc, st, a, _ := seedLibrary(t)
	sc.debounceRemDur = 100 * time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { sc.Start(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done; time.Sleep(200 * time.Millisecond) })
	time.Sleep(300 * time.Millisecond)

	staged := filepath.Join(t.TempDir(), "Moved In")
	writeUnique(t, filepath.Join(staged, "Season 1", "new.mkv"), "nnnn")
	dest := filepath.Join(movies, "Moved In")
	if err := os.Rename(staged, dest); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the moved-in file to be indexed", func() bool {
		_, err := st.Media.GetByPath(ctx, filepath.Join(dest, "Season 1", "new.mkv"))
		return err == nil
	})

	if err := os.Rename(filepath.Dir(a), filepath.Join(t.TempDir(), "gone")); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the moved-out file to be marked missing", func() bool {
		f, err := st.Media.GetByPath(ctx, a)
		return err == nil && f.Status == "missing"
	})
}

func TestScanTracksHardLinks(t *testing.T) {
	_, sc, st, a, _ := seedLibrary(t)
	other := filepath.Join(t.TempDir(), "seeding.mkv")
	if err := os.Link(a, other); err != nil {
		t.Skipf("hard links unavailable: %v", err)
	}
	scanOK(t, sc, false)
	if f := assertStatus(t, st, a, "active"); f.LinkCount != 2 {
		t.Errorf("link count = %d, want 2", f.LinkCount)
	}
}
