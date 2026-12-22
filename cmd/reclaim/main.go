package main

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"
	_ "time/tzdata"

	"reclaim/internal/api"
	"reclaim/internal/config"
	"reclaim/internal/metadata"
	"reclaim/internal/notify"
	"reclaim/internal/scanner"
	"reclaim/internal/startup"
	"reclaim/internal/store"
	"reclaim/internal/version"
	"reclaim/internal/worker"
	"reclaim/web"
)

type scanBroadcaster struct {
	*api.Hub
	trigger func()
}

func (sb *scanBroadcaster) ScanCompleted(data map[string]any) {
	sb.Hub.ScanCompleted(data)
	sb.trigger()
}

func main() {
	// Everything the process does with a bare time.Now() — log stamps above all
	// — is UTC, regardless of the container's TZ. Wall-clock decisions (encode
	// window, scan anchor) are made against cfg.Location instead, so a missing
	// or malformed TZ can no longer move them by a whole UTC offset.
	time.Local = time.UTC

	cfg, err := config.Load()
	if err != nil {
		slog.Error("config invalid", "err", err)
		os.Exit(1)
	}

	if err := startup.CheckBinaries(); err != nil {
		slog.Error("dependency check failed", "err", err)
		os.Exit(1)
	}

	encoders, err := startup.DetectEncoders(context.Background())
	if err != nil {
		slog.Error("encoder check failed", "err", err)
		os.Exit(1)
	}

	if err := startup.CheckMounts(cfg.MoviesPath, cfg.TVPath); err != nil {
		slog.Error("mount check failed", "err", err)
		os.Exit(1)
	}

	db, err := store.Open(cfg.DBPath)
	if err != nil {
		slog.Error("database init failed", "err", err)
		os.Exit(1)
	}
	defer db.Close()

	if cfg.ResetAuth {
		if err := db.Settings.ResetAuth(context.Background()); err != nil {
			slog.Error("auth reset failed", "err", err)
			os.Exit(1)
		}
		slog.Warn("RESET_AUTH: credentials cleared — first-run setup required")
	}

	// Must run before setup completes: it is the unfinished setup that marks
	// this install as new, and a new install should not be shown release notes
	// for a version it never upgraded from.
	if err := db.Settings.SeedLastSeenVersion(context.Background(), version.Version); err != nil {
		slog.Warn("could not stamp initial version", "err", err)
	}

	if !db.Settings.IsSetupComplete() {
		slog.Info("first-run setup mode", "hint", "open the app and complete /setup")
	}

	slog.Info("startup checks passed")

	live := config.NewLive(cfg)
	restoreLiveOverrides(context.Background(), db, live)

	now := time.Now().In(live.Location())
	open, until := config.WindowState(now, live.EncodeWindowStart(), live.EncodeWindowEnd())
	slog.Info("encode window",
		"timezone", live.Timezone(),
		"local_time", now.Format("15:04"),
		"window", config.FormatHHMM(live.EncodeWindowStart())+"–"+config.FormatHHMM(live.EncodeWindowEnd()),
		"open", open,
		"changes_in", until.Round(time.Minute).String(),
	)

	metaFetcher := metadata.New(db, cfg.MoviesPath, cfg.TVPath, cfg.TMDBKey)

	sc, err := scanner.New(db, cfg, scanner.WithLiveConfig(live))
	if err != nil {
		slog.Error("scanner init failed", "err", err)
		os.Exit(1)
	}

	notifier := notify.New(db)
	sc.SetNotifier(notifier)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	apiSrv := api.New(api.Deps{
		Store:           db,
		Scanner:         sc,
		Live:            live,
		MoviesPath:      cfg.MoviesPath,
		TVPath:          cfg.TVPath,
		TMDBKey:         cfg.TMDBKey,
		DisableAuth:     cfg.DisableAuth,
		StaticFS:        web.FS(),
		MetadataFetcher: metaFetcher,
		Notifier:        notifier,
		Encoders:        encoders,
	})

	sc.SetBroadcaster(&scanBroadcaster{
		Hub:     apiSrv.Hub(),
		trigger: metaFetcher.Trigger,
	})
	notifier.SetBroadcaster(apiSrv.Hub())

	wk := worker.New(db, live, apiSrv.Hub(), []string{cfg.MoviesPath, cfg.TVPath},
		worker.WithFailureNotifier(notifier))
	apiSrv.SetCanceller(wk)

	var bg sync.WaitGroup
	bg.Add(4)
	go func() {
		defer bg.Done()
		sc.Start(ctx)
	}()
	go func() {
		defer bg.Done()
		wk.Run(ctx)
	}()
	go func() {
		defer bg.Done()
		metaFetcher.Start(ctx)
	}()
	go func() {
		defer bg.Done()
		notifier.Run(ctx)
	}()

	handler := apiSrv.Handler()

	srv := &http.Server{
		Addr:    ":8080",
		Handler: handler,
	}

	go func() {
		slog.Info("listening", "addr", srv.Addr)
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server error", "err", err)
			os.Exit(1)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	cancel()

	shutdownTimeout := 10 * time.Second
	if v := os.Getenv("SHUTDOWN_TIMEOUT"); v != "" {
		if d, err := time.ParseDuration(v); err == nil && d > 0 {
			shutdownTimeout = d
		}
	}

	shutCtx, shutCancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer shutCancel()
	if err := srv.Shutdown(shutCtx); err != nil {
		slog.Error("http shutdown error", "err", err)
	}

	bgDone := make(chan struct{})
	go func() {
		bg.Wait()
		close(bgDone)
	}()
	select {
	case <-bgDone:
		slog.Info("background workers stopped")
	case <-time.After(shutdownTimeout):
		slog.Warn("shutdown timeout waiting for background workers", "timeout", shutdownTimeout)
	}
}

// restoreLiveOverrides applies the settings saved from the UI over the env
// seed. A value that no longer validates keeps its env default and is logged,
// rather than failing boot over a preference.
func restoreLiveOverrides(ctx context.Context, db *store.Store, live *config.Live) {
	raw, err := db.Settings.LiveOverrides(ctx)
	if err != nil {
		slog.Warn("could not load saved settings; using env values", "err", err)
		return
	}
	var o config.LiveOverrides
	if err := json.Unmarshal([]byte(raw), &o); err != nil {
		slog.Warn("saved settings are unreadable; using env values", "err", err)
		return
	}
	if o.Empty() {
		return
	}
	if err := live.Restore(o); err != nil {
		slog.Warn("some saved settings were invalid and fell back to env", "err", err)
	}
	slog.Info("restored saved settings", "overrides", raw)
}
