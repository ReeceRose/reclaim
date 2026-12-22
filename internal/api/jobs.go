package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/labstack/echo/v5"

	"reclaim/internal/config"
	ijobs "reclaim/internal/jobs"
	"reclaim/internal/media"
	"reclaim/internal/store"
)

type createJobsRequest struct {
	FileIDs   []int64              `json:"file_ids"`
	Filter    *candidateFilterBody `json:"filter"`
	ProfileID *int64               `json:"profile_id"`
}

type candidateFilterBody struct {
	LibraryType string `json:"library_type"`
	VideoCodec  string `json:"video_codec"`
	Height      string `json:"height"`
	Search      string `json:"search"`
	Series      string `json:"series"`
	Season      *int   `json:"season"`
}

// handleCreateJobs enqueues one job per eligible file and echoes the resolved
// selection back so the UI's confirm step is honest about exactly what was
// queued and what was skipped.
func (s *Server) handleCreateJobs(c *echo.Context) error {
	ctx := c.Request().Context()
	var req createJobsRequest
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	switch {
	case len(req.FileIDs) > 0 && req.Filter != nil:
		return badRequest(c, "specify file_ids or filter, not both")
	case len(req.FileIDs) == 0 && req.Filter == nil:
		return badRequest(c, "file_ids or filter is required")
	case req.Filter != nil:
		if req.Filter.Season != nil && req.Filter.Series == "" {
			return badRequest(c, "filter.season requires filter.series")
		}
		matches, err := s.store.Media.AllCandidates(ctx, store.CandidateFilter{
			LibraryType: req.Filter.LibraryType,
			VideoCodec:  req.Filter.VideoCodec,
			Height:      req.Filter.Height,
			Search:      req.Filter.Search,
			SeriesTitle: req.Filter.Series,
			Season:      req.Filter.Season,
		})
		if err != nil {
			return badRequest(c, err.Error())
		}
		for i := range matches {
			req.FileIDs = append(req.FileIDs, matches[i].ID)
		}
	}

	// Resolve the profile: explicit id, else the default.
	var profile *store.TranscodeProfile
	var err error
	if req.ProfileID != nil {
		profile, err = s.store.Profiles.GetByID(ctx, *req.ProfileID)
		if errors.Is(err, store.ErrNotFound) || (err == nil && profile.Deleted) {
			return badRequest(c, "profile not found")
		}
	} else {
		profile, err = s.store.Profiles.GetDefault(ctx)
		if errors.Is(err, store.ErrNotFound) {
			return badRequest(c, "no default profile configured; specify profile_id")
		}
	}
	if err != nil {
		return serverError(c, err)
	}
	if msg := s.profileUnqueueable(profile); msg != "" {
		return badRequest(c, msg)
	}

	rateLookup, err := s.store.Jobs.LearnedEncodeRates(ctx)
	if err != nil {
		return serverError(c, err)
	}

	queued := make([]queuedItem, 0, len(req.FileIDs))
	skipped := make([]skippedItem, 0)
	now := time.Now().Unix()
	for _, fid := range dedupeIDs(req.FileIDs) {
		item, reason, err := s.queueFile(ctx, fid, profile, rateLookup, now)
		if err != nil {
			return serverError(c, err)
		}
		if reason != "" {
			skipped = append(skipped, skippedItem{MediaFileID: fid, Reason: reason})
			continue
		}
		queued = append(queued, item)
	}

	if len(queued) > 0 {
		s.hub.Broadcast("jobs_queued", map[string]any{
			"count":      len(queued),
			"profile_id": profile.ID,
		})
	}

	return c.JSON(http.StatusOK, map[string]any{
		"profile":                  toProfileDTO(profile),
		string(ijobs.StatusQueued): queued,
		"skipped":                  skipped,
	})
}

type queuedItem struct {
	JobID       int64  `json:"job_id"`
	MediaFileID int64  `json:"media_file_id"`
	Path        string `json:"path"`
}

type skippedItem struct {
	MediaFileID int64  `json:"media_file_id"`
	Reason      string `json:"reason"`
}

