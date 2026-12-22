package metadata

import (
	"context"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"reclaim/internal/store"
	"reclaim/internal/tmdb"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func stubTMDB(t *testing.T, body func(path string) string) *int {
	t.Helper()
	calls := 0
	prev := http.DefaultTransport
	http.DefaultTransport = roundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		return &http.Response{
			StatusCode: http.StatusOK, Header: http.Header{}, Request: r,
			Body: io.NopCloser(strings.NewReader(body(r.URL.Path))),
		}, nil
	})
	t.Cleanup(func() { http.DefaultTransport = prev })
	return &calls
}

func newFetcher(t *testing.T) (*Fetcher, *store.Store) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if _, err := st.Media.Insert(context.Background(), &store.MediaFile{
		Path: "/movies/Dune (2021)/dune.2160p.mkv", LibraryType: store.LibraryTypeMovies,
		SizeBytes: 1, Fingerprint: "f", Status: store.MediaStatusActive, MetadataKey: "Dune (2021)",
	}); err != nil {
		t.Fatal(err)
	}
	return New(st, "/movies", "/tv", "key"), st
}

func TestFetchKeepsManualPoster(t *testing.T) {
	stubTMDB(t, func(path string) string {
		if strings.Contains(path, "/search/") {
			return `{"results":[{"id":1,"title":"Dune","release_date":"2021-10-01"}]}`
		}
		return `{"id":1,"title":"Dune","poster_path":"/tmdb.jpg","release_date":"2021-10-01"}`
	})
	f, st := newFetcher(t)
	ctx := context.Background()
	custom := "/mine.jpg"
	if err := st.Metadata.SetManual(ctx, "Dune (2021)", "movie", &custom, nil); err != nil {
		t.Fatal(err)
	}
	if err := f.fetchMovie(ctx, tmdb.New("key"), "Dune (2021)"); err != nil {
		t.Fatal(err)
	}
	m, err := st.Metadata.Get(ctx, "Dune (2021)")
	if err != nil || m.PosterPath == nil || *m.PosterPath != custom {
		t.Errorf("poster = %v (%v), want the manual choice kept", m.PosterPath, err)
	}
	if m.Title == nil || *m.Title != "Dune" {
		t.Error("the rest of the metadata should still be filled in")
	}
}

func TestNoMatchIsNotSearchedAgainEveryRun(t *testing.T) {
	calls := stubTMDB(t, func(string) string { return `{"results":[]}` })
	f, _ := newFetcher(t)
	ctx := context.Background()
	if err := f.fetchMissing(ctx, tmdb.New("key")); err != nil {
		t.Fatal(err)
	}
	first := *calls
	if first == 0 {
		t.Fatal("expected a search on the first run")
	}
	if err := f.fetchMissing(ctx, tmdb.New("key")); err != nil {
		t.Fatal(err)
	}
	if *calls != first {
		t.Errorf("second run made %d more request(s)", *calls-first)
	}
}

func TestIsStaleNoMatch(t *testing.T) {
	now := time.Now().Unix()
	day := int64(86400)
	if isStale(&store.StaleEntry{NoMatch: true, FetchedAt: now - 10*day}, now) {
		t.Error("a recent no-match should wait")
	}
	if !isStale(&store.StaleEntry{NoMatch: true, FetchedAt: now - 40*day}, now) {
		t.Error("an old no-match should be retried")
	}
}
