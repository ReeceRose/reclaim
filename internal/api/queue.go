package api

import (
	"net/http"
	"time"

	"github.com/labstack/echo/v5"

	"reclaim/internal/config"
	"reclaim/internal/store"
)

type pauseQueueRequest struct {
	SkipWindow bool `json:"skip_window"`
}

// handlePauseQueue stops the worker pulling queued jobs. With skip_window the
// pause lapses on its own when the window that is open now, or else the next
// one, closes; without it the queue holds until resumed. The running job and
// forced jobs are unaffected.
func (s *Server) handlePauseQueue(c *echo.Context) error {
	var req pauseQueueRequest
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	pause := store.QueuePause{Paused: true}
	if req.SkipWindow {
		now := time.Now().In(s.live.Location())
		closes, ok := config.NextWindowClose(now, s.live.EncodeWindowStart(), s.live.EncodeWindowEnd())
		if !ok {
			return badRequest(c, "the encode window is always open, so there is no window to skip; pause the queue instead")
		}
		at := closes.Unix()
		pause.ResumeAt = &at
	}
	return s.setQueuePause(c, pause)
}

func (s *Server) handleResumeQueue(c *echo.Context) error {
	return s.setQueuePause(c, store.QueuePause{})
}

func (s *Server) setQueuePause(c *echo.Context, pause store.QueuePause) error {
	if err := s.store.Settings.SetQueuePause(c.Request().Context(), pause); err != nil {
		return serverError(c, err)
	}
	state := map[string]any{"queue_paused": pause.Paused, "queue_resume_at": pause.ResumeAt}
	s.hub.Broadcast("queue_pause_changed", state)
	return c.JSON(http.StatusOK, state)
}
