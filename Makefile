-include .env
export

.PHONY: dev build test test-web test-race lint lint-go lint-web lint-landing clean help migrate-new migrate-up migrate-status

GOOSE := go run github.com/pressly/goose/v3/cmd/goose@v3.26.0
MIGRATIONS_DIR := internal/store/migrations

# Local dev directories — created on first run, gitignored
DEV_DIR     := .dev
DEV_MOVIES  := $(DEV_DIR)/movies
DEV_TV      := $(DEV_DIR)/tv
DEV_DATA    := $(DEV_DIR)/data

$(DEV_DIR):
	mkdir -p $(DEV_MOVIES) $(DEV_TV) $(DEV_DATA)

# Host timezone for dev. The app's clock is UTC and TIMEZONE is what maps it to
# wall time, so without this the encode window in dev runs on UTC and disagrees
# with your own clock. macOS and Linux both symlink /etc/localtime into the
# zoneinfo tree; anything unreadable falls back to UTC.
DEV_TZ := $(shell readlink /etc/localtime 2>/dev/null | sed 's|.*zoneinfo/||' | grep . || echo UTC)

## dev: run Go backend + Next.js dev server concurrently
dev: $(DEV_DIR)
	MOVIES_PATH=$(abspath $(DEV_MOVIES)) \
	TV_PATH=$(abspath $(DEV_TV)) \
	DB_PATH=$(abspath $(DEV_DATA))/reclaim.db \
	TIMEZONE=$${TIMEZONE:-$(DEV_TZ)} \
	ENCODE_WINDOW_START=00:00 \
	ENCODE_WINDOW_END=06:00 \
	SCAN_INTERVAL=24h \
	PROBE_CONCURRENCY=4 \
	go run ./cmd/reclaim & \
	cd web && NEXT_PUBLIC_WS_BASE=ws://localhost:8080 pnpm run dev & \
	wait

# Tags carry a leading "v"; the version string does not (CI's docker metadata
# action strips it too, and the UI adds it back for display).
VERSION := $(patsubst v%,%,$(shell git describe --tags --exact-match 2>/dev/null || echo dev))
COMMIT  := $(shell git rev-parse --short HEAD 2>/dev/null || echo unknown)
LDFLAGS := -X reclaim/internal/version.Version=$(VERSION) -X reclaim/internal/version.Commit=$(COMMIT)

## build: compile binary to bin/reclaim (builds embedded frontend first)
build:
	mkdir -p bin
	cd web && pnpm run build
	go build -ldflags="$(LDFLAGS)" -o bin/reclaim ./cmd/reclaim

## test: run all tests
test:
	go test ./...

## test-web: unit tests for web/lib
test-web:
	cd web && pnpm run test

## test-race: race detector on concurrency-sensitive packages (P9 CI gate)
test-race:
	go test -race ./internal/scanner/... ./internal/worker/... ./internal/jobs/... ./internal/api/... ./internal/store/... ./internal/notify/...

## lint: lint + type-check web/, landing/, and go vet the backend (parallel)
lint:
	$(MAKE) -j3 lint-go lint-web lint-landing

lint-go:
	go vet ./...

lint-web:
	cd web && pnpm run lint && pnpm run type-check

lint-landing:
	cd landing && pnpm run lint && pnpm run type-check

## clean: remove build output and dev dirs
clean:
	rm -rf bin/ $(DEV_DIR)

## migrate-new NAME=foo: scaffold a new goose SQL migration
migrate-new:
	@test -n "$(NAME)" || (echo "usage: make migrate-new NAME=description" && exit 1)
	$(GOOSE) -dir $(MIGRATIONS_DIR) create $(NAME) sql

## migrate-up: apply pending migrations to .dev DB (also runs automatically on app boot)
migrate-up: $(DEV_DIR)
	$(GOOSE) -dir $(MIGRATIONS_DIR) sqlite3 $(abspath $(DEV_DATA))/reclaim.db up

## migrate-status: show migration status for .dev DB
migrate-status: $(DEV_DIR)
	$(GOOSE) -dir $(MIGRATIONS_DIR) sqlite3 $(abspath $(DEV_DATA))/reclaim.db status

## help: list targets
help:
	@grep -E '^## ' Makefile | sed 's/## /  /'
