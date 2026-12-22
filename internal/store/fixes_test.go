package store

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func insertMedia(t *testing.T, s *Store, path string, w, h int) int64 {
	t.Helper()
	codec := "h264"
	id, err := s.Media.Insert(context.Background(), &MediaFile{
		Path: path, LibraryType: LibraryTypeMovies, SizeBytes: 1000, Mtime: 1,
		Fingerprint: "same", VideoCodec: &codec, Width: &w, Height: &h, Status: MediaStatusActive,
	})
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func insertJob(t *testing.T, s *Store, fileID int64, status string) int64 {
	t.Helper()
	id, err := s.Jobs.Create(context.Background(), &TranscodeJob{
		MediaFileID: fileID, ProfileID: 1, Status: status, QueuedAt: 1, OriginalSizeBytes: 1000,
	})
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestResolutionStatsBalanceForCroppedVideo(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()
	id := insertMedia(t, s, "/m/wide.mkv", 1920, 800)
	if err := s.Media.MarkMissing(ctx, id, ""); err != nil {
		t.Fatal(err)
	}
	var files int64
	if err := s.r.QueryRowContext(ctx, "SELECT COALESCE(SUM(ABS(file_count)), 0) FROM library_stats").Scan(&files); err != nil {
		t.Fatal(err)
	}
	if files != 0 {
		t.Errorf("stats still count %d file(s) after the only one went missing", files)
	}
}

func TestRecordMoveKeepsJobsOfMergedRow(t *testing.T) {
	ctx := context.Background()
	t.Run("history moves over", func(t *testing.T) {
		s := openTestStore(t)
		keep, merge := insertMedia(t, s, "/m/a.mkv", 1920, 1080), insertMedia(t, s, "/m/b.mkv", 1920, 1080)
		job := insertJob(t, s, merge, "completed")
		if err := s.Media.RecordMove(ctx, keep, merge, "/m/b.mkv", ""); err != nil {
			t.Fatal(err)
		}
		if j, _ := s.Jobs.GetByID(ctx, job); j.MediaFileID != keep {
			t.Errorf("job points at %d, want %d", j.MediaFileID, keep)
		}
	})
	t.Run("duplicate queued job is dropped", func(t *testing.T) {
		s := openTestStore(t)
		keep, merge := insertMedia(t, s, "/m/a.mkv", 1920, 1080), insertMedia(t, s, "/m/b.mkv", 1920, 1080)
		first, second := insertJob(t, s, keep, "queued"), insertJob(t, s, merge, "queued")
		if err := s.Media.RecordMove(ctx, keep, merge, "/m/b.mkv", ""); err != nil {
			t.Fatal(err)
		}
		a, _ := s.Jobs.GetByID(ctx, first)
		b, _ := s.Jobs.GetByID(ctx, second)
		if a.Status != "queued" || b.Status != "cancelled" {
			t.Errorf("statuses = %q, %q", a.Status, b.Status)
		}
	})
	t.Run("refused while encoding", func(t *testing.T) {
		s := openTestStore(t)
		keep, merge := insertMedia(t, s, "/m/a.mkv", 1920, 1080), insertMedia(t, s, "/m/b.mkv", 1920, 1080)
		insertJob(t, s, merge, "running")
		if err := s.Media.RecordMove(ctx, keep, merge, "/m/b.mkv", ""); !errors.Is(err, ErrJobInFlight) {
			t.Errorf("err = %v, want ErrJobInFlight", err)
		}
	})
}

func TestFindSupersederUsesPathIndex(t *testing.T) {
	s := openTestStore(t)
	rows, err := s.r.Query("EXPLAIN QUERY PLAN " + mediaQ +
		" WHERE id != 1 AND status = 'active' AND path >= '/m/a.' AND path < '/m/a/'")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan strings.Builder
	for rows.Next() {
		var a, b, c int
		var detail string
		if err := rows.Scan(&a, &b, &c, &detail); err != nil {
			t.Fatal(err)
		}
		plan.WriteString(detail + "\n")
	}
	if !strings.Contains(plan.String(), "path>") {
		t.Errorf("plan does not range over path:\n%s", plan.String())
	}
}

func TestDeleteUsedProfileArchivesIt(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()
	id, err := s.Profiles.Create(ctx, &TranscodeProfile{Name: "Used", CRF: 24, Preset: "medium"})
	if err != nil {
		t.Fatal(err)
	}
	file := insertMedia(t, s, "/m/a.mkv", 1920, 1080)
	if _, err := s.Jobs.Create(ctx, &TranscodeJob{
		MediaFileID: file, ProfileID: id, Status: "completed", QueuedAt: 1, OriginalSizeBytes: 1,
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.Profiles.Delete(ctx, id); err != nil {
		t.Fatalf("delete: %v", err)
	}
	list, _ := s.Profiles.List(ctx)
	for _, p := range list {
		if p.ID == id {
			t.Error("a deleted profile is still listed")
		}
	}
	if p, err := s.Profiles.GetByID(ctx, id); err != nil || !p.Deleted {
		t.Errorf("profile = %+v, %v; want it archived", p, err)
	}
}

func TestCredentialChangesRotateSessionSecret(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()
	if err := s.Settings.CompleteSetup(ctx, "admin", "password123"); err != nil {
		t.Fatal(err)
	}
	first := string(s.Settings.SessionSecret())
	if err := s.Settings.ChangeCredentials(ctx, "admin", "password456"); err != nil {
		t.Fatal(err)
	}
	second := string(s.Settings.SessionSecret())
	if err := s.Settings.ResetAuth(ctx); err != nil {
		t.Fatal(err)
	}
	if third := string(s.Settings.SessionSecret()); first == second || second == third {
		t.Error("the session secret should change with the credentials and on reset")
	}
}

func TestSeriesSortAndExactMatch(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()
	for i, title := range []string{"Alpha", "Beta", "ER", "ER Two"} {
		season := 1
		if _, err := s.Media.Insert(ctx, &MediaFile{
			Path: "/tv/" + title + "/e.mkv", LibraryType: LibraryTypeTV, SizeBytes: int64(100 * (i + 1)),
			Fingerprint: title, Status: MediaStatusActive, SeriesTitle: &title, SeasonNumber: &season,
		}); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := s.Media.TVSeriesGroups(ctx, TVGroupFilter{}, SeriesSortSizeDesc, 2, 0)
	if err != nil || len(rows) != 2 || rows[0].Title != "ER Two" || rows[1].Title != "ER" {
		t.Errorf("size order = %+v (%v)", rows, err)
	}
	rows, err = s.Media.TVSeriesGroups(ctx, TVGroupFilter{Series: "ER"}, SeriesSortTitleAsc, 10, 0)
	if err != nil || len(rows) != 1 || rows[0].Title != "ER" {
		t.Errorf("exact match = %+v (%v)", rows, err)
	}
}
