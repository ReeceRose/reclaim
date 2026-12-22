package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/labstack/echo/v5"

	"reclaim/internal/config"
	"reclaim/internal/store"
)

func (s *Server) handleGetSettings(c *echo.Context) error {
	// The window is evaluated here, server-side, in the configured zone — the
	// same call the worker gates on. A browser in another timezone (or a
	// container whose TZ never resolved) would otherwise render a window state
	// that disagrees with when jobs actually run.
	now := time.Now().In(s.live.Location())
	windowOpen, until := config.WindowState(now, s.live.EncodeWindowStart(), s.live.EncodeWindowEnd())

	clockFormat := store.DefaultClockFormat
	notifyCfg := store.DefaultNotifySettings()
	if s.store != nil {
		clockFormat = s.store.Settings.ClockFormat(c.Request().Context())
		notifyCfg = s.store.Settings.Notify(c.Request().Context())
	}

	resp := map[string]any{
		"timezone":            s.live.Timezone(),
		"clock_format":        clockFormat,
		"server_time":         now.Format("15:04"),
		"window_open":         windowOpen,
		"window_changes_at":   nil,
		"encode_window_start": config.FormatHHMM(s.live.EncodeWindowStart()),
		"encode_window_end":   config.FormatHHMM(s.live.EncodeWindowEnd()),
		"scan_interval":       s.live.ScanInterval().String(),
		"scan_anchor":         s.live.ScanAnchor(),
		"probe_concurrency":   s.live.ProbeConcurrency(),
		"oversize_threshold":  s.live.OversizeThreshold(),
		"missing_retention":   formatRetention(s.live.MissingRetention()),
		"replace_lookback":    formatRetention(s.live.ReplaceLookback()),
		"movies_path":         s.moviesPath,
		"tv_path":             s.tvPath,
		"tmdb_configured":     s.tmdbKey != "",

		"notify_enabled":        notifyCfg.Enabled,
		"notify_delay_seconds":  notifyCfg.DelaySeconds,
		"notify_webhook_url":    notifyCfg.WebhookURL,
		"notify_webhook_format": notifyCfg.WebhookFormat,
		"notify_job_failed":     notifyCfg.JobFailed,
	}
	// An always-open window (start == end) never flips, so it has no next
	// transition to count down to.
	if until > 0 {
		resp["window_changes_at"] = now.Add(until).Unix()
	}
	resp["queue_paused"] = false
	resp["queue_resume_at"] = nil
	if s.store != nil {
		pause, err := s.store.Settings.QueuePause(c.Request().Context())
		if err != nil {
			return serverError(c, err)
		}
		if pause.ActiveAt(now.Unix()) {
			resp["queue_paused"] = true
			resp["queue_resume_at"] = pause.ResumeAt
		}
		missing, err := s.store.Media.MissingOverview(c.Request().Context())
		if err != nil {
			return serverError(c, err)
		}
		resp["missing_files"] = missing
	}
	return c.JSON(http.StatusOK, resp)
}

// formatRetention renders the retention duration for the API. Zero becomes "0"
// rather than Go's "0s" so the frontend can compare against a plain "0".
func formatRetention(d time.Duration) string {
	if d <= 0 {
		return "0"
	}
	return d.String()
}

type settingsRequest struct {
	config.LiveOverrides
	ClockFormat *string `json:"clock_format"`

	NotifyEnabled       *bool   `json:"notify_enabled"`
	NotifyDelaySeconds  *int    `json:"notify_delay_seconds"`
	NotifyWebhookURL    *string `json:"notify_webhook_url"`
	NotifyWebhookFormat *string `json:"notify_webhook_format"`
	NotifyJobFailed     *bool   `json:"notify_job_failed"`
}

// notifyTouched reports whether the request carries any notification field, so
// a PUT that only changes the encode window doesn't rewrite the notify columns.
func (r *settingsRequest) notifyTouched() bool {
	return r.NotifyEnabled != nil || r.NotifyDelaySeconds != nil ||
		r.NotifyWebhookURL != nil || r.NotifyWebhookFormat != nil || r.NotifyJobFailed != nil
}

