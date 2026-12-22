package api

import (
	"net/http"
	"strconv"
	"time"

	"github.com/labstack/echo/v5"

	"reclaim/internal/media"
	"reclaim/internal/store"
)

// savingsSummaryDTO is the realized-savings roll-up: what encoding has actually
// reclaimed, as opposed to the predicted figures in library_stats.
// Pointers map to JSON null.
type savingsSummaryDTO struct {
	FilesEncoded  int64 `json:"files_encoded"`
	OriginalBytes int64 `json:"original_bytes"`
	OutputBytes   int64 `json:"output_bytes"`
	BytesSaved    int64 `json:"bytes_saved"`
	EncodeSeconds int64 `json:"encode_seconds_total"`

	CompressionRatio float64 `json:"compression_ratio"`

	FilesEncoded7d  int64 `json:"files_encoded_7d"`
	BytesSaved7d    int64 `json:"bytes_saved_7d"`
	FilesEncoded30d int64 `json:"files_encoded_30d"`
	BytesSaved30d   int64 `json:"bytes_saved_30d"`

	FirstCompletedAt *int64 `json:"first_completed_at"`
	LastCompletedAt  *int64 `json:"last_completed_at"`

	BestSavedBytes int64  `json:"best_saved_bytes"`
	BestPath       string `json:"best_path"`

	SavingsEstimateRatio   *float64 `json:"savings_estimate_ratio"`
	SavingsEstimateSamples int64    `json:"savings_estimate_samples"`
	DurationEstimateRatio  *float64 `json:"duration_estimate_ratio"`
	DurationEstimateSample int64    `json:"duration_estimate_samples"`

	MeanEncodeSeconds  *float64 `json:"mean_encode_seconds"`
	BytesSavedPerHour  *float64 `json:"bytes_saved_per_encode_hour"`
	ProjectedSeconds   *int64   `json:"projected_remaining_encode_seconds"`
	RemainingCandidate int64    `json:"remaining_candidates"`
}

type savingsBucketDTO struct {
	Key              string  `json:"key"`
	FilesEncoded     int64   `json:"files_encoded"`
	OriginalBytes    int64   `json:"original_bytes"`
	OutputBytes      int64   `json:"output_bytes"`
	BytesSaved       int64   `json:"bytes_saved"`
	CompressionRatio float64 `json:"compression_ratio"`
}

type savingsDayDTO struct {
	Day           string `json:"day"`
	FilesEncoded  int64  `json:"files_encoded"`
	BytesSaved    int64  `json:"bytes_saved"`
	FilesReplaced int64  `json:"files_replaced"`
	BytesReplaced int64  `json:"bytes_replaced"`
}

type savingsEntryDTO struct {
	JobID         int64   `json:"job_id"`
	MediaFileID   int64   `json:"media_file_id"`
	Path          string  `json:"path"`
	LibraryType   string  `json:"library_type"`
	SourceCodec   *string `json:"source_codec"`
	ResultCodec   *string `json:"result_codec"`
	Width         *int    `json:"width"`
	Height        *int    `json:"height"`
	OriginalBytes int64   `json:"original_size_bytes"`
	OutputBytes   int64   `json:"output_size_bytes"`
	BytesSaved    int64   `json:"bytes_saved"`
	EncodeSeconds *int64  `json:"encode_seconds"`
	CompletedAt   int64   `json:"completed_at"`
}

// replacementSummaryDTO is the roll-up of bytes reclaimed by deleting a file
// and re-acquiring it, rather than by re-encoding it in place.
type replacementSummaryDTO struct {
	Files          int64 `json:"files_replaced"`
	OriginalBytes  int64 `json:"original_bytes"`
	OutputBytes    int64 `json:"output_bytes"`
	BytesDelta     int64 `json:"bytes_delta"`
	BytesReclaimed int64 `json:"bytes_reclaimed"`
	BytesAdded     int64 `json:"bytes_added"`
	Smaller        int64 `json:"replacements_smaller"`
	Larger         int64 `json:"replacements_larger"`

	Files7d       int64 `json:"files_replaced_7d"`
	BytesDelta7d  int64 `json:"bytes_delta_7d"`
	Files30d      int64 `json:"files_replaced_30d"`
	BytesDelta30d int64 `json:"bytes_delta_30d"`

	FirstAt *int64 `json:"first_replaced_at"`
	LastAt  *int64 `json:"last_replaced_at"`

	BestSavedBytes int64  `json:"best_saved_bytes"`
	BestPath       string `json:"best_path"`
}

type replacementEntryDTO struct {
	MediaFileID  int64   `json:"media_file_id"`
	Path         string  `json:"path"`
	PreviousPath string  `json:"previous_path"`
	LibraryType  string  `json:"library_type"`
	MatchKind    string  `json:"match_kind"`
	SourceCodec  *string `json:"source_codec"`
	ResultCodec  *string `json:"result_codec"`
	Width        *int    `json:"width"`
	Height       *int    `json:"height"`
	ResultWidth  *int    `json:"result_width"`
	ResultHeight *int    `json:"result_height"`
	OriginalSize int64   `json:"original_size_bytes"`
	OutputSize   int64   `json:"output_size_bytes"`
	BytesSaved   int64   `json:"bytes_saved"`
	CompletedAt  int64   `json:"completed_at"`
}