func (s *Server) profileUnqueueable(profile *store.TranscodeProfile) string {
	target := media.NormalizeTargetCodec(profile.Codec)
	enc, ok := media.EncoderFor(target)
	if !ok {
		return fmt.Sprintf("profile %q has an unsupported codec %q", profile.Name, profile.Codec)
	}
	if !s.encoderAvailable(target) {
		return encoderUnavailableMsg(enc)
	}
	return ""
}

func (s *Server) queueFile(ctx context.Context, fid int64, profile *store.TranscodeProfile, rateLookup *media.EncodeRateLookup, now int64) (queuedItem, string, error) {
	f, err := s.store.Media.GetByID(ctx, fid)
	if errors.Is(err, store.ErrNotFound) {
		return queuedItem{}, "file not found", nil
	}
	if err != nil {
		return queuedItem{}, "", err
	}
	if f.Status != store.MediaStatusActive {
		return queuedItem{}, "file is not active", nil
	}
	if f.IsEfficientCodec {
		return queuedItem{}, "file is already in an efficient codec", nil
	}
	blocked, err := s.store.Jobs.HasBlockingJob(ctx, fid)
	if err != nil {
		return queuedItem{}, "", err
	}
	if blocked {
		return queuedItem{}, "file already has an active or completed job", nil
	}

	target := media.NormalizeTargetCodec(profile.Codec)
	encodeCodec := string(target)
	predictedSavings := s.store.SavingsModel.PredictFor(target, f.VideoCodec, f.IsEfficientCodec, f.SizeBytes)
	rate, _, _ := media.ResolveEncodeRate(profile.ID, target, profile.Preset, profile.CRF, rateLookup)
	var initialEstimate *int64
	if est := media.PredictedEncodeSeconds(rate, f.DurationSeconds, f.Width, f.Height); est > 0 {
		initialEstimate = &est
	}

	jobID, err := s.store.Jobs.Create(ctx, &store.TranscodeJob{
		MediaFileID:                     fid,
		ProfileID:                       profile.ID,
		Status:                          string(ijobs.StatusQueued),
		QueuedAt:                        now,
		OriginalSizeBytes:               f.SizeBytes,
		EncodeCodec:                     &encodeCodec,
		EncodePreset:                    &profile.Preset,
		EncodeCRF:                       &profile.CRF,
		EncodeExtraArgs:                 profile.ExtraArgs,
		PredictedSavingsBytes:           &predictedSavings,
		InitialEstimatedDurationSeconds: initialEstimate,
	})
	if err != nil {
		return queuedItem{}, "", err
	}
	return queuedItem{JobID: jobID, MediaFileID: fid, Path: f.Path}, "", nil
}

// parseStatusFilter splits a comma-separated status query param (e.g.
// "completed,failed") into its parts, dropping blanks.
func parseStatusFilter(raw string) []string {
	if raw == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// includesStatus reports whether statuses contains target, or is unfiltered
// (which matches everything).
func includesStatus(statuses []string, target string) bool {
	return len(statuses) == 0 || slices.Contains(statuses, target)
}

// parseJobFilter reads the JobFilter query params shared by GET /api/jobs:
// search, library_type, video_codec, encode_codec, profile_id, and forced=true.
func parseJobFilter(c *echo.Context) (store.JobFilter, error) {
	f := store.JobFilter{
		Search:      strings.TrimSpace(c.QueryParam("search")),
		LibraryType: c.QueryParam("library_type"),
		VideoCodec:  c.QueryParam("video_codec"),
		EncodeCodec: c.QueryParam("encode_codec"),
		ForcedOnly:  c.QueryParam("forced") == "true",
	}
	if raw := c.QueryParam("profile_id"); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil {
			return f, errors.New("invalid profile_id")
		}
		f.ProfileID = id
	}
	if raw := c.QueryParam("media_file_id"); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil {
			return f, errors.New("invalid media_file_id")
		}
		f.MediaFileID = id
	}
	return f, nil
}

