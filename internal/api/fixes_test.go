package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"reclaim/internal/store"
)

func TestInvalidListParamsReturnOneJSONBody(t *testing.T) {
	_, h, _, _ := newTestServer(t, true)
	for _, path := range []string{
		"/api/jobs?limit=0", "/api/jobs?profile_id=abc", "/api/jobs?media_file_id=x",
		"/api/files/grouped?limit=0", "/api/files/grouped?sort=nope", "/api/seasons?limit=x",
	} {
		w := doReq(h, http.MethodGet, path, nil, nil)
		var body map[string]string
		if w.Code != http.StatusBadRequest || json.Unmarshal(w.Body.Bytes(), &body) != nil || body["error"] == "" {
			t.Errorf("%s: %d %s", path, w.Code, w.Body.String())
		}
	}
}

func TestSetupRejectsPasswordBcryptCannotHash(t *testing.T) {
	_, h, _, _ := newTestServer(t, false)
	w := doReq(h, http.MethodPost, "/api/setup", map[string]string{
		"username": "admin", "password": strings.Repeat("p", 73),
	}, nil)
	if w.Code != http.StatusBadRequest {
		t.Errorf("status = %d, want 400", w.Code)
	}
}

func TestCredentialChangeSignsOutOtherSessions(t *testing.T) {
	_, h, st, _ := newTestServer(t, false)
	old := completeSetup(t, st)
	w := doReq(h, http.MethodPut, "/api/settings/credentials", map[string]string{
		"username": "admin", "password": "a-new-password",
	}, old)
	if w.Code != http.StatusOK || len(w.Result().Cookies()) != 1 {
		t.Fatalf("change: %d, cookies %v", w.Code, w.Result().Cookies())
	}
	if got := doReq(h, http.MethodGet, "/api/stats", nil, old).Code; got != http.StatusUnauthorized {
		t.Errorf("old session: %d, want 401", got)
	}
	if got := doReq(h, http.MethodGet, "/api/stats", nil, w.Result().Cookies()[0]).Code; got != http.StatusOK {
		t.Errorf("caller's new session: %d, want 200", got)
	}
}

func TestClientIPTrustsOnlyTheProxyEntry(t *testing.T) {
	cases := []struct{ remote, xff, want string }{
		{"203.0.113.9:1", "1.2.3.4", "203.0.113.9"},
		{"172.18.0.2:1", "1.2.3.4, 198.51.100.7", "198.51.100.7"},
		{"192.168.1.5:1", "", "192.168.1.5"},
		{"[::1]:1", "garbage", "::1"},
	}
	for _, c := range cases {
		r := httptest.NewRequest(http.MethodPost, "/api/login", nil)
		r.RemoteAddr = c.remote
		if c.xff != "" {
			r.Header.Set("X-Forwarded-For", c.xff)
		}
		if got := clientIP(r); got != c.want {
			t.Errorf("%+v: got %q", c, got)
		}
	}
}

func TestRejectedSettingsChangeNothing(t *testing.T) {
	_, h, st, _ := newTestServer(t, true)
	before := decodeBody(t, doReq(h, http.MethodGet, "/api/settings", nil, nil))
	w := doReq(h, http.MethodPut, "/api/settings", map[string]any{
		"encode_window_start": "03:00", "clock_format": "24h", "notify_webhook_url": "ftp://x",
	}, nil)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", w.Code)
	}
	after := decodeBody(t, doReq(h, http.MethodGet, "/api/settings", nil, nil))
	for _, k := range []string{"encode_window_start", "clock_format"} {
		if before[k] != after[k] {
			t.Errorf("%s changed from %v to %v", k, before[k], after[k])
		}
	}
	if raw, _ := st.Settings.LiveOverrides(context.Background()); raw != "{}" {
		t.Errorf("overrides persisted: %s", raw)
	}
}

func TestCreateJobsByFilter(t *testing.T) {
	_, h, st, _ := newTestServer(t, true)
	codec := "h264"
	for season := 1; season <= 2; season++ {
		for ep := 1; ep <= 2; ep++ {
			title, s := "Severance", season
			if _, err := st.Media.Insert(context.Background(), &store.MediaFile{
				Path:        fmt.Sprintf("/media/tv/Severance/S%d/E%d.mkv", season, ep),
				LibraryType: store.LibraryTypeTV, SizeBytes: 10, VideoCodec: &codec,
				Fingerprint: fmt.Sprint(season, ep), Status: "active", SeriesTitle: &title, SeasonNumber: &s,
			}); err != nil {
				t.Fatal(err)
			}
		}
	}
	queued := func(filter map[string]any) int {
		w := doReq(h, http.MethodPost, "/api/jobs", map[string]any{"filter": filter}, nil)
		if w.Code != http.StatusOK {
			t.Fatalf("%v: %d %s", filter, w.Code, w.Body.String())
		}
		return len(decodeBody(t, w)["queued"].([]any))
	}
	if n := queued(map[string]any{"series": "Severance", "season": 1}); n != 2 {
		t.Errorf("season 1 queued %d, want 2", n)
	}
	if n := queued(map[string]any{"library_type": "tv"}); n != 2 {
		t.Errorf("remaining queued %d, want 2", n)
	}
	if w := doReq(h, http.MethodPost, "/api/jobs", map[string]any{}, nil); w.Code != http.StatusBadRequest {
		t.Errorf("empty selection: %d, want 400", w.Code)
	}
}