func toReplacementSummaryDTO(r *store.ReplacementSummary) replacementSummaryDTO {
	return replacementSummaryDTO{
		Files:          r.Files,
		OriginalBytes:  r.OriginalBytes,
		OutputBytes:    r.OutputBytes,
		BytesDelta:     r.BytesDelta,
		BytesReclaimed: r.BytesReclaimed,
		BytesAdded:     r.BytesAdded,
		Smaller:        r.Smaller,
		Larger:         r.Larger,
		Files7d:        r.Files7d,
		BytesDelta7d:   r.BytesDelta7d,
		Files30d:       r.Files30d,
		BytesDelta30d:  r.BytesDelta30d,
		FirstAt:        r.FirstAt,
		LastAt:         r.LastAt,
		BestSavedBytes: r.BestSavedBytes,
		BestPath:       r.BestPath,
	}
}

func toReplacementEntryDTOs(in []store.ReplacementEntry) []replacementEntryDTO {
	out := make([]replacementEntryDTO, 0, len(in))
	for _, e := range in {
		out = append(out, replacementEntryDTO{
			MediaFileID:  e.MediaFileID,
			Path:         e.Path,
			PreviousPath: e.PreviousPath,
			LibraryType:  e.LibraryType,
			MatchKind:    e.MatchKind,
			SourceCodec:  e.SourceCodec,
			ResultCodec:  e.ResultCodec,
			Width:        e.Width,
			Height:       e.Height,
			ResultWidth:  e.ResultWidth,
			ResultHeight: e.ResultHeight,
			OriginalSize: e.OriginalSize,
			OutputSize:   e.OutputSize,
			BytesSaved:   e.BytesSaved,
			CompletedAt:  e.CompletedAt,
		})
	}
	return out
}

func ratio(num, den int64) float64 {
	if den <= 0 {
		return 0
	}
	return float64(num) / float64(den)
}

func ratioPtr(num, den int64) *float64 {
	if den <= 0 {
		return nil
	}
	v := float64(num) / float64(den)
	return &v
}

func toSavingsBucketDTOs(in []store.SavingsBucket) []savingsBucketDTO {
	out := make([]savingsBucketDTO, 0, len(in))
	for _, b := range in {
		out = append(out, savingsBucketDTO{
			Key:              b.Key,
			FilesEncoded:     b.FilesEncoded,
			OriginalBytes:    b.OriginalBytes,
			OutputBytes:      b.OutputBytes,
			BytesSaved:       b.BytesSaved,
			CompressionRatio: ratio(b.OutputBytes, b.OriginalBytes),
		})
	}
	return out
}

func toSavingsEntryDTOs(in []store.SavingsEntry) []savingsEntryDTO {
	out := make([]savingsEntryDTO, 0, len(in))
	for _, e := range in {
		out = append(out, savingsEntryDTO{
			JobID:         e.JobID,
			MediaFileID:   e.MediaFileID,
			Path:          e.Path,
			LibraryType:   e.LibraryType,
			SourceCodec:   e.SourceCodec,
			ResultCodec:   e.ResultCodec,
			Width:         e.Width,
			Height:        e.Height,
			OriginalBytes: e.OriginalBytes,
			OutputBytes:   e.OutputBytes,
			BytesSaved:    e.BytesSaved,
			EncodeSeconds: e.EncodeSeconds,
			CompletedAt:   e.CompletedAt,
		})
	}
	return out
}

// toSavingsSummaryDTO folds the ledger roll-up together with the outstanding
// candidate count so the projection fields can be derived.
func toSavingsSummaryDTO(s *store.SavingsSummary, remainingCandidates int64) savingsSummaryDTO {
	dto := savingsSummaryDTO{
		FilesEncoded:           s.FilesEncoded,
		OriginalBytes:          s.OriginalBytes,
		OutputBytes:            s.OutputBytes,
		BytesSaved:             s.BytesSaved,
		EncodeSeconds:          s.EncodeSeconds,
		CompressionRatio:       ratio(s.OutputBytes, s.OriginalBytes),
		FilesEncoded7d:         s.FilesEncoded7d,
		BytesSaved7d:           s.BytesSaved7d,
		FilesEncoded30d:        s.FilesEncoded30d,
		BytesSaved30d:          s.BytesSaved30d,
		FirstCompletedAt:       s.FirstCompletedAt,
		LastCompletedAt:        s.LastCompletedAt,
		BestSavedBytes:         s.BestSavedBytes,
		BestPath:               s.BestPath,
		SavingsEstimateRatio:   ratioPtr(s.PredictedActualSum, s.PredictedSavingsSum),
		SavingsEstimateSamples: s.PredictedSamples,
		DurationEstimateRatio:  ratioPtr(s.ActualDurationSum, s.EstimatedDurationSum),
		DurationEstimateSample: s.DurationSamples,
		RemainingCandidate:     remainingCandidates,
	}

	if s.FilesEncoded > 0 && s.EncodeSeconds > 0 {
		mean := float64(s.EncodeSeconds) / float64(s.FilesEncoded)
		dto.MeanEncodeSeconds = &mean

		perHour := float64(s.BytesSaved) / (float64(s.EncodeSeconds) / 3600)
		dto.BytesSavedPerHour = &perHour

		if remainingCandidates > 0 {
			projected := int64(mean * float64(remainingCandidates))
			dto.ProjectedSeconds = &projected
		}
	}
	return dto
}

