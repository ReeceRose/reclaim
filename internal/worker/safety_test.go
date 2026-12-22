package worker

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reclaim/internal/ffmpeg"
	"reclaim/internal/ffprobe"
	"reclaim/internal/store"
)

type fakeFailures struct{ paths, reasons []string }

func (f *fakeFailures) JobFailed(path, reason string) {
	f.paths = append(f.paths, path)
	f.reasons = append(f.reasons, reason)
}

func writesOutput(content string, before func()) EncodeFunc {
	return func(_ context.Context, opts ffmpeg.Options, _ ffmpeg.ProgressFunc) error {
		if before != nil {
			before()
		}
		return os.WriteFile(opts.OutputPath, []byte(content), 0o644)
	}
}

func assertContent(t *testing.T, path, want string) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil || string(b) != want {
		t.Errorf("%s = %q (%v), want %q", filepath.Base(path), b, err, want)
	}
}

func assertGone(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Errorf("%s should not exist (%v)", filepath.Base(path), err)
	}
}

func TestProcessJobKeepsOriginalWhenEncodeIsNotSmaller(t *testing.T) {
	for name, output := range map[string]string{
		"larger": strings.Repeat("x", 500),
		"equal":  "small",
	} {
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			st, hub, dir := newStore(t), &fakeHub{}, t.TempDir()
			src := filepath.Join(dir, "movie.mkv")
			job := seedRunningJob(t, st, src, "small")
			w := New(st, fakeWindow{}, hub, []string{dir},
				WithEncodeFunc(writesOutput(output, nil)), WithInspectFunc(matchingInspect(nil)))
			w.processJob(ctx, job)

			got, _ := st.Jobs.GetByID(ctx, job.ID)
			if got.Status != "skipped" {
				t.Fatalf("status = %q, want skipped", got.Status)
			}
			assertContent(t, src, "small")
			assertGone(t, tempPathFor(src, ".mkv"))
			if !hub.has("job_skipped") || hub.has("job_failed") {
				t.Errorf("broadcasts = %v", hub.events)
			}
			if n, _ := st.Media.CountCandidates(ctx, store.CandidateFilter{}); n != 0 {
				t.Errorf("candidates = %d, want the skipped file excluded", n)
			}
			f, _ := st.Media.GetByID(ctx, job.MediaFileID)
			states, _ := st.Media.CandidateStates(ctx, []store.MediaFile{*f})
			if states[f.ID] != store.CandidateStateNoSavings {
				t.Errorf("state = %q, want no_savings", states[f.ID])
			}

			f.SizeBytes = 9000
			if err := st.Media.UpdateProbe(ctx, f); err != nil {
				t.Fatal(err)
			}
			if n, _ := st.Media.CountCandidates(ctx, store.CandidateFilter{}); n != 1 {
				t.Errorf("candidates after the file changed = %d, want 1", n)
			}
		})
	}
}

func TestProcessJobKeepsFileReplacedDuringEncode(t *testing.T) {
	ctx := context.Background()
	for _, name := range []string{"movie.mkv", "movie.avi"} {
		t.Run(name, func(t *testing.T) {
			st, dir := newStore(t), t.TempDir()
			src := filepath.Join(dir, name)
			job := seedRunningJob(t, st, src, "old-release-bytes")
			fails := &fakeFailures{}
			w := New(st, fakeWindow{}, &fakeHub{}, []string{dir},
				WithFailureNotifier(fails),
				WithEncodeFunc(writesOutput("enc", func() { mustWrite(t, src, "the-upgraded-release") })),
				WithInspectFunc(matchingInspect(nil)))
			w.processJob(ctx, job)

			got, _ := st.Jobs.GetByID(ctx, job.ID)
			if got.Status != "failed" || !strings.Contains(deref(got.ErrorMessage), "changed while") {
				t.Fatalf("status = %q, error = %q", got.Status, deref(got.ErrorMessage))
			}
			assertContent(t, src, "the-upgraded-release")
			assertGone(t, tempPathFor(src, ".mkv"))
			if len(fails.paths) != 1 || fails.paths[0] != src {
				t.Errorf("failure notifications = %v", fails.paths)
			}
		})
	}
}

