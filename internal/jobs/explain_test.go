package jobs

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestExplainFailure(t *testing.T) {
	ok := Verification{Playable: true, DurationMatch: true, StreamCountMatch: true,
		ResolutionMatch: true, CodecMatch: true, SourceStreams: "1v 2a 3s", OutputStreams: "1v 2a 3s"}
	streams := ok
	streams.StreamCountMatch, streams.OutputStreams = false, "1v 2a 1s"
	unplayable := Verification{}

	cases := []struct {
		name, msg string
		v         *Verification
		want      string
	}{
		{"disk full", "encode failed: av_interleaved_write_frame(): No space left on device", nil, "disk is full"},
		{"permissions", "encode failed: Permission denied", nil, "PUID"},
		{"lost subtitles", "verification failed", &streams, "1 subtitle track, expected 3"},
		{"unplayable", "verification failed", &unplayable, "couldn't be read"},
		{"unknown", "something odd", nil, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			blob := ""
			if c.v != nil {
				b, _ := json.Marshal(c.v)
				blob = string(b)
			}
			got := ExplainFailure(c.msg, blob)
			if (c.want == "") != (got == "") || !strings.Contains(got, c.want) {
				t.Errorf("got %q, want it to contain %q", got, c.want)
			}
		})
	}
}