// handleListJobs returns one page of jobs, optionally filtered by status and
// the JobFilter params, with a 1-based queue position attached to queued jobs. Pass
// `order=recent` to sort by completion time (for history views) instead of
// the default queue order (for queue views).
func (s *Server) handleListJobs(c *echo.Context) error {
	ctx := c.Request().Context()

	limit, offset, err := parseLimitOffset(c, defaultPageLimit, maxPageLimit)
	if err != nil {
		return badRequest(c, err.Error())
	}

	statuses := parseStatusFilter(c.QueryParam("status"))
	filter, err := parseJobFilter(c)
	if err != nil {
		return badRequest(c, err.Error())
	}
	orderBy := ""
	if c.QueryParam("order") == "recent" {
		orderBy = "recent"
	}

	jobs, err := s.store.Jobs.ListWithPath(ctx, store.JobListQuery{
		Statuses: statuses,
		Filter:   filter,
		OrderBy:  orderBy,
		Limit:    limit,
		Offset:   offset,
	})
	if err != nil {
		return serverError(c, err)
	}

	positions, err := s.store.Jobs.QueuedPositions(ctx)
	if err != nil {
		return serverError(c, err)
	}

	lookup, err := s.store.Jobs.LearnedEncodeRates(ctx)
	if err != nil {
		return serverError(c, err)
	}

	out := make([]jobDTO, 0, len(jobs))
	for i := range jobs {
		out = append(out, toJobDTO(&jobs[i], positions[jobs[i].ID], lookup))
	}

	// The summary blocks describe the whole filtered set rather than this
	// request's page, and are returned on every page: numbered pagination needs
	// total_count to know how many pages there are, and the header totals must
	// not vanish when the user steps off page 1. total_count honours the filter
	// — it sizes the pager — while the queue totals keep describing the whole
	// queue, as positions do; a filtered queue view gets its own filtered_queue
	// block instead. The history block honours the filter, so a filtered history
	// view totals what it lists.
	resp := map[string]any{"items": out}
	if total, err := s.store.Jobs.CountJobs(ctx, statuses, filter); err == nil {
		resp["total_count"] = total
	}

	if filter.Active() && includesStatus(statuses, string(ijobs.StatusQueued)) {
		matches, err := s.store.Jobs.ListWithPath(ctx, store.JobListQuery{
			Statuses: []string{string(ijobs.StatusQueued)},
			Filter:   filter,
			NoLimit:  true,
		})
		if err != nil {
			return serverError(c, err)
		}
		var fq filteredQueueDTO
		for i := range matches {
			dto := toJobDTO(&matches[i], 0, lookup)
			fq.Count++
			fq.OriginalSizeBytes += matches[i].OriginalSizeBytes
			if dto.PredictedSavingsBytes != nil {
				fq.PredictedSavingsBytes += *dto.PredictedSavingsBytes
			}
			if dto.EstimatedDurationSeconds != nil {
				fq.EstimatedSeconds += *dto.EstimatedDurationSeconds
			}
		}
		resp["filtered_queue"] = fq
	}

	if includesStatus(statuses, string(ijobs.StatusQueued)) {
		if err := s.addQueueSummary(ctx, resp, lookup); err != nil {
			return serverError(c, err)
		}
	}

	if includesStatus(statuses, string(ijobs.StatusCompleted)) ||
		includesStatus(statuses, string(ijobs.StatusFailed)) ||
		includesStatus(statuses, string(ijobs.StatusSkipped)) {
		if h, err := s.store.Jobs.HistorySummary(ctx, statuses, filter); err == nil {
			resp["history"] = historySummaryDTO{
				CompletedCount:    h.CompletedCount,
				FailedCount:       h.FailedCount,
				CancelledCount:    h.CancelledCount,
				SkippedCount:      h.SkippedCount,
				OriginalSizeBytes: h.OriginalSizeBytes,
				OutputSizeBytes:   h.OutputSizeBytes,
				BytesSaved:        h.OriginalSizeBytes - h.OutputSizeBytes,
				EncodeSeconds:     h.EncodeSeconds,
			}
		}
		if codecs, err := s.store.Jobs.SourceCodecs(ctx, statuses); err == nil {
			resp["history_source_codecs"] = codecs
		}
	}
	return c.JSON(http.StatusOK, resp)
}

