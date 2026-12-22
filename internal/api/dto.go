package api

import (
	"log/slog"
	"net/http"

	"github.com/labstack/echo/v5"

	"reclaim/internal/jobs"
	"reclaim/internal/media"
	"reclaim/internal/store"
)

func errorBody(msg string) map[string]string { return map[string]string{"error": msg} }

func badRequest(c *echo.Context, msg string) error {
	return c.JSON(http.StatusBadRequest, errorBody(msg))
}

func serverError(c *echo.Context, err error) error {
	slog.Error("api: internal error", "path", c.Path(), "err", err)
	return c.JSON(http.StatusInternalServerError, errorBody("internal error"))
}

// mediaFileDTO is the wire shape of a media file. Pointers map to JSON null.
type mediaFileDTO struct {
	ID                    int64    `json:"id"`
	Path                  string   `json:"path"`
	LibraryType           string   `json:"library_type"`
	SizeBytes             int64    `json:"size_bytes"`
	Mtime                 int64    `json:"mtime"`
	VideoCodec            *string  `json:"video_codec"`
	VideoCodecProfile     *string  `json:"video_codec_profile"`
	Width                 *int     `json:"width"`
	Height                *int     `json:"height"`
	DurationSeconds       *float64 `json:"duration_seconds"`
	BitrateKbps           *int     `json:"bitrate_kbps"`
	AudioCodec            *string  `json:"audio_codec"`
	AudioChannels         *int     `json:"audio_channels"`
	ContainerFormat       *string  `json:"container_format"`
	IsEfficientCodec      bool     `json:"is_efficient_codec"`
	PredictedSavingsBytes int64    `json:"predicted_savings_bytes"`
	// EstimatedEncodeSeconds is the default profile's predicted encode time.
	// Only the candidates list populates it.
	EstimatedEncodeSeconds *int64  `json:"estimated_encode_seconds,omitempty"`
	OversizeRatio          float64 `json:"oversize_ratio"`
	IsOversized            bool    `json:"is_oversized"`
	LastProbedAt           *int64  `json:"last_probed_at"`
	ProbeError             *string `json:"probe_error"`
	Status                 string  `json:"status"`
	CandidateState         string  `json:"candidate_state"`
	ReleaseDate            *string `json:"release_date"`
	LinkCount              int64   `json:"link_count"`
	MetadataKey            string  `json:"metadata_key"`
	PosterPath             *string `json:"poster_path"`
	BackdropPath           *string `json:"backdrop_path"`
	// TMDB metadata fields — only populated by handleFileDetail
	Overview    *string  `json:"overview,omitempty"`
	Tagline     *string  `json:"tagline,omitempty"`
	Genres      []string `json:"genres,omitempty"`
	VoteAverage *float64 `json:"vote_average,omitempty"`
	VoteCount   *int64   `json:"vote_count,omitempty"`
	ReleaseYear *int     `json:"release_year,omitempty"`
	RuntimeMins *int     `json:"runtime_mins,omitempty"`
}

func toMediaFileDTO(f *store.MediaFile) mediaFileDTO {
	return toMediaFileDTOWithState(f, "", 0)
}

// toMediaFileDTOWithState builds the wire DTO. oversizeThreshold is the live
// flag threshold; a file is marked oversized when its stored ratio meets or
// exceeds it. Pass 0 to leave is_oversized false (contexts where the flag is
// not surfaced).
func toMediaFileDTOWithState(f *store.MediaFile, candidateState string, oversizeThreshold float64) mediaFileDTO {
	return mediaFileDTO{
		ID:                    f.ID,
		Path:                  f.Path,
		LibraryType:           f.LibraryType,
		SizeBytes:             f.SizeBytes,
		Mtime:                 f.Mtime,
		VideoCodec:            f.VideoCodec,
		VideoCodecProfile:     f.VideoCodecProfile,
		Width:                 f.Width,
		Height:                f.Height,
		DurationSeconds:       f.DurationSeconds,
		BitrateKbps:           f.BitrateKbps,
		AudioCodec:            f.AudioCodec,
		AudioChannels:         f.AudioChannels,
		ContainerFormat:       f.ContainerFormat,
		IsEfficientCodec:      f.IsEfficientCodec,
		PredictedSavingsBytes: f.PredictedSavingsBytes,
		OversizeRatio:         f.OversizeRatio,
		IsOversized:           oversizeThreshold > 0 && f.OversizeRatio >= oversizeThreshold,
		LastProbedAt:          f.LastProbedAt,
		ProbeError:            f.ProbeError,
		Status:                f.Status,
		CandidateState:        candidateState,
		ReleaseDate:           f.ReleaseDate,
		LinkCount:             f.LinkCount,
		MetadataKey:           f.MetadataKey,
	}
}

type profileDTO struct {
	ID        int64   `json:"id"`
	Name      string  `json:"name"`
	Codec     string  `json:"codec"`
	CRF       int     `json:"crf"`
	Preset    string  `json:"preset"`
	ExtraArgs *string `json:"extra_args"`
	IsDefault bool    `json:"is_default"`
}

func toProfileDTO(p *store.TranscodeProfile) profileDTO {
	return profileDTO{
		ID:        p.ID,
		Name:      p.Name,
		Codec:     string(media.NormalizeTargetCodec(p.Codec)),
		CRF:       p.CRF,
		Preset:    p.Preset,
		ExtraArgs: p.ExtraArgs,
		IsDefault: p.IsDefault,
	}
}

