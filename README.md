<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="web/public/logo.svg">
    <img alt="Reclaim" src="web/public/logo-light.svg" width="340">
  </picture>
</p>

Self-hosted codec audit and re-encode tool for homelabs. Point it at the same movie and TV folders Plex, Jellyfin, or Emby already use, rank files by predicted HEVC or AV1 savings, and manually queue overnight `ffmpeg` jobs.

**Website:** [reclaim.reecerose.com](https://reclaim.reecerose.com)

Single container: Go API + embedded web UI + ffmpeg/ffprobe. No database server, Redis, or sidecar services.

---

## What it is

Reclaim is for large libraries with mixed codecs where you want a safe, manual-first way to find the biggest space wins.

| Does | Does not |
|---|---|
| Scans mounted library folders directly | Integrate with Sonarr, Radarr, Plex, Jellyfin, or Emby APIs |
| Ranks candidates by estimated savings (learns from your completed encodes) | Auto-encode your whole library |
| Per-job encode time estimates on the Queue page (learns from completed jobs) | Use GPU/NVENC hardware encoding (CPU `libx265` / SVT-AV1 only) |
| Encodes to HEVC (`libx265`) or AV1 (SVT-AV1), chosen per profile | Re-encode files that are already HEVC or AV1 |
| Library view for every scanned file with eligibility reasons | Pause for active streams (time window only) |
| Helps spot bloated rips better re-downloaded than re-encoded | |
| Optional TMDB posters and metadata for movies and TV | |
| Replaces files in-place after verification | |
| Runs encodes in a configurable overnight window (or force individual jobs) | |

---

## Quick start (Docker)

Full deployment guide: [`docs/DOCKER.md`](docs/DOCKER.md).

```bash
# Edit media paths and TZ in docker-compose.yml first
docker compose up --build -d
```

Open `http://<nas-ip>:8080`, create your login, and let the first scan run.

Media mounts must be **read-write** because Reclaim replaces files in-place after verification. The included Compose file uses a named DB volume; NAS users may prefer a host `appdata` path as shown in [`docs/DOCKER.md`](docs/DOCKER.md).

Set `PUID` and `PGID` in `docker-compose.yml` to match the user that owns your media library, or encodes fail with `Permission denied` when writing back to `/movies` and `/tv`. See [`docs/DOCKER.md`](docs/DOCKER.md) for Unraid and other NAS layouts.

### Building the image

Three-stage Dockerfile: Next.js static export → Go binary (frontend embedded) → Alpine 3.22 with pinned ffmpeg.

```bash
docker build -t ghcr.io/reecerose/reclaim:latest .
```

### Standalone binary

If you run outside Docker, you need `ffmpeg` and `ffprobe` on `PATH`:

```bash
export MOVIES_PATH=/mnt/movies
export TV_PATH=/mnt/tv
export DB_PATH=/var/lib/reclaim/reclaim.db
./reclaim
```

---

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `MOVIES_PATH` | yes | — | Absolute path to the movies root (rw) |
| `TV_PATH` | yes | — | Absolute path to the TV root (rw) |
| `DB_PATH` | yes | — | SQLite database file path |
| `ENCODE_WINDOW_START` | no | `00:00` | Start of the encode window (HH:MM, 24h local time) |
| `ENCODE_WINDOW_END` | no | `06:00` | End of the encode window |
| `SCAN_INTERVAL` | no | `24h` | How often a diff-based rescan runs (Go duration string) |
| `PROBE_CONCURRENCY` | no | `4` | Max parallel ffprobe calls during a scan |
| `SCAN_ANCHOR` | no | `00:00` | Daily scan anchor time (`HH:MM`, local) |
| `MISSING_RETENTION` | no | `0` | How long files that vanished from disk are kept as `missing` rows before their records are deleted after a scan (Go duration string; `0` = keep forever) |
| `REPLACE_LOOKBACK` | no | `720h` | How far back a new file is matched to a missing copy of the same title, so a leaner redownload counts as reclaimed space (`0` = off) |
| `OVERSIZE_THRESHOLD` | no | `2.0` | Bitrate multiple over expected at which a file is flagged oversized (must be > 1) |
| `TIMEZONE` | no | `TZ`, else `UTC` | IANA timezone the encode window and scan anchor are read in — **set this** so they fire on your clock. Logs and the process clock stay UTC. Also settable at runtime under Settings › Encoding |
| `TMDB_API_KEY` | no | — | TMDB API key for movie/TV poster, backdrop, and metadata fetching |
| `PUID` | no | `1000` | Docker only — uid that owns your media library (see `docker-entrypoint.sh`) |
| `PGID` | no | `1000` | Docker only — gid that owns your media library |
| `DISABLE_AUTH` | no | `false` | Bypass login entirely — **trusted LAN use only** |
| `RESET_AUTH` | no | `false` | Clear stored credentials on boot, re-triggering first-run setup |

The encode window, timezone, scan schedule, probe concurrency, oversize threshold, `MISSING_RETENTION`, and `REPLACE_LOOKBACK` can also be changed on the Settings page. A value saved there is stored in the database and takes precedence over its env var from then on; the env var is only the default.

See [`.env.example`](.env.example) for a copy-paste template.

---

## First-run setup

On first boot, open `http://<host>:8080` and create a username/password. The password is bcrypt-hashed in SQLite; login uses a signed HTTP-only cookie.

### Auth escape hatches

- **`DISABLE_AUTH=true`** — skips login; trusted LAN only.
- **`RESET_AUTH=true`** — clears credentials on boot; remove after resetting.

### Behind a reverse proxy

For HTTPS reverse proxies, forward `X-Forwarded-Proto: https` so cookies get the `Secure` flag. Login rate limiting reads the last `X-Forwarded-For` address, and only when the proxy connects from a private or loopback address.

---

## How it works

1. **Scan** — walks `MOVIES_PATH` and `TV_PATH`, probes video files with `ffprobe`, and records codec, resolution, bitrate, size, mtime, and fingerprint. Later scans skip unchanged files and detect renames.

2. **Rank** — files are sorted by predicted savings against the default profile's codec (HEVC or AV1). After enough completed jobs for a codec, estimates switch from seed values to your observed results. Per-file codec, bitrate, and resolution help you spot rips that are better re-downloaded than re-encoded.

3. **Browse** — the Library view shows every scanned file, including already-HEVC/AV1, missing, and probe-failed items, each with a `candidate_state` explaining eligibility.

4. **Queue** — select files, pick a profile, and confirm before jobs are created. Queued jobs wait for the encode window unless you **Force** them to run immediately. The Queue page shows per-job encode time estimates (seed-based at first, then learned from your completed jobs) and live remaining time on the running job.

5. **Encode** — queued jobs run inside the encode window unless forced. Reclaim writes a `.reclaim-tmp` file, then:
   - Verifies the output (duration ±1 s, stream counts, resolution match, and that the video really is in the profile's codec)
   - On pass: atomically swaps original → `.reclaim-backup`, temp → original, deletes backup
   - On fail: marks the job failed, deletes the temp, leaves the original untouched

   A file whose container can't hold the target codec is remuxed to `.mkv`: `Episode.avi` becomes `Episode.mkv` and the original is deleted once the new file is in place. That covers AVI, WMV, MPEG-PS (`.mpg`/`.mpeg`), and FLV for both codecs, WebM for HEVC, and MOV and MPEG-TS for AV1. The job fails rather than overwrite an existing file at the new name.

6. **Recover** — on boot, temp files are cleaned up, interrupted backups are restored, and stuck jobs are marked failed. Job and scan events are logged to a persistent audit trail (bell icon in the UI).

7. **Notify** — when new re-encode candidates arrive (anything indexed that isn't already HEVC or AV1), Reclaim tells you. Arrivals are collected until the library has been quiet for a configurable delay (default 15 minutes), then sent as **one notification per show or movie** — a whole season import pings you once, and a second show arriving at the same time gets its own message instead of being mixed in. Notifications land on the bell icon, and optionally on a webhook — Discord, Slack, ntfy, or generic JSON — configured under **Settings › Notifications**. The very first scan on a new install is treated as your library baseline and stays quiet.

---

## Throughput expectations

CPU x265 is slow by design. Rough expectations:

| Preset | Typical speed | 1-hour HD file |
|---|---|---|
| `medium` | ~0.5–1× realtime | 1–2 hours |
| `fast` | ~2–3× realtime | 20–30 min |
| `ultrafast` | ~8–10× realtime | 6–8 min |

**A 20 000-file library at `medium` can take months of overnight windows.** Reclaim is meant to chip away safely, not batch-convert everything at once.

---

## HEVC or AV1

Each transcode profile picks a target codec under **Settings › Encoding**:

| Codec | Encoder | CRF | Presets | Default |
|---|---|---|---|---|
| HEVC | `libx265` | 0–51 | `ultrafast` … `veryslow` | CRF 26, `medium` |
| AV1 | SVT-AV1 (`libsvtav1`) | 0–63 | `0` (slowest) … `13` (fastest) | CRF 30, preset `6` |

AV1 is typically around a fifth smaller than HEVC at the same quality, and SVT-AV1's middle presets encode at a similar pace to x265 `medium`. The catch is playback: many Plex and Jellyfin clients — older Rokus and Fire TV sticks, Apple TV, and plenty of smart TVs — can't direct-play AV1, so the server transcodes it on every play. Check your players before encoding a library to AV1.

- **Already-efficient files are left alone.** Files already in HEVC or AV1 are never candidates, whichever codec you target: re-encoding between them loses quality for little or no space.
- **Predictions follow the default profile.** Candidate rankings and the dashboard's recoverable figure are priced against the default profile's codec; switching it reprices the library. Learned ratios and encode-time estimates are kept separately for each codec.
- **Encoder availability is checked at boot.** Reclaim reads `ffmpeg -encoders` on startup and refuses AV1 profiles if the ffmpeg on `PATH` wasn't built with `libsvtav1`.

Per-job encode time estimates on the Queue page learn from your completed jobs after a few runs on each profile; until then they use conservative preset-based guesses.

A running job is never interrupted when the window closes — it finishes and no new job is pulled.

---

## Operational notes

### ffmpeg/ffprobe

The Docker image includes pinned Alpine ffmpeg/ffprobe. Rebuild to bump ffmpeg deliberately.

### Network mounts (NFS/SMB)

`fsnotify` is unreliable over NFS/SMB. Reclaim falls back to scheduled `SCAN_INTERVAL` rescans for remote shares.

On Linux, large libraries (20 000+ directories) can hit the default inotify watch limit (`/proc/sys/fs/inotify/max_user_watches`). Increase it if the startup log reports watch failures:

```bash
echo fs.inotify.max_user_watches=524288 | sudo tee -a /etc/sysctl.conf
sudo sysctl -p
```

### Table columns are stored in the browser

The Candidates, Library, Browse › Movies (list view), and Browse › TV episode
tables each have a **Columns** button that toggles which columns are shown and
lets you drag them into a different order. Optional columns — folder, length,
bitrate, audio, container — are off by default. The release date column (a
movie's first theatrical release, an episode's air date) is on by default in
Browse and off in Candidates and Library.

That layout is saved in the browser's `localStorage`, one key per table:

```
reclaim:columns:candidates
reclaim:columns:library
reclaim:columns:browse-movies
reclaim:columns:browse-episodes
```

Each value is `{"order": [...], "visible": {...}}`. Two consequences worth
knowing:

- **It is per browser and per device, not per instance.** Nothing is written to
  the database and nothing crosses devices; a phone, a laptop, and a private
  window each keep their own layout. That is deliberate — how many columns fit
  is a property of the screen, not of the library. Clearing site data resets
  every table to its defaults, as does **Reset** in the Columns popover.
- **Narrow windows still hide columns.** A column can be enabled and still not
  render, because each one also has a minimum breakpoint (`Bitrate` needs a very
  wide window, `Added` a wide one, and so on). Hovering a column name in the
  popover says which. Widen the window rather than re-toggling.

Columns added by a future release appear automatically with their default
visibility, in their natural position, without disturbing a saved layout.

### SQLite WAL files

SQLite WAL sidecars (`reclaim.db-wal`, `reclaim.db-shm`) next to the DB are normal. Do not delete them while Reclaim is running.

### In-place replace safety

Reclaim never deletes the original file before verifying the encode. The replace sequence is:

```
original → original.reclaim-backup   (rename, atomic)
tmp      → original                  (rename, atomic)
delete original.reclaim-backup
```

Both renames happen in the same directory and are recovered on next boot if interrupted. Avoid filesystems that do not support atomic rename.

---

## Further reading

| Doc | Audience |
|---|---|
| [`docs/DOCKER.md`](docs/DOCKER.md) | Homelab deployment (Unraid, Synology, Compose, `docker run`) |
| [`docs/RELEASES.md`](docs/RELEASES.md) | Pulling versioned images from GHCR, and how release notes are cut |
| [`CHANGELOG.md`](CHANGELOG.md) | Release notes — also readable in the app by clicking the version in the sidebar |
| [`docs/API.md`](docs/API.md) | REST + WebSocket reference for scripting and integrations |
| [`docs/ENCODE-TIME-PLAN.md`](docs/ENCODE-TIME-PLAN.md) | Encode time estimation design (rate model, learning buckets, API fields) |