// addQueueSummary totals the whole queue, whatever filter the page request
// carries, and projects when it will finish.
func (s *Server) addQueueSummary(ctx context.Context, resp map[string]any, lookup *media.EncodeRateLookup) error {
	queueJobs, err := s.store.Jobs.ListWithPath(ctx, store.JobListQuery{
		Statuses: []string{string(ijobs.StatusQueued), string(ijobs.StatusRunning)},
		NoLimit:  true,
	})
	if err != nil {
		return err
	}
	var queueTotalEstimated int64
	var queuedCount, queuedOriginal, queuedPredictedSavings int64
	var runningLeft time.Duration
	var forcedDurations, queuedDurations []time.Duration
	for i := range queueJobs {
		dto := toJobDTO(&queueJobs[i], 0, lookup)
		switch queueJobs[i].Status {
		case string(ijobs.StatusQueued):
			queuedCount++
			// Byte totals are queued-only, matching queued_count. The
			// running job's bytes are already partly on disk as the temp
			// output, so counting them as outstanding would overstate.
			queuedOriginal += queueJobs[i].OriginalSizeBytes
			if dto.PredictedSavingsBytes != nil {
				queuedPredictedSavings += *dto.PredictedSavingsBytes
			}
			if dto.EstimatedDurationSeconds != nil {
				queueTotalEstimated += *dto.EstimatedDurationSeconds
				d := time.Duration(*dto.EstimatedDurationSeconds) * time.Second
				if queueJobs[i].Forced {
					forcedDurations = append(forcedDurations, d)
				} else {
					queuedDurations = append(queuedDurations, d)
				}
			}
		case string(ijobs.StatusRunning):
			if dto.EstimatedDurationSeconds != nil {
				remaining := *dto.EstimatedDurationSeconds
				if queueJobs[i].StartedAt != nil {
					elapsed := time.Now().Unix() - *queueJobs[i].StartedAt
					remaining -= elapsed
					if remaining < 0 {
						remaining = 0
					}
				}
				queueTotalEstimated += remaining
				runningLeft += time.Duration(remaining) * time.Second
			}
		}
	}
	if queueTotalEstimated > 0 {
		resp["queue_total_estimated_seconds"] = queueTotalEstimated
		now := time.Now().In(s.live.Location())
		var resumeAt time.Time
		held := false
		if pause, err := s.store.Settings.QueuePause(ctx); err == nil && pause.ActiveAt(now.Unix()) {
			if pause.ResumeAt != nil {
				resumeAt = time.Unix(*pause.ResumeAt, 0)
			} else {
				held = len(queuedDurations) > 0
			}
		}
		if !held {
			finish := config.ProjectQueueFinish(
				now,
				s.live.EncodeWindowStart(), s.live.EncodeWindowEnd(),
				runningLeft, forcedDurations, queuedDurations, resumeAt,
			)
			resp["queue_estimated_finish_at"] = finish.Unix()
		}
	}
	if queuedCount > 0 {
		resp["queued_count"] = queuedCount
		resp["queue_total_original_bytes"] = queuedOriginal
		resp["queue_total_predicted_savings_bytes"] = queuedPredictedSavings
	}
	return nil
}

// filteredQueueDTO totals the queued jobs a filtered GET /api/jobs matches,
// so the UI can show what a show or season costs before prioritising it.
type filteredQueueDTO struct {
	Count                 int64 `json:"count"`
	OriginalSizeBytes     int64 `json:"original_size_bytes"`
	PredictedSavingsBytes int64 `json:"predicted_savings_bytes"`
	EstimatedSeconds      int64 `json:"estimated_seconds"`
}

// jobFilterBody is JobFilter as a JSON body, for the bulk queue actions.
type jobFilterBody struct {
	Search      string `json:"search"`
	LibraryType string `json:"library_type"`
	VideoCodec  string `json:"video_codec"`
	EncodeCodec string `json:"encode_codec"`
	ProfileID   int64  `json:"profile_id"`
	Forced      bool   `json:"forced"`
}

func (b jobFilterBody) toFilter() store.JobFilter {
	return store.JobFilter{
		Search:      strings.TrimSpace(b.Search),
		LibraryType: b.LibraryType,
		VideoCodec:  b.VideoCodec,
		EncodeCodec: b.EncodeCodec,
		ProfileID:   b.ProfileID,
		ForcedOnly:  b.Forced,
	}
}

