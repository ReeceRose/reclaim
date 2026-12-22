package ffmpeg

import (
	"context"
	"math"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"reclaim/internal/ffprobe"
)

func TestEncodeArgsMapsAllInputStreams(t *testing.T) {
	args := encodeArgs(Options{
		InputPath:  "in.mkv",
		OutputPath: "out.mkv",
		CRF:        22,
		Preset:     "medium",
	})

	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "-map 0") {
		t.Fatalf("encode args missing -map 0: %q", joined)
	}
	// -map must come immediately after the input so every stream is selected.
	if i := indexOf(args, "-i"); i < 0 {
		t.Fatal("missing -i")
	} else if args[i+2] != "-map" || args[i+3] != "0" {
		t.Fatalf("-map 0 not placed after input: %v", args)
	}
}

func TestEncodeArgsCopiesAllButPrimaryVideo(t *testing.T) {
	args := encodeArgs(Options{
		InputPath:   "in.mp4",
		OutputPath:  "out.mp4",
		CRF:         22,
		Preset:      "medium",
		VideoStream: 1,
		DropStreams: []int{2, 4},
	})
	joined := strings.Join(args, " ")
	for _, want := range []string{"-map 0 -map -0:2 -map -0:4", "-c copy -c:v:1 libx265"} {
		if !strings.Contains(joined, want) {
			t.Errorf("encode args missing %q: %q", want, joined)
		}
	}
}

func TestEncodeKeepsCoverArtAndDropsUnknownStreams(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not on PATH")
	}
	dir := t.TempDir()
	cover := filepath.Join(dir, "cover.jpg")
	base := filepath.Join(dir, "base.mp4")
	src := filepath.Join(dir, "src.mp4")
	gens := [][]string{
		{"-f", "lavfi", "-i", "testsrc=size=64x64", "-frames:v", "1", cover},
		{"-f", "lavfi", "-i", "testsrc=duration=1:size=128x96:rate=10",
			"-f", "lavfi", "-i", "sine=duration=1", "-c:v", "libx264", "-c:a", "aac", "-shortest", base},
		{"-i", base, "-i", cover, "-map", "0", "-map", "1", "-c", "copy", "-disposition:v:1", "attached_pic", src},
	}
	for _, g := range gens {
		if out, err := exec.Command("ffmpeg", append([]string{"-y", "-v", "error"}, g...)...).CombinedOutput(); err != nil {
			t.Skipf("could not generate fixture (%v): %s", err, out)
		}
	}

	ctx := context.Background()
	insp, err := ffprobe.Inspect(ctx, src)
	if err != nil {
		t.Fatalf("inspect source: %v", err)
	}
	out := filepath.Join(dir, "out.mp4")
	err = Encode(ctx, Options{
		InputPath: src, OutputPath: out, Encoder: "libx265", CRF: 30, Preset: "ultrafast",
		VideoStream: insp.PrimaryVideo, DropStreams: insp.Uncopyable,
	}, nil)
	if err != nil {
		t.Fatalf("encode: %v", err)
	}
	got, err := ffprobe.Inspect(ctx, out)
	if err != nil {
		t.Fatalf("inspect output: %v", err)
	}
	if insp.VideoStreams != 2 {
		t.Fatalf("fixture has %d video streams, want primary + cover art", insp.VideoStreams)
	}
	if got.VideoCodec != "hevc" || got.VideoStreams != insp.VideoStreams || got.AudioStreams != insp.AudioStreams {
		t.Errorf("output = %+v, source = %+v", got, insp)
	}
}

func TestEncodeArgsUsesProfileEncoder(t *testing.T) {
	tests := map[string]string{
		"":          "libx265",
		"libx265":   "libx265",
		"libsvtav1": "libsvtav1",
	}
	for encoder, want := range tests {
		args := encodeArgs(Options{
			InputPath:  "in.mkv",
			OutputPath: "out.mkv",
			Encoder:    encoder,
			CRF:        30,
			Preset:     "6",
		})
		i := indexOf(args, "-c:v:0")
		if i < 0 || args[i+1] != want {
			t.Errorf("encoder %q: -c:v = %v, want %q", encoder, args, want)
		}
		if j := indexOf(args, "-preset"); j < 0 || args[j+1] != "6" {
			t.Errorf("encoder %q: preset not passed through: %v", encoder, args)
		}
	}
}

func TestEncodeArgsTagsHEVCForApplePlayers(t *testing.T) {
	tests := []struct {
		output, encoder string
		want            bool
	}{
		{"out.mp4", "libx265", true},
		{"out.M4V", "libx265", true},
		{"out.mov", "", true},
		{"out.mkv", "libx265", false},
		{"out.mp4", "libsvtav1", false},
	}
	for _, tt := range tests {
		args := encodeArgs(Options{InputPath: "in", OutputPath: tt.output, Encoder: tt.encoder, VideoStream: 1})
		i := indexOf(args, "-tag:v:1")
		if got := i >= 0 && args[i+1] == "hvc1"; got != tt.want {
			t.Errorf("%s with %q: tagged = %v, want %v (%v)", tt.output, tt.encoder, got, tt.want, args)
		}
	}
}

