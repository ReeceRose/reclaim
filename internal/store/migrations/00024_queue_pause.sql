-- +goose Up
-- +goose StatementBegin
-- An operator pause of the encode queue. queue_paused gates the worker's
-- window-bound pulls; queue_resume_at, when set, is the unix time the pause
-- lapses on its own ("skip the next window"). NULL with queue_paused = 1 holds
-- the queue until it is resumed by hand.
ALTER TABLE settings ADD COLUMN queue_paused INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settings ADD COLUMN queue_resume_at INTEGER;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE settings DROP COLUMN queue_resume_at;
ALTER TABLE settings DROP COLUMN queue_paused;
-- +goose StatementEnd