// queueSelection names the queued jobs a bulk action applies to: explicit
// job_ids, or every queued job matching filter — the same match GET /api/jobs
// applies, so a filtered view can be acted on wholesale without the client
// paging through every match to collect ids.
type queueSelection struct {
	JobIDs []int64        `json:"job_ids"`
	Filter *jobFilterBody `json:"filter"`
}

// resolve returns the selected ids, or a message for a malformed selection.
func (q queueSelection) resolve(ctx context.Context, st *store.Store) ([]int64, string, error) {
	ids := dedupeIDs(q.JobIDs)
	switch {
	case len(ids) > 0 && q.Filter != nil:
		return nil, "specify job_ids or filter, not both", nil
	case len(ids) > 0:
		return ids, "", nil
	case q.Filter != nil:
		ids, err := st.Jobs.QueuedIDs(ctx, q.Filter.toFilter())
		return ids, "", err
	default:
		return nil, "job_ids or filter is required", nil
	}
}

type reorderJobsRequest struct {
	queueSelection
	Position string `json:"position"`
}

// handleReorderJobs moves queued jobs to the top or bottom of the queue, or
// one place up or down it.
func (s *Server) handleReorderJobs(c *echo.Context) error {
	ctx := c.Request().Context()
	var req reorderJobsRequest
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	switch req.Position {
	case "top", "bottom", "up", "down":
	default:
		return badRequest(c, `position must be "top", "bottom", "up", or "down"`)
	}

	ids, msg, err := req.resolve(ctx, s.store)
	if err != nil {
		return serverError(c, err)
	}
	if msg != "" {
		return badRequest(c, msg)
	}

	var moved int
	switch req.Position {
	case "up", "down":
		moved, err = s.store.Jobs.StepQueued(ctx, ids, req.Position == "up")
	default:
		moved, err = s.store.Jobs.MoveQueued(ctx, ids, req.Position == "top")
	}
	if err != nil {
		return serverError(c, err)
	}
	if moved > 0 {
		s.hub.Broadcast("jobs_reordered", map[string]any{"count": moved, "position": req.Position})
	}
	return c.JSON(http.StatusOK, map[string]any{"moved": moved, "position": req.Position})
}

// queueSortKeys are the orders POST /api/jobs/sort can rewrite the queue into.
// Each compares two queued jobs and reports whether a should run first; jobs
// missing the figure a key needs sort after those that have it.
var queueSortKeys = map[string]func(a, b jobDTO) bool{
	"savings_desc": func(a, b jobDTO) bool {
		return desc(a.PredictedSavingsBytes, b.PredictedSavingsBytes)
	},
	"savings_per_hour_desc": func(a, b jobDTO) bool {
		return desc(savingsPerSecond(a), savingsPerSecond(b))
	},
	"duration_asc": func(a, b jobDTO) bool {
		return asc(a.EstimatedDurationSeconds, b.EstimatedDurationSeconds)
	},
	"size_desc": func(a, b jobDTO) bool {
		return a.OriginalSizeBytes > b.OriginalSizeBytes
	},
	"path_asc": func(a, b jobDTO) bool {
		return strings.ToLower(derefStr(a.SourcePath)) < strings.ToLower(derefStr(b.SourcePath))
	},
	"queued_at_asc": func(a, b jobDTO) bool {
		if a.QueuedAt != b.QueuedAt {
			return a.QueuedAt < b.QueuedAt
		}
		return a.ID < b.ID
	},
	"queued_at_desc": func(a, b jobDTO) bool {
		if a.QueuedAt != b.QueuedAt {
			return a.QueuedAt > b.QueuedAt
		}
		return a.ID > b.ID
	},
}

func savingsPerSecond(j jobDTO) *float64 {
	if j.PredictedSavingsBytes == nil || j.EstimatedDurationSeconds == nil || *j.EstimatedDurationSeconds <= 0 {
		return nil
	}
	v := float64(*j.PredictedSavingsBytes) / float64(*j.EstimatedDurationSeconds)
	return &v
}

func desc[T int64 | float64](a, b *T) bool {
	if a == nil || b == nil {
		return a != nil && b == nil
	}
	return *a > *b
}

