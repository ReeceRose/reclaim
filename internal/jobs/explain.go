package jobs

import (
	"encoding/json"
	"fmt"
	"strings"
)

// Verification is the outcome of checking an encode against its source, stored
// as JSON on the job.
type Verification struct {
	DurationMatch        bool    `json:"duration_match"`
	DurationDeltaSeconds float64 `json:"duration_delta_seconds"`
	Playable             bool    `json:"playable"`
	StreamCountMatch     bool    `json:"stream_count_match"`
	ResolutionMatch      bool    `json:"resolution_match"`
	CodecMatch           bool    `json:"codec_match"`
	Passed               bool    `json:"passed"`
	ExpectedCodec        string  `json:"expected_codec,omitempty"`
	OutputCodec          string  `json:"output_codec,omitempty"`
	SourceStreams        string  `json:"source_streams,omitempty"`
	OutputStreams        string  `json:"output_streams,omitempty"`
	SourceResolution     string  `json:"source_resolution,omitempty"`
	OutputResolution     string  `json:"output_resolution,omitempty"`
}

var failureHints = []struct{ match, hint string }{
	{"no space left", "the disk is full. Free some space, then retry"},
	{"permission denied", "Reclaim can't write to this folder. Check PUID and PGID match the library's owner"},
	{"read-only file system", "the library is mounted read-only. Mount it read-write, then retry"},
	{"likely out of memory", "ffmpeg was killed, most likely because it ran out of memory. Try a faster preset"},
	{"unknown encoder", "this ffmpeg build doesn't include the profile's encoder"},
	{"unrecognized option", "the profile's extra arguments include an option ffmpeg doesn't recognise"},
	{"codec not currently supported in container", "the file's container can't hold one of its audio or subtitle tracks"},
	{"invalid data found", "the source file looks damaged or incomplete"},
	{"no such file", "the source file is no longer there"},
}

// ExplainFailure turns a failed job's stored error and verification JSON into
// one plain clause. It returns "" when nothing better than the raw error is known.
func ExplainFailure(errMsg, verification string) string {
	lower := strings.ToLower(errMsg)
	if strings.HasPrefix(lower, "verification failed") {
		var v Verification
		if json.Unmarshal([]byte(verification), &v) != nil {
			return ""
		}
		return explainVerification(v)
	}
	for _, h := range failureHints {
		if strings.Contains(lower, h.match) {
			return h.hint
		}
	}
	return ""
}

func explainVerification(v Verification) string {
	switch {
	case v.Passed:
		return ""
	case !v.Playable:
		return "the new file couldn't be read"
	case v.SourceStreams == "":
		return "the original couldn't be read to compare against"
	case !v.CodecMatch:
		return fmt.Sprintf("the new file came out as %s instead of %s", v.OutputCodec, v.ExpectedCodec)
	case !v.DurationMatch:
		return fmt.Sprintf("the new file's length is off by %.1f seconds", v.DurationDeltaSeconds)
	case !v.StreamCountMatch:
		return "the new file has different tracks than the original. " + trackDifference(v)
	case !v.ResolutionMatch:
		return fmt.Sprintf("the new file is %s instead of %s", v.OutputResolution, v.SourceResolution)
	}
	return ""
}

func trackDifference(v Verification) string {
	var sv, sa, ss, ov, oa, os int
	if n, _ := fmt.Sscanf(v.SourceStreams, "%dv %da %ds", &sv, &sa, &ss); n != 3 {
		return ""
	}
	if n, _ := fmt.Sscanf(v.OutputStreams, "%dv %da %ds", &ov, &oa, &os); n != 3 {
		return ""
	}
	var parts []string
	for _, d := range []struct {
		name     string
		src, out int
	}{{"video", sv, ov}, {"audio", sa, oa}, {"subtitle", ss, os}} {
		if d.src != d.out {
			parts = append(parts, fmt.Sprintf("%d %s track%s, expected %d", d.out, d.name, plural(d.out), d.src))
		}
	}
	return "It has " + strings.Join(parts, " and ")
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}