func (r *settingsRequest) applyNotify(cfg store.NotifySettings) store.NotifySettings {
	if r.NotifyEnabled != nil {
		cfg.Enabled = *r.NotifyEnabled
	}
	if r.NotifyDelaySeconds != nil {
		cfg.DelaySeconds = *r.NotifyDelaySeconds
	}
	if r.NotifyWebhookURL != nil {
		cfg.WebhookURL = *r.NotifyWebhookURL
	}
	if r.NotifyWebhookFormat != nil {
		cfg.WebhookFormat = *r.NotifyWebhookFormat
	}
	if r.NotifyJobFailed != nil {
		cfg.JobFailed = *r.NotifyJobFailed
	}
	return cfg
}

func (s *Server) handlePutSettings(c *echo.Context) error {
	var req settingsRequest
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	// clock_format is persisted rather than held in config.Live, so it is
	// validated alongside the live knobs but written to the settings row.
	if req.ClockFormat != nil && !store.ValidClockFormat(*req.ClockFormat) {
		return badRequest(c, "clock_format must be \"12h\" or \"24h\"")
	}
	var notifyCfg store.NotifySettings
	if req.notifyTouched() && s.store != nil {
		notifyCfg = req.applyNotify(s.store.Settings.Notify(c.Request().Context()))
		if err := notifyCfg.Validate(); err != nil {
			return badRequest(c, err.Error())
		}
	}
	if err := s.live.Update(req.LiveOverrides); err != nil {
		return badRequest(c, err.Error())
	}
	if !req.LiveOverrides.Empty() && s.store != nil {
		if err := s.persistLiveOverrides(c.Request().Context(), req.LiveOverrides); err != nil {
			return serverError(c, err)
		}
	}
	if req.ClockFormat != nil && s.store != nil {
		if err := s.store.Settings.SetClockFormat(c.Request().Context(), *req.ClockFormat); err != nil {
			return serverError(c, err)
		}
	}
	// Notification settings are persisted too: a webhook URL typed into the UI
	// has no env var behind it to be re-seeded from on restart.
	if req.notifyTouched() && s.store != nil {
		if err := s.store.Settings.SetNotify(c.Request().Context(), notifyCfg); err != nil {
			return serverError(c, err)
		}
	}
	return s.handleGetSettings(c)
}

// persistLiveOverrides folds o into the stored overrides, so the next boot
// restores it over the env seed rather than silently reverting it.
func (s *Server) persistLiveOverrides(ctx context.Context, o config.LiveOverrides) error {
	raw, err := s.store.Settings.LiveOverrides(ctx)
	if err != nil {
		return err
	}
	var stored config.LiveOverrides
	if err := json.Unmarshal([]byte(raw), &stored); err != nil {
		return fmt.Errorf("decode stored settings: %w", err)
	}
	merged, err := json.Marshal(stored.Merge(o))
	if err != nil {
		return err
	}
	return s.store.Settings.SetLiveOverrides(ctx, string(merged))
}

type notifyTestRequest struct {
	WebhookURL    string `json:"notify_webhook_url"`
	WebhookFormat string `json:"notify_webhook_format"`
}

// handleNotifyTest delivers a sample notification so the operator can verify a
// webhook from the Settings page. The URL and format may be supplied in the body
// to test a value before saving it; a delivery failure comes back as a 400 with
// the receiver's own message, since that is the only place a webhook error is
// ever visible.
func (s *Server) handleNotifyTest(c *echo.Context) error {
	if s.notifier == nil {
		return serverError(c, errNotifierUnavailable)
	}
	var req notifyTestRequest
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	if err := s.notifier.SendTest(c.Request().Context(), req.WebhookURL, req.WebhookFormat); err != nil {
		return badRequest(c, err.Error())
	}
	return c.JSON(http.StatusOK, map[string]any{"sent": true})
}

// handlePruneMissing hard-deletes soft-deleted media rows on demand, ignoring
// the retention period — the manual counterpart to the post-scan cleanup. Files
// with a live job are left behind, so the deleted count can be lower than the
// count the settings panel showed.
func (s *Server) handlePruneMissing(c *echo.Context) error {
	ctx := c.Request().Context()

	deleted, err := s.store.Media.PruneMissing(ctx, 0)
	if err != nil {
		return serverError(c, err)
	}
	if deleted > 0 {
		s.recordPruneEvent(ctx, deleted, "manual purge")
	}

	remaining, err := s.store.Media.MissingOverview(ctx)
	if err != nil {
		return serverError(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{
		"deleted":       deleted,
		"missing_files": remaining,
	})
}