func asc[T int64 | float64](a, b *T) bool {
	if a == nil || b == nil {
		return a != nil && b == nil
	}
	return *a < *b
}

func derefStr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

type sortQueueRequest struct {
	Filter *jobFilterBody `json:"filter"`
	By     string         `json:"by"`
}

// handleSortQueue rewrites the queue order by one of queueSortKeys. With a
// filter, only the matching jobs are sorted, among the positions they already
// hold; the rest of the queue keeps its places. Ties keep their current order.
func (s *Server) handleSortQueue(c *echo.Context) error {
	ctx := c.Request().Context()
	var req sortQueueRequest
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	less, ok := queueSortKeys[req.By]
	if !ok {
		return badRequest(c, "unknown sort key")
	}
	var filter store.JobFilter
	if req.Filter != nil {
		filter = req.Filter.toFilter()
	}

	queued, err := s.store.Jobs.ListWithPath(ctx, store.JobListQuery{
		Statuses: []string{string(ijobs.StatusQueued)},
		Filter:   filter,
		NoLimit:  true,
	})
	if err != nil {
		return serverError(c, err)
	}
	lookup, err := s.store.Jobs.LearnedEncodeRates(ctx)
	if err != nil {
		return serverError(c, err)
	}
	dtos := make([]jobDTO, len(queued))
	for i := range queued {
		dtos[i] = toJobDTO(&queued[i], 0, lookup)
	}
	sort.SliceStable(dtos, func(a, b int) bool { return less(dtos[a], dtos[b]) })
	ids := make([]int64, len(dtos))
	for i, d := range dtos {
		ids[i] = d.ID
	}

	n, err := s.store.Jobs.ApplyQueueOrder(ctx, ids)
	if err != nil {
		return serverError(c, err)
	}
	if n > 0 {
		s.hub.Broadcast("jobs_reordered", map[string]any{"count": n, "sort": req.By})
	}
	return c.JSON(http.StatusOK, map[string]any{"sorted": n, "by": req.By})
}

// handleBulkCancel cancels every queued job in the selection. The running job
// is never included — cancel it by id, which hands the kill to the worker.
func (s *Server) handleBulkCancel(c *echo.Context) error {
	ctx := c.Request().Context()
	var req queueSelection
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	ids, msg, err := req.resolve(ctx, s.store)
	if err != nil {
		return serverError(c, err)
	}
	if msg != "" {
		return badRequest(c, msg)
	}
	n, eventID, err := s.store.CancelQueuedJobs(ctx, ids, time.Now().Unix())
	if err != nil {
		return serverError(c, err)
	}
	if n > 0 {
		s.hub.Broadcast("job_cancelled", map[string]any{"count": n})
		s.hub.Broadcast("event_created", map[string]any{
			"id":         eventID,
			"type":       store.EventJobCancelled,
			"severity":   store.SeverityInfo,
			"message":    fmt.Sprintf("Cancelled %d queued jobs", n),
			"created_at": time.Now().Unix(),
			"metadata":   map[string]any{"count": n},
		})
	}
	return c.JSON(http.StatusOK, map[string]any{"cancelled": n})
}

// handleBulkForce marks every queued job in the selection as forced, so the
// worker runs them ahead of the rest, outside the encode window.
func (s *Server) handleBulkForce(c *echo.Context) error {
	ctx := c.Request().Context()
	var req queueSelection
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	ids, msg, err := req.resolve(ctx, s.store)
	if err != nil {
		return serverError(c, err)
	}
	if msg != "" {
		return badRequest(c, msg)
	}
	n, err := s.store.Jobs.ForceQueued(ctx, ids)
	if err != nil {
		return serverError(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"forced": n})
}

type historySelection struct {
	JobIDs []int64        `json:"job_ids"`
	Filter *jobFilterBody `json:"filter"`
	Status string         `json:"status"`
}

