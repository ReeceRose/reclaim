// Package ffmpeg is the typed encode wrapper: it builds the encoder command from
// a transcode profile, runs it to a temp file, parses live progress, and cancels
// cleanly by killing the whole process group.
package ffmpeg

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// DefaultEncoder is the video encoder used when Options.Encoder is empty.
const DefaultEncoder = "libx265"

// Options describes one encode. Encoder/CRF/preset come from the chosen
// profile, never hardcoded. ExtraArgs is the profile's advanced-flag escape
// hatch and is inserted verbatim after the stream-handling flags.
type Options struct {
	InputPath  string
	OutputPath string
	// Encoder is the ffmpeg video encoder name, e.g. "libx265" or "libsvtav1".
	// Both accept -crf and -preset, so only the encoder name varies.
	Encoder   string
	CRF       int
	Preset    string
	ExtraArgs []string
	// Format forces the output muxer (-f) where the output's extension would
	// otherwise pick the wrong one. Empty lets ffmpeg infer it.
	Format      string
	VideoStream int
	DropStreams []int
	// DurationSeconds is the known source duration from the probe, used to turn
	// ffmpeg's out_time into a percent. Zero means "unknown" → no percent emitted.
	DurationSeconds float64
}

// ProgressFunc receives a clamped 0–100 percent on each ffmpeg progress tick.
type ProgressFunc func(percent float64)

// EncodeError wraps a non-zero ffmpeg exit with captured stderr context.
type EncodeError struct {
	Path string
	Msg  string
}

func (e *EncodeError) Error() string {
	return fmt.Sprintf("ffmpeg %q: %s", e.Path, e.Msg)
}

// encodeArgs builds the ffmpeg argv for one encode.
func encodeArgs(opts Options) []string {
	encoder := opts.Encoder
	if encoder == "" {
		encoder = DefaultEncoder
	}
	args := []string{
		"-hide_banner",
		"-nostdin",
		"-y",
		"-v", "error",
		"-i", opts.InputPath,
		"-map", "0",
	}
	for _, idx := range opts.DropStreams {
		args = append(args, "-map", "-0:"+strconv.Itoa(idx))
	}
	args = append(args,
		"-c", "copy",
		"-c:v:"+strconv.Itoa(opts.VideoStream), encoder,
		"-crf", strconv.Itoa(opts.CRF),
		"-preset", opts.Preset,
	)
	if encoder == DefaultEncoder && isMP4Family(opts.OutputPath) {
		args = append(args, "-tag:v:"+strconv.Itoa(opts.VideoStream), "hvc1")
	}
	args = append(args, opts.ExtraArgs...)
	if opts.Format != "" {
		args = append(args, "-f", opts.Format)
	}
	args = append(args, "-progress", "pipe:1", "-nostats", opts.OutputPath)
	return args
}

// isMP4Family reports whether path is a container where ffmpeg would tag HEVC
// "hev1", which Apple players refuse to decode.
func isMP4Family(path string) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".mp4", ".m4v", ".mov":
		return true
	}
	return false
}

// Encode runs opts.Encoder against opts.InputPath, writing to opts.OutputPath. The
// primary video stream is re-encoded; every other stream is copied untouched so
// nothing is silently dropped on remux. Progress is parsed from `-progress pipe:1` and
// reported via onProgress (may be nil). Cancelling ctx kills the whole ffmpeg
// process group, not just the parent — ffmpeg can spawn children.
func Encode(ctx context.Context, opts Options, onProgress ProgressFunc) error {
	args := encodeArgs(opts)

	if ctx == nil {
		ctx = context.Background()
	}
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	setProcessGroup(cmd)

	// Override the default ctx-cancel (which signals only the parent pid) to kill
	// the whole process group — ffmpeg can spawn children. WaitDelay gives it a
	// moment to die before the I/O pipes are force-closed.
	cmd.Cancel = func() error { return killProcessGroup(cmd) }
	cmd.WaitDelay = 5 * time.Second

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var stderr strings.Builder
	cmd.Stderr = &stderr

	if err := cmd.Start(); err != nil {
		return err
	}

	parseProgress(stdout, opts.DurationSeconds, onProgress)

	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return &EncodeError{Path: opts.InputPath, Msg: failureMessage(stderr.String(), err)}
	}
	return nil
}

// parseProgress reads ffmpeg's key=value progress stream and reports a clamped
// percent on each block. Percent is derived from the known source duration
// rather than trusting ffmpeg's own ETA.
func parseProgress(r interface{ Read([]byte) (int, error) }, duration float64, onProgress ProgressFunc) {
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		line := sc.Text()
		key, val, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		val = strings.TrimSpace(val)

		if onProgress == nil || duration <= 0 {
			continue
		}

		var outSeconds float64
		switch key {
		case "out_time_us", "out_time_ms":
			// out_time_us is microseconds; out_time_ms is, despite the name,
			// also microseconds in practice — both are scaled the same way.
			if us, err := strconv.ParseInt(val, 10, 64); err == nil && us >= 0 {
				outSeconds = float64(us) / 1_000_000
			} else {
				continue
			}
		case "out_time":
			s, err := parseFFTime(val)
			if err != nil {
				continue
			}
			outSeconds = s
		default:
			continue
		}

		pct := outSeconds / duration * 100
		if pct < 0 {
			pct = 0
		}
		if pct > 100 {
			pct = 100
		}
		onProgress(pct)
	}
}

// parseFFTime parses ffmpeg's HH:MM:SS.micro out_time format into seconds.
func parseFFTime(v string) (float64, error) {
	parts := strings.Split(v, ":")
	if len(parts) != 3 {
		return 0, fmt.Errorf("bad time %q", v)
	}
	h, err := strconv.ParseFloat(parts[0], 64)
	if err != nil {
		return 0, err
	}
	m, err := strconv.ParseFloat(parts[1], 64)
	if err != nil {
		return 0, err
	}
	s, err := strconv.ParseFloat(parts[2], 64)
	if err != nil {
		return 0, err
	}
	return h*3600 + m*60 + s, nil
}

const maxErrorLines = 4

var noiseMarkers = []string{
	"x265 [info]",
	"x265 [warning]",
	"Error sending frames to consumers",
	"Task finished with error code",
	"Terminating thread with return code",
	"set_mempolicy",
}

func failureMessage(stderr string, waitErr error) string {
	var lines []string
	for line := range strings.SplitSeq(stderr, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || line == "Conversion failed!" || isNoise(line) {
			continue
		}
		if len(lines) > 0 && lines[len(lines)-1] == line {
			continue
		}
		lines = append(lines, line)
	}
	if len(lines) > maxErrorLines {
		lines = append(lines[:1], lines[len(lines)-maxErrorLines+1:]...)
	}
	exit := describeExit(waitErr)
	if len(lines) == 0 {
		return exit
	}
	return strings.Join(lines, "; ") + " (" + exit + ")"
}

func isNoise(line string) bool {
	if strings.HasPrefix(line, "encoded ") && strings.Contains(line, " frames") {
		return true
	}
	for _, m := range noiseMarkers {
		if strings.Contains(line, m) {
			return true
		}
	}
	return false
}

func describeExit(err error) string {
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		if ws, ok := exitErr.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
			if ws.Signal() == syscall.SIGKILL {
				return "killed by SIGKILL, likely out of memory"
			}
			return "killed by " + ws.Signal().String()
		}
	}
	return err.Error()
}
