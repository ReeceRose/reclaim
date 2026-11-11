package store

import (
	"context"
	"testing"
)

func TestClockFormat_defaultsTo12h(t *testing.T) {
	s := openTestStore(t)

	if got := s.Settings.ClockFormat(context.Background()); got != DefaultClockFormat {
		t.Errorf("clock format on fresh DB = %q, want %q", got, DefaultClockFormat)
	}
}

func TestSetClockFormat_roundTrips(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()

	if err := s.Settings.SetClockFormat(ctx, ClockFormat24h); err != nil {
		t.Fatalf("set: %v", err)
	}
	if got := s.Settings.ClockFormat(ctx); got != ClockFormat24h {
		t.Errorf("clock format = %q, want %q", got, ClockFormat24h)
	}

	if err := s.Settings.SetClockFormat(ctx, DefaultClockFormat); err != nil {
		t.Fatalf("set back: %v", err)
	}
	if got := s.Settings.ClockFormat(ctx); got != DefaultClockFormat {
		t.Errorf("clock format = %q, want %q", got, DefaultClockFormat)
	}
}

func TestSetClockFormat_rejectsUnknown(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()

	if err := s.Settings.SetClockFormat(ctx, "military"); err == nil {
		t.Fatal("expected error for unknown clock format")
	}
	if got := s.Settings.ClockFormat(ctx); got != DefaultClockFormat {
		t.Errorf("clock format after rejected write = %q, want %q", got, DefaultClockFormat)
	}
}

// A value written directly to the column outside SetClockFormat's validation
// must not reach the UI as-is.
func TestClockFormat_fallsBackOnGarbage(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()

	if _, err := s.w.ExecContext(ctx,
		"UPDATE settings SET clock_format = 'sundial' WHERE id = 1",
	); err != nil {
		t.Fatalf("seed: %v", err)
	}
	if got := s.Settings.ClockFormat(ctx); got != DefaultClockFormat {
		t.Errorf("clock format = %q, want %q", got, DefaultClockFormat)
	}
}

// Databases that predate migration 00013 (or where goose recorded it without
// applying it) are repaired at boot rather than failing every settings write.
func TestEnsureClockFormat_addsMissingColumn(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()

	if _, err := s.w.ExecContext(ctx, "ALTER TABLE settings DROP COLUMN clock_format"); err != nil {
		t.Fatalf("drop column: %v", err)
	}
	if err := s.ensureClockFormat(ctx); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	if err := s.Settings.SetClockFormat(ctx, ClockFormat24h); err != nil {
		t.Fatalf("set after repair: %v", err)
	}
	if got := s.Settings.ClockFormat(ctx); got != ClockFormat24h {
		t.Errorf("clock format = %q, want %q", got, ClockFormat24h)
	}
}

func TestQueuePause_roundTripsAndLapses(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()

	p, err := s.Settings.QueuePause(ctx)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if p.ActiveAt(0) {
		t.Fatal("fresh DB queue is paused")
	}

	if err := s.Settings.SetQueuePause(ctx, QueuePause{Paused: true}); err != nil {
		t.Fatalf("pause: %v", err)
	}
	if p, _ = s.Settings.QueuePause(ctx); !p.ActiveAt(1 << 40) {
		t.Error("indefinite pause lapsed")
	}

	resume := int64(1000)
	if err := s.Settings.SetQueuePause(ctx, QueuePause{Paused: true, ResumeAt: &resume}); err != nil {
		t.Fatalf("skip: %v", err)
	}
	p, _ = s.Settings.QueuePause(ctx)
	if !p.ActiveAt(999) || p.ActiveAt(1000) {
		t.Errorf("pause until 1000: active at 999 = %v, at 1000 = %v", p.ActiveAt(999), p.ActiveAt(1000))
	}

	if err := s.Settings.SetQueuePause(ctx, QueuePause{}); err != nil {
		t.Fatalf("resume: %v", err)
	}
	if p, _ = s.Settings.QueuePause(ctx); p.Paused || p.ResumeAt != nil {
		t.Errorf("after resume = %+v", p)
	}
}