func (h historySelection) resolve(ctx context.Context, st *store.Store, allowed ...ijobs.Status) ([]int64, string, error) {
	ids := dedupeIDs(h.JobIDs)
	switch {
	case len(ids) > 0 && h.Filter != nil:
		return nil, "specify job_ids or filter, not both", nil
	case len(ids) > 0:
		return ids, "", nil
	case h.Filter == nil:
		return nil, "job_ids or filter is required", nil
	}
	switch h.Status {
	case "", string(ijobs.StatusCompleted), string(ijobs.StatusFailed), string(ijobs.StatusSkipped):
	default:
		return nil, `status must be "completed", "failed", "skipped", or empty`, nil
	}
	var statuses []string
	for _, a := range allowed {
		if h.Status == "" || h.Status == string(a) {
			statuses = append(statuses, string(a))
		}
	}
	if len(statuses) == 0 {
		return nil, "", nil
	}
	ids, err := st.Jobs.MatchingIDs(ctx, statuses, h.Filter.toFilter())
	return ids, "", err
}

type retrySkip struct {
	JobID  int64  `json:"job_id"`
	Reason string `json:"reason"`
}

func (s *Server) handleRetryJobs(c *echo.Context) error {
	ctx := c.Request().Context()
	var req historySelection
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	ids, msg, err := req.resolve(ctx, s.store, ijobs.StatusFailed)
	if err != nil {
		return serverError(c, err)
	}
	if msg != "" {
		return badRequest(c, msg)
	}

	rateLookup, err := s.store.Jobs.LearnedEncodeRates(ctx)
	if err != nil {
		return serverError(c, err)
	}
	profiles := map[int64]*store.TranscodeProfile{}
	profileFor := func(id int64) (*store.TranscodeProfile, error) {
		if p, ok := profiles[id]; ok {
			return p, nil
		}
		p, err := s.store.Profiles.GetByID(ctx, id)
		if errors.Is(err, store.ErrNotFound) || (err == nil && p.Deleted) {
			p, err = s.store.Profiles.GetDefault(ctx)
		}
		if err != nil {
			return nil, err
		}
		profiles[id] = p
		return p, nil
	}

	now := time.Now().Unix()
	queuedFiles := map[int64]bool{}
	var retried []int64
	skipped := make([]retrySkip, 0)
	for _, id := range ids {
		job, err := s.store.Jobs.GetByID(ctx, id)
		if errors.Is(err, store.ErrNotFound) {
			skipped = append(skipped, retrySkip{id, "job not found"})
			continue
		}
		if err != nil {
			return serverError(c, err)
		}
		if job.Status != string(ijobs.StatusFailed) {
			skipped = append(skipped, retrySkip{id, "job did not fail"})
			continue
		}
		if queuedFiles[job.MediaFileID] {
			retried = append(retried, id)
			continue
		}
		profile, err := profileFor(job.ProfileID)
		if errors.Is(err, store.ErrNotFound) {
			skipped = append(skipped, retrySkip{id, "no profile to queue it on"})
			continue
		}
		if err != nil {
			return serverError(c, err)
		}
		if reason := s.profileUnqueueable(profile); reason != "" {
			skipped = append(skipped, retrySkip{id, reason})
			continue
		}
		_, reason, err := s.queueFile(ctx, job.MediaFileID, profile, rateLookup, now)
		if err != nil {
			return serverError(c, err)
		}
		if reason != "" {
			skipped = append(skipped, retrySkip{id, reason})
			continue
		}
		queuedFiles[job.MediaFileID] = true
		retried = append(retried, id)
	}

	if _, err := s.store.Jobs.DismissMany(ctx, retried, now); err != nil {
		return serverError(c, err)
	}
	if len(queuedFiles) > 0 {
		s.hub.Broadcast("jobs_queued", map[string]any{"count": len(queuedFiles)})
	}
	return c.JSON(http.StatusOK, map[string]any{
		"queued":  len(queuedFiles),
		"skipped": skipped,
	})
}

func (s *Server) handleDismissJobs(c *echo.Context) error {
	ctx := c.Request().Context()
	var req historySelection
	if err := c.Bind(&req); err != nil {
		return badRequest(c, "invalid JSON body")
	}
	ids, msg, err := req.resolve(ctx, s.store, ijobs.StatusCompleted, ijobs.StatusFailed, ijobs.StatusSkipped)
	if err != nil {
		return serverError(c, err)
	}
	if msg != "" {
		return badRequest(c, msg)
	}
	n, err := s.store.Jobs.DismissMany(ctx, ids, time.Now().Unix())
	if err != nil {
		return serverError(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"dismissed": n})
}