// handleSavings returns the full realized-savings report: roll-up, breakdowns,
// a daily time series, and the largest and most recent wins — for encodes, and
// separately for replacements (files deleted and re-acquired out of band).
//
// The two are reported side by side rather than merged. They reclaim the same
// bytes but answer different questions: the encode figures are also the
// accuracy record for the savings and duration models, which a replacement has
// no prediction to be scored against.
func (s *Server) handleSavings(c *echo.Context) error {
	ctx := c.Request().Context()

	days := 90
	if raw := c.QueryParam("days"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 || n > 3650 {
			return badRequest(c, "days must be between 1 and 3650")
		}
		days = n
	}

	now := time.Now()
	summary, err := s.store.Savings.Summary(ctx, now.Unix())
	if err != nil {
		return serverError(c, err)
	}

	ov, err := s.store.Stats.Overview(ctx)
	if err != nil {
		return serverError(c, err)
	}
	remaining := remainingCandidates(ov)

	byCodec, err := s.store.Savings.ByCodec(ctx)
	if err != nil {
		return serverError(c, err)
	}
	byTarget, err := s.store.Savings.ByTargetCodec(ctx)
	if err != nil {
		return serverError(c, err)
	}
	byLibrary, err := s.store.Savings.ByLibrary(ctx)
	if err != nil {
		return serverError(c, err)
	}
	byResolution, err := s.store.Savings.ByResolution(ctx)
	if err != nil {
		return serverError(c, err)
	}

	loc := s.live.Location()
	_, offset := now.In(loc).Zone()
	since := now.AddDate(0, 0, -days).Unix()
	daily, err := s.store.Savings.Daily(ctx, since, offset)
	if err != nil {
		return serverError(c, err)
	}

	topWins, err := s.store.Savings.TopWins(ctx, 10)
	if err != nil {
		return serverError(c, err)
	}
	recent, err := s.store.Savings.Recent(ctx, 10)
	if err != nil {
		return serverError(c, err)
	}

	outcomes := map[string]int64{}
	for _, st := range []string{"completed", "failed", "cancelled", "skipped"} {
		n, err := s.store.Jobs.CountJobs(ctx, []string{st}, store.JobFilter{})
		if err != nil {
			return serverError(c, err)
		}
		outcomes[st] = n
	}

	replacements, err := s.store.Savings.ReplacementSummary(ctx, now.Unix())
	if err != nil {
		return serverError(c, err)
	}
	replacementsByLibrary, err := s.store.Savings.ReplacementsByLibrary(ctx)
	if err != nil {
		return serverError(c, err)
	}
	recentReplacements, err := s.store.Savings.RecentReplacements(ctx, 10)
	if err != nil {
		return serverError(c, err)
	}
	topReplacements, err := s.store.Savings.TopReplacements(ctx, 10)
	if err != nil {
		return serverError(c, err)
	}

	return c.JSON(http.StatusOK, map[string]any{
		"summary": toSavingsSummaryDTO(summary, remaining),
		"replacements": map[string]any{
			"summary":    toReplacementSummaryDTO(replacements),
			"by_library": toSavingsBucketDTOs(replacementsByLibrary),
			"recent":     toReplacementEntryDTOs(recentReplacements),
			"top":        toReplacementEntryDTOs(topReplacements),
		},
		"by_codec":        toSavingsBucketDTOs(byCodec),
		"by_target_codec": toSavingsBucketDTOs(byTarget),
		"by_library":      toSavingsBucketDTOs(byLibrary),
		"by_resolution":   toSavingsBucketDTOs(byResolution),
		"daily":           toSavingsDayDTOs(daily),
		"top_wins":        toSavingsEntryDTOs(topWins),
		"recent":          toSavingsEntryDTOs(recent),
		"job_outcomes":    outcomes,
		"days":            days,
	})
}

func toSavingsDayDTOs(in []store.SavingsDay) []savingsDayDTO {
	out := make([]savingsDayDTO, 0, len(in))
	for _, d := range in {
		out = append(out, savingsDayDTO{
			Day:           d.Day,
			FilesEncoded:  d.FilesEncoded,
			BytesSaved:    d.BytesSaved,
			FilesReplaced: d.FilesReplaced,
			BytesReplaced: d.BytesReplaced,
		})
	}
	return out
}

// remainingCandidates counts the active files not already in an efficient codec.
func remainingCandidates(ov *store.LibraryStats) int64 {
	var efficient int64
	for _, c := range ov.ByCodec {
		codec := c.Codec
		if media.IsEfficientCodec(&codec) {
			efficient += c.FileCount
		}
	}
	if n := ov.TotalFiles - efficient; n > 0 {
		return n
	}
	return 0
}
