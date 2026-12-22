-- +goose Up
-- +goose StatementBegin
ALTER TABLE media_files ADD COLUMN link_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE transcode_profiles ADD COLUMN deleted_at INTEGER;
ALTER TABLE settings ADD COLUMN notify_job_failed INTEGER NOT NULL DEFAULT 0;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE settings DROP COLUMN notify_job_failed;
ALTER TABLE transcode_profiles DROP COLUMN deleted_at;
ALTER TABLE media_files DROP COLUMN link_count;
-- +goose StatementEnd