// handleCancelJob cancels a queued/running/verifying job. The worker performs
// the process kill + temp cleanup for a running job; here we flip the state so
// it stops being pulled / gets reconciled.
func (s *Server) handleCancelJob(c *echo.Context) error {
	ctx := c.Request().Context()
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		return badRequest(c, "invalid job id")
	}
	job, err := s.store.Jobs.GetByID(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		return c.JSON(http.StatusNotFound, errorBody("job not found"))
	}
	if err != nil {
		return serverError(c, err)
	}
	switch job.Status {
	case string(ijobs.StatusRunning), string(ijobs.StatusVerifying):
		// Hand off to the worker: it kills the ffmpeg process group, removes the
		// temp, leaves the original untouched, and flips the state to cancelled.
		// If the worker isn't actually running it (e.g. across a restart before
		// reconcile), fall through to a direct state flip.
		if s.canceller != nil && s.canceller.Cancel(id) {
			return c.JSON(http.StatusOK, map[string]any{"job_id": id, "status": "cancelling"})
		}
		eventID, err := s.store.CancelJob(ctx, id, time.Now().Unix(), `{"job_id":`+strconv.FormatInt(id, 10)+`}`)
		if err != nil {
			return serverError(c, err)
		}
		s.hub.Broadcast("job_cancelled", map[string]any{"job_id": id})
		s.hub.Broadcast("event_created", apiEventPayload(eventID, store.EventJobCancelled, store.SeverityInfo, "Job cancelled", id))
		return c.JSON(http.StatusOK, map[string]any{"job_id": id, "status": "cancelled"})
	case string(ijobs.StatusQueued):
		// A queued job is just dropped. The guarded transition also wins the race
		// against the worker claiming it at the same moment.
		eventID, err := s.store.CancelJob(ctx, id, time.Now().Unix(), `{"job_id":`+strconv.FormatInt(id, 10)+`}`)
		if err != nil {
			return serverError(c, err)
		}
		s.hub.Broadcast("job_cancelled", map[string]any{"job_id": id})
		s.hub.Broadcast("event_created", apiEventPayload(eventID, store.EventJobCancelled, store.SeverityInfo, "Job cancelled", id))
		return c.JSON(http.StatusOK, map[string]any{"job_id": id, "status": "cancelled"})
	default:
		return c.JSON(http.StatusConflict, errorBody("job is not cancellable in its current state"))
	}
}

// handleForceJob marks a queued job as forced so the worker runs it immediately,
// bypassing the encode window.
func (s *Server) handleForceJob(c *echo.Context) error {
	ctx := c.Request().Context()
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		return badRequest(c, "invalid job id")
	}
	if err := s.store.Jobs.Force(ctx, id); errors.Is(err, store.ErrNotFound) {
		return c.JSON(http.StatusNotFound, errorBody("job not found"))
	} else if errors.Is(err, store.ErrIllegalTransition) {
		return c.JSON(http.StatusConflict, errorBody("job is not in the queued state"))
	} else if err != nil {
		return serverError(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"job_id": id, "forced": true})
}

// handleDeleteJob hides a completed/failed/cancelled job from the history
// list. The row is kept (not deleted) so it still counts toward learned
// compression ratios and the completed-job dedupe guard. Queued/running/
// verifying jobs must be cancelled first.
func (s *Server) handleDeleteJob(c *echo.Context) error {
	ctx := c.Request().Context()
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		return badRequest(c, "invalid job id")
	}
	if err := s.store.Jobs.Dismiss(ctx, id, time.Now().Unix()); errors.Is(err, store.ErrNotFound) {
		return c.JSON(http.StatusNotFound, errorBody("job not found"))
	} else if errors.Is(err, store.ErrIllegalTransition) {
		return c.JSON(http.StatusConflict, errorBody("job must be cancelled before it can be deleted"))
	} else if err != nil {
		return serverError(c, err)
	}
	return c.NoContent(http.StatusNoContent)
}

func dedupeIDs(ids []int64) []int64 {
	seen := make(map[int64]struct{}, len(ids))
	out := make([]int64, 0, len(ids))
	for _, id := range ids {
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}