func TestShutdownRequeuesRunningJob(t *testing.T) {
	inspect := func(c context.Context, p string) (*ffprobe.Inspection, error) {
		if c.Err() != nil {
			return nil, c.Err()
		}
		return matchingInspect(nil)(c, p)
	}
	for name, encErr := range map[string]bool{"during encode": true, "during verify": false} {
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			st, hub, dir := newStore(t), &fakeHub{}, t.TempDir()
			src := filepath.Join(dir, "movie.mkv")
			job := seedRunningJob(t, st, src, "original")
			enc := func(c context.Context, opts ffmpeg.Options, _ ffmpeg.ProgressFunc) error {
				mustWrite(t, opts.OutputPath, "enc")
				cancel()
				if encErr {
					return c.Err()
				}
				return nil
			}
			w := New(st, fakeWindow{}, hub, []string{dir}, WithEncodeFunc(enc), WithInspectFunc(inspect))
			w.processJob(ctx, job)

			got, _ := st.Jobs.GetByID(context.Background(), job.ID)
			if got.Status != "queued" || got.StartedAt != nil || got.OutputPath != nil {
				t.Fatalf("job = %+v, want it back in the queue", got)
			}
			assertContent(t, src, "original")
			assertGone(t, tempPathFor(src, ".mkv"))
			if hub.has("job_failed") {
				t.Error("a shutdown must not report a failure")
			}
		})
	}
}

func TestCancelDuringVerifyKeepsOriginal(t *testing.T) {
	ctx := context.Background()
	st, dir := newStore(t), t.TempDir()
	src := filepath.Join(dir, "movie.mkv")
	job := seedRunningJob(t, st, src, "original")
	var w *Worker
	inspect := func(c context.Context, p string) (*ffprobe.Inspection, error) {
		if strings.Contains(p, tmpSuffix) {
			w.Cancel(job.ID)
		}
		return matchingInspect(nil)(c, p)
	}
	w = New(st, fakeWindow{}, &fakeHub{}, []string{dir},
		WithEncodeFunc(writesOutput("enc", nil)), WithInspectFunc(inspect))
	w.processJob(ctx, job)

	got, _ := st.Jobs.GetByID(ctx, job.ID)
	if got.Status != "cancelled" {
		t.Fatalf("status = %q, want cancelled", got.Status)
	}
	assertContent(t, src, "original")
}

func TestSweepRestoresBackupOfMissingRow(t *testing.T) {
	ctx := context.Background()
	st, dir := newStore(t), t.TempDir()
	src := filepath.Join(dir, "movie.mkv")
	job := seedRunningJob(t, st, src, "original")
	if err := os.Rename(src, src+backupSuffix); err != nil {
		t.Fatal(err)
	}
	if err := st.Media.MarkMissing(ctx, job.MediaFileID, ""); err != nil {
		t.Fatal(err)
	}
	New(st, fakeWindow{}, &fakeHub{}, []string{dir}).sweepOrphans(ctx)
	assertContent(t, src, "original")
}

func TestSwapKeepsFileMode(t *testing.T) {
	st, dir := newStore(t), t.TempDir()
	src := filepath.Join(dir, "movie.mkv")
	job := seedRunningJob(t, st, src, "original")
	if err := os.Chmod(src, 0o664); err != nil {
		t.Fatal(err)
	}
	w := New(st, fakeWindow{}, &fakeHub{}, []string{dir},
		WithEncodeFunc(writesOutput("enc", nil)), WithInspectFunc(matchingInspect(nil)))
	w.processJob(context.Background(), job)
	assertContent(t, src, "enc")
	info, err := os.Stat(src)
	if err != nil || info.Mode().Perm() != 0o664 {
		t.Errorf("mode = %v (%v), want 0664", info.Mode().Perm(), err)
	}
}