func indexOf(ss []string, s string) int {
	for i, v := range ss {
		if v == s {
			return i
		}
	}
	return -1
}

func TestParseFFTime(t *testing.T) {
	cases := map[string]float64{
		"00:00:00.000000": 0,
		"00:00:05.500000": 5.5,
		"00:01:30.000000": 90,
		"01:00:00.000000": 3600,
	}
	for in, want := range cases {
		got, err := parseFFTime(in)
		if err != nil {
			t.Fatalf("parseFFTime(%q): %v", in, err)
		}
		if math.Abs(got-want) > 1e-6 {
			t.Errorf("parseFFTime(%q) = %v, want %v", in, got, want)
		}
	}

	if _, err := parseFFTime("bogus"); err == nil {
		t.Error("expected error for malformed time")
	}
}

func TestParseProgress(t *testing.T) {
	// duration = 10s. out_time at 5s → 50%, then end at 10s → 100%.
	stream := strings.Join([]string{
		"frame=10",
		"out_time=00:00:05.000000",
		"progress=continue",
		"out_time=00:00:10.000000",
		"progress=end",
		"",
	}, "\n")

	var pcts []float64
	parseProgress(strings.NewReader(stream), 10, func(p float64) {
		pcts = append(pcts, p)
	})

	if len(pcts) != 2 {
		t.Fatalf("got %d progress ticks, want 2 (%v)", len(pcts), pcts)
	}
	if math.Abs(pcts[0]-50) > 0.01 {
		t.Errorf("first tick = %v, want 50", pcts[0])
	}
	if math.Abs(pcts[1]-100) > 0.01 {
		t.Errorf("second tick = %v, want 100", pcts[1])
	}
}

func TestParseProgressClampsAndIgnoresUnknownDuration(t *testing.T) {
	// out_time beyond duration clamps to 100.
	var pcts []float64
	parseProgress(strings.NewReader("out_time=00:00:99.000000\n"), 10, func(p float64) {
		pcts = append(pcts, p)
	})
	if len(pcts) != 1 || pcts[0] != 100 {
		t.Fatalf("clamp: got %v, want [100]", pcts)
	}

	// Unknown duration → no ticks emitted.
	called := false
	parseProgress(strings.NewReader("out_time=00:00:05.000000\n"), 0, func(float64) { called = true })
	if called {
		t.Error("expected no progress ticks when duration is unknown")
	}
}

func TestParseProgressMicroseconds(t *testing.T) {
	var got float64
	parseProgress(strings.NewReader("out_time_us=2500000\n"), 5, func(p float64) { got = p })
	if math.Abs(got-50) > 0.01 {
		t.Errorf("out_time_us tick = %v, want 50", got)
	}
}

func TestFailureMessage(t *testing.T) {
	exit := exec.Command("sh", "-c", "exit 234").Run()
	cases := []struct {
		name, stderr, want string
	}{
		{"no output", "", "exit status 234"},
		{"drops generic trailer", "[matroska @ 0x1] Invalid data\nConversion failed!\n", "[matroska @ 0x1] Invalid data (exit status 234)"},
		{"keeps only trailer", "Conversion failed!\n", "exit status 234"},
		{"collapses repeats", "a\na\nb\n", "a; b (exit status 234)"},
		{"keeps first and last lines", "1\n2\n3\n4\n5\n6\n", "1; 4; 5; 6 (exit status 234)"},
		{"drops noise", "x265 [warning]: Source height < 720p\n[mp4 @ 0x1] Could not find tag for codec hevc in stream #2\n[vf#0:0 @ 0x2] Task finished with error code: -22 (Invalid argument)\n", "[mp4 @ 0x1] Could not find tag for codec hevc in stream #2 (exit status 234)"},
		{"drops x265 and numa chatter", "set_mempolicy: Operation not permitted\n[mp4 @ 0x1] Could not find tag for codec timed_id3 in stream #2\nError while filtering: Invalid argument\n[out#0/mp4 @ 0x2] Nothing was written into output file\nencoded 0 frames\nencoded 1 frames in 0.14s (7.19 fps)\n", "[mp4 @ 0x1] Could not find tag for codec timed_id3 in stream #2; Error while filtering: Invalid argument; [out#0/mp4 @ 0x2] Nothing was written into output file (exit status 234)"},
	}
	for _, c := range cases {
		if got := failureMessage(c.stderr, exit); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

func TestFailureMessageNamesKill(t *testing.T) {
	cmd := exec.Command("sh", "-c", "kill -9 $$")
	err := cmd.Run()
	if got := failureMessage("", err); got != "killed by SIGKILL, likely out of memory" {
		t.Errorf("got %q", got)
	}
}