type jobDTO struct {
	ID                 int64   `json:"id"`
	MediaFileID        int64   `json:"media_file_id"`
	ProfileID          int64   `json:"profile_id"`
	Status             string  `json:"status"`
	QueuedAt           int64   `json:"queued_at"`
	StartedAt          *int64  `json:"started_at"`
	CompletedAt        *int64  `json:"completed_at"`
	OriginalSizeBytes  int64   `json:"original_size_bytes"`
	OutputSizeBytes    *int64  `json:"output_size_bytes"`
	ProgressPercent    float64 `json:"progress_percent"`
	OutputPath         *string `json:"output_path"`
	ErrorMessage       *string `json:"error_message"`
	VerificationResult *string `json:"verification_result"`
	ErrorSummary       string  `json:"error_summary,omitempty"`
	// SourcePath is the original media file path, used by the UI to show the
	// file name. Nil if the media row was deleted after the job ran.
	SourcePath *string `json:"source_path"`
	// QueuePosition is 1-based for queued jobs, 0 otherwise.
	QueuePosition int  `json:"queue_position"`
	Forced        bool `json:"forced"`
	// Snapshot encode settings at queue time, restamped when the worker claims
	// the job with the settings it actually runs.
	EncodeCodec     *string `json:"encode_codec"`
	EncodePreset    *string `json:"encode_preset"`
	EncodeCRF       *int    `json:"encode_crf"`
	EncodeExtraArgs *string `json:"encode_extra_args"`
	// EstimatedDurationSeconds is a live, continuously-refreshed prediction for
	// queued/running jobs, or the frozen queue-time snapshot for completed jobs.
	EstimatedDurationSeconds *int64 `json:"estimated_duration_seconds,omitempty"`
	// EncodeDurationSeconds is actual wall-clock time for completed jobs.
	EncodeDurationSeconds *int64 `json:"encode_duration_seconds,omitempty"`
	EstimateSource        string `json:"estimate_source,omitempty"`
	EstimateSampleCount   *int   `json:"estimate_sample_count,omitempty"`
	// PredictedSavingsBytes is the queue-time prediction of bytes reclaimed,
	// snapshotted so history can compare it against the actual outcome even
	// after the source file has since been re-encoded.
	PredictedSavingsBytes *int64 `json:"predicted_savings_bytes,omitempty"`
}

// historySummaryDTO totals the finished jobs behind the history list, so the
// page header can report them without the client summing a page at a time.
type historySummaryDTO struct {
	CompletedCount    int64 `json:"completed_count"`
	FailedCount       int64 `json:"failed_count"`
	CancelledCount    int64 `json:"cancelled_count"`
	SkippedCount      int64 `json:"skipped_count"`
	OriginalSizeBytes int64 `json:"original_size_bytes"`
	OutputSizeBytes   int64 `json:"output_size_bytes"`
	BytesSaved        int64 `json:"bytes_saved"`
	EncodeSeconds     int64 `json:"encode_seconds"`
}

func toJobDTO(j *store.TranscodeJob, position int, lookup *media.EncodeRateLookup) jobDTO {
	dto := jobDTO{
		ID:                    j.ID,
		MediaFileID:           j.MediaFileID,
		ProfileID:             j.ProfileID,
		Status:                j.Status,
		QueuedAt:              j.QueuedAt,
		StartedAt:             j.StartedAt,
		CompletedAt:           j.CompletedAt,
		OriginalSizeBytes:     j.OriginalSizeBytes,
		OutputSizeBytes:       j.OutputSizeBytes,
		ProgressPercent:       j.ProgressPercent,
		OutputPath:            j.OutputPath,
		ErrorMessage:          j.ErrorMessage,
		VerificationResult:    j.VerificationResult,
		SourcePath:            j.SourcePath,
		QueuePosition:         position,
		Forced:                j.Forced,
		EncodeCodec:           j.EncodeCodec,
		EncodePreset:          j.EncodePreset,
		EncodeCRF:             j.EncodeCRF,
		EncodeExtraArgs:       j.EncodeExtraArgs,
		PredictedSavingsBytes: j.PredictedSavingsBytes,
	}

	preset := ""
	if j.EncodePreset != nil {
		preset = *j.EncodePreset
	}
	crf := 0
	if j.EncodeCRF != nil {
		crf = *j.EncodeCRF
	}
	codec := media.DefaultTargetCodec
	if j.EncodeCodec != nil {
		codec = media.NormalizeTargetCodec(*j.EncodeCodec)
	}

	switch j.Status {
	case "queued", "running":
		rate, source, samples := media.ResolveEncodeRate(j.ProfileID, codec, preset, crf, lookup)
		if est := media.PredictedEncodeSeconds(rate, j.DurationSeconds, j.Width, j.Height); est > 0 {
			dto.EstimatedDurationSeconds = &est
			dto.EstimateSource = string(source)
			if samples > 0 {
				dto.EstimateSampleCount = &samples
			}
		}
	case "failed":
		dto.ErrorSummary = jobs.ExplainFailure(derefStr(j.ErrorMessage), derefStr(j.VerificationResult))
	case "completed", "skipped":
		if j.StartedAt != nil && j.CompletedAt != nil && *j.CompletedAt > *j.StartedAt {
			elapsed := *j.CompletedAt - *j.StartedAt
			dto.EncodeDurationSeconds = &elapsed
		}
		dto.EstimatedDurationSeconds = j.InitialEstimatedDurationSeconds
	}

	return dto
}
