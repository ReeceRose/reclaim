// Package jobs holds the transcode-job state machine. It is deliberately pure
// (no DB, no I/O) so the legal-transition rules can be unit-tested in isolation
// and shared by the worker and the store's guarded UPDATEs.
package jobs

// Status is a transcode job's lifecycle state.
type Status string

const (
	StatusQueued    Status = "queued"
	StatusRunning   Status = "running"
	StatusVerifying Status = "verifying"
	StatusCompleted Status = "completed"
	StatusFailed    Status = "failed"
	StatusCancelled Status = "cancelled"
	StatusSkipped   Status = "skipped"
)

// transitions is the full legal state graph:
//
//	queued    → running, cancelled
//	running   → verifying, failed, cancelled, queued
//	verifying → completed, failed, cancelled, skipped, queued
//
// A job returns to queued when a clean shutdown interrupts it. skipped is a
// verified encode that was no smaller than its source, so the original stayed.
// completed / failed / cancelled / skipped are terminal.
var transitions = map[Status]map[Status]bool{
	StatusQueued: {
		StatusRunning:   true,
		StatusCancelled: true,
	},
	StatusRunning: {
		StatusVerifying: true,
		StatusFailed:    true,
		StatusCancelled: true,
		StatusQueued:    true,
	},
	StatusVerifying: {
		StatusCompleted: true,
		StatusFailed:    true,
		StatusCancelled: true,
		StatusSkipped:   true,
		StatusQueued:    true,
	},
	StatusCompleted: {},
	StatusFailed:    {},
	StatusCancelled: {},
	StatusSkipped:   {},
}

// CanTransition reports whether moving from → to is legal. It is the single
// source of truth for the lifecycle, enforced by the store's guarded UPDATEs.
func CanTransition(from, to Status) bool {
	return transitions[from][to]
}
