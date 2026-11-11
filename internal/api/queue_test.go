package api

import (
	"net/http"
	"testing"
	"time"

	"reclaim/internal/config"
)

func TestQueuePauseEndpoints(t *testing.T) {
	srv, h, st, _ := newTestServer(t, false)
	cookie := completeSetup(t, st)

	settings := func() map[string]any {
		w := doReq(h, http.MethodGet, "/api/settings", nil, cookie)
		if w.Code != http.StatusOK {
			t.Fatalf("get settings: %d", w.Code)
		}
		return decodeBody(t, w)
	}
	if got := settings()["queue_paused"]; got != false {
		t.Fatalf("fresh queue_paused = %v", got)
	}

	w := doReq(h, http.MethodPost, "/api/queue/pause", map[string]any{}, cookie)
	if w.Code != http.StatusOK {
		t.Fatalf("pause: %d (%s)", w.Code, w.Body.String())
	}
	s := settings()
	if s["queue_paused"] != true || s["queue_resume_at"] != nil {
		t.Errorf("after pause: paused=%v resume_at=%v", s["queue_paused"], s["queue_resume_at"])
	}

	w = doReq(h, http.MethodPost, "/api/queue/pause", map[string]any{"skip_window": true}, cookie)
	if w.Code != http.StatusOK {
		t.Fatalf("skip: %d (%s)", w.Code, w.Body.String())
	}
	s = settings()
	resume, ok := s["queue_resume_at"].(float64)
	if s["queue_paused"] != true || !ok {
		t.Fatalf("after skip: paused=%v resume_at=%v", s["queue_paused"], s["queue_resume_at"])
	}
	if left := time.Until(time.Unix(int64(resume), 0)); left <= 0 || left > 30*time.Hour {
		t.Errorf("skip resumes in %v, want within the next window", left)
	}

	w = doReq(h, http.MethodPost, "/api/queue/resume", nil, cookie)
	if w.Code != http.StatusOK {
		t.Fatalf("resume: %d", w.Code)
	}
	if got := settings()["queue_paused"]; got != false {
		t.Errorf("after resume queue_paused = %v", got)
	}

	always := "00:00"
	if err := srv.live.Update(config.LiveOverrides{EncodeWindowEnd: &always}); err != nil {
		t.Fatal(err)
	}
	w = doReq(h, http.MethodPost, "/api/queue/pause", map[string]any{"skip_window": true}, cookie)
	if w.Code != http.StatusBadRequest {
		t.Errorf("skip with an always-open window: want 400, got %d", w.Code)
	}
}
