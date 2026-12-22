package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// CandidateState explains whether a scanned file can be queued from the Library
// view, and if not, why not.
type CandidateState string

const (
	CandidateStateCandidate        CandidateState = "candidate"
	CandidateStateAlreadyEfficient CandidateState = "already_efficient"
	CandidateStateProbeFailed      CandidateState = "probe_failed"
	CandidateStateUnknownCodec     CandidateState = "unknown_codec"
	CandidateStateQueued           CandidateState = "queued"
	CandidateStateCompleted        CandidateState = "completed"
	CandidateStateMissing          CandidateState = "missing"
	CandidateStateNoSavings        CandidateState = "no_savings"
)

// FileSort selects the ordering of the all-files Library page.
type FileSort string

const (
	SortPathAsc         FileSort = "path_asc"
	FileSortSizeDesc    FileSort = "size_desc"
	FileSortSizeAsc     FileSort = "size_asc"
	FileSortCodec       FileSort = "codec"
	FileSortResolution  FileSort = "resolution"
	FileSortMtimeDesc   FileSort = "mtime_desc"
	FileSortMtimeAsc    FileSort = "mtime_asc"
	FileSortLibraryType FileSort = "library_type"
	// FileSortOversizeDesc ranks files by how bloated they are for their runtime
	// (oversize_ratio), largest first — the "most oversized" view.
	FileSortOversizeDesc FileSort = "oversize_desc"
	FileSortReleaseDesc  FileSort = "release_desc"
	FileSortReleaseAsc   FileSort = "release_asc"
)

var fileOrderClauses = map[FileSort]string{
	SortPathAsc:          "path ASC, id ASC",
	FileSortSizeDesc:     "size_bytes DESC, id ASC",
	FileSortSizeAsc:      "size_bytes ASC, id ASC",
	FileSortCodec:        "video_codec ASC, path ASC, id ASC",
	FileSortResolution:   "height DESC, path ASC, id ASC",
	FileSortMtimeDesc:    "mtime DESC, id ASC",
	FileSortMtimeAsc:     "mtime ASC, id ASC",
	FileSortLibraryType:  "library_type ASC, path ASC, id ASC",
	FileSortOversizeDesc: "oversize_ratio DESC, id ASC",
	FileSortReleaseDesc:  releaseDescOrder,
	FileSortReleaseAsc:   releaseAscOrder,
}

// FileFilter narrows the all-files Library view. Zero values mean "no filter".
type FileFilter struct {
	LibraryType    string
	VideoCodec     string
	Height         string
	Search         string
	Status         string
	CandidateState string
	// OversizedMinRatio, when > 0, keeps only files whose oversize_ratio meets or
	// exceeds it — i.e. files at least this many times larger than a well-encoded
	// file of the same codec and resolution. It is the live flag threshold.
	OversizedMinRatio float64
}

// FileQuery is one page request against all scanned files.
type FileQuery struct {
	Sort   FileSort
	Filter FileFilter
	Limit  int
	Offset int
}

const defaultFileLimit = 50
const maxFileLimit = 200

func appendFileFilter(where []string, args []any, f FileFilter) ([]string, []any, error) {
	where, args, err := appendFilter(where, args, CandidateFilter{
		LibraryType: f.LibraryType,
		VideoCodec:  f.VideoCodec,
		Height:      f.Height,
		Search:      f.Search,
	})
	if err != nil {
		return nil, nil, err
	}
	if f.Status != "" {
		switch f.Status {
		case MediaStatusActive, MediaStatusMissing:
			where = append(where, "status = ?")
			args = append(args, f.Status)
		default:
			return nil, nil, fmt.Errorf("unknown file status %q", f.Status)
		}
	}
	if f.CandidateState != "" {
		clause, err := candidateStateClause(f.CandidateState)
		if err != nil {
			return nil, nil, err
		}
		where = append(where, clause)
	}
	if f.OversizedMinRatio > 0 {
		where = append(where, "oversize_ratio >= ?")
		args = append(args, f.OversizedMinRatio)
	}
	return where, args, nil
}

// candidateStateLegacyAlreadyHEVC is the pre-AV1 name for already_efficient,
// still accepted as a filter so saved Library links keep working.
const candidateStateLegacyAlreadyHEVC CandidateState = "already_hevc"

func candidateStateClause(state string) (string, error) {
	switch CandidateState(state) {
	case CandidateStateCandidate:
		return candidateSQL, nil
	case CandidateStateAlreadyEfficient, candidateStateLegacyAlreadyHEVC:
		return "status = 'active' AND probe_error IS NULL AND is_efficient_codec = 1 AND " + jobExclusionSQL, nil
	case CandidateStateProbeFailed:
		return "status = 'active' AND probe_error IS NOT NULL", nil
	case CandidateStateUnknownCodec:
		return "status = 'active' AND probe_error IS NULL AND is_efficient_codec = 0 AND video_codec IS NULL AND " + jobExclusionSQL, nil
	case CandidateStateQueued:
		return `status = 'active' AND probe_error IS NULL AND EXISTS (
			SELECT 1 FROM transcode_jobs j
			WHERE j.media_file_id = media_files.id
			  AND j.status IN ('queued', 'running', 'verifying')
		)`, nil
	case CandidateStateCompleted:
		return `status = 'active' AND probe_error IS NULL AND NOT EXISTS (
			SELECT 1 FROM transcode_jobs j
			WHERE j.media_file_id = media_files.id
			  AND j.status IN ('queued', 'running', 'verifying')
		) AND EXISTS (
			SELECT 1 FROM transcode_jobs j
			WHERE j.media_file_id = media_files.id
			  AND j.status = 'completed'
		)`, nil
	case CandidateStateNoSavings:
		return `status = 'active' AND probe_error IS NULL AND NOT EXISTS (
			SELECT 1 FROM transcode_jobs j
			WHERE j.media_file_id = media_files.id
			  AND j.status IN ('queued', 'running', 'verifying', 'completed')
		) AND EXISTS (
			SELECT 1 FROM transcode_jobs j
			WHERE j.media_file_id = media_files.id
			  AND j.status = 'skipped' AND j.original_size_bytes = media_files.size_bytes
		)`, nil
	case CandidateStateMissing:
		return "status = 'missing'", nil
	default:
		return "", fmt.Errorf("unknown candidate_state %q", state)
	}
}

// Files returns one page of all scanned files for the Library view. Unlike
// Candidates, this intentionally includes HEVC, missing, and probe-error rows.
func (m *Media) Files(ctx context.Context, q FileQuery) ([]MediaFile, error) {
	limit := q.Limit
	if limit <= 0 {
		limit = defaultFileLimit
	}
	if limit > maxFileLimit {
		limit = maxFileLimit
	}

	sort := q.Sort
	if sort == "" {
		sort = SortPathAsc
	}
	order, ok := fileOrderClauses[sort]
	if !ok {
		return nil, fmt.Errorf("unknown file sort %q", sort)
	}

	where, args, err := appendFileFilter(nil, nil, q.Filter)
	if err != nil {
		return nil, err
	}

	query := mediaQ
	if len(where) > 0 {
		query += " WHERE " + strings.Join(where, " AND ")
	}
	query += " ORDER BY " + order + " LIMIT ? OFFSET ?"
	args = append(args, limit, q.Offset)

	rows, err := m.r.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []MediaFile
	for rows.Next() {
		f, err := scanMedia(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *f)
	}
	return out, rows.Err()
}

// CountFiles returns how many rows match the Library filter.
func (m *Media) CountFiles(ctx context.Context, filter FileFilter) (int64, error) {
	where, args, err := appendFileFilter(nil, nil, filter)
	if err != nil {
		return 0, err
	}

	query := `SELECT COUNT(*) FROM media_files`
	if len(where) > 0 {
		query += " WHERE " + strings.Join(where, " AND ")
	}
	var n int64
	if err := m.r.QueryRowContext(ctx, query, args...).Scan(&n); err != nil {
		return 0, err
	}
	return n, nil
}

// AllFiles returns every scanned file matching the filter. It backs the grouped
// Library view, which aggregates the full TV set in one pass.
func (m *Media) AllFiles(ctx context.Context, filter FileFilter) ([]MediaFile, error) {
	where, args, err := appendFileFilter(nil, nil, filter)
	if err != nil {
		return nil, err
	}

	query := mediaQ
	if len(where) > 0 {
		query += " WHERE " + strings.Join(where, " AND ")
	}
	query += " ORDER BY path ASC, id ASC"

	rows, err := m.r.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []MediaFile
	for rows.Next() {
		f, err := scanMedia(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *f)
	}
	return out, rows.Err()
}

// seasonWhere scopes a query to one season using the indexed series_title /
// season_number columns rather than a path prefix, so paging happens inside the
// season instead of across the whole show.
func seasonWhere(seriesTitle string, season int) ([]string, []any) {
	return []string{"library_type = 'tv'", "series_title = ?", "season_number = ?"},
		[]any{seriesTitle, season}
}

// SeasonQuery pages Library rows for one season of one TV series.
type SeasonQuery struct {
	Filter      FileFilter
	SeriesTitle string
	Season      int
	Limit       int
	Offset      int
}

// FilesInSeason returns one page of Library rows for a single season.
func (m *Media) FilesInSeason(ctx context.Context, q SeasonQuery) ([]MediaFile, error) {
	limit := q.Limit
	if limit <= 0 {
		limit = defaultFileLimit
	}
	if limit > maxFileLimit {
		limit = maxFileLimit
	}

	where, args := seasonWhere(q.SeriesTitle, q.Season)
	var err error
	where, args, err = appendFileFilter(where, args, q.Filter)
	if err != nil {
		return nil, err
	}

	query := mediaQ + " WHERE " + strings.Join(where, " AND ") +
		" ORDER BY path ASC, id ASC LIMIT ? OFFSET ?"
	args = append(args, limit, q.Offset)

	rows, err := m.r.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []MediaFile
	for rows.Next() {
		f, err := scanMedia(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *f)
	}
	return out, rows.Err()
}

// CountFilesInSeason returns how many Library rows match the season + filter.
func (m *Media) CountFilesInSeason(ctx context.Context, filter FileFilter, seriesTitle string, season int) (int64, error) {
	where, args := seasonWhere(seriesTitle, season)
	var err error
	where, args, err = appendFileFilter(where, args, filter)
	if err != nil {
		return 0, err
	}

	query := `SELECT COUNT(*) FROM media_files WHERE ` + strings.Join(where, " AND ")
	var n int64
	if err := m.r.QueryRowContext(ctx, query, args...).Scan(&n); err != nil {
		return 0, err
	}
	return n, nil
}

// CandidateStates derives the current Library eligibility state for each file.
func (m *Media) CandidateStates(ctx context.Context, files []MediaFile) (map[int64]CandidateState, error) {
	states := make(map[int64]CandidateState, len(files))
	if len(files) == 0 {
		return states, nil
	}

	jobStates := make(map[int64]CandidateState, len(files))
	// SQLite caps host parameters per statement (SQLITE_MAX_VARIABLE_NUMBER),
	// so batch the IN clause to stay safely under the limit for large libraries.
	const chunkSize = 500
	for start := 0; start < len(files); start += chunkSize {
		end := start + chunkSize
		if end > len(files) {
			end = len(files)
		}
		chunk := files[start:end]

		placeholders := make([]string, 0, len(chunk))
		args := make([]any, 0, len(chunk))
		for _, f := range chunk {
			placeholders = append(placeholders, "?")
			args = append(args, f.ID)
		}

		rows, err := m.r.QueryContext(ctx, `
			SELECT j.media_file_id, j.status
			FROM transcode_jobs j JOIN media_files m ON m.id = j.media_file_id
			WHERE j.media_file_id IN (`+strings.Join(placeholders, ",")+`)
			  AND (j.status IN ('queued', 'running', 'verifying', 'completed')
			    OR (j.status = 'skipped' AND j.original_size_bytes = m.size_bytes))`,
			args...,
		)
		if err != nil {
			return nil, err
		}

		if err := scanJobStates(rows, jobStates); err != nil {
			return nil, err
		}
	}

	for _, f := range files {
		states[f.ID] = candidateStateForFile(f, jobStates[f.ID])
	}
	return states, nil
}

func scanJobStates(rows *sql.Rows, jobStates map[int64]CandidateState) error {
	defer rows.Close()
	for rows.Next() {
		var id int64
		var status string
		if err := rows.Scan(&id, &status); err != nil {
			return err
		}
		switch status {
		case "skipped":
			if _, exists := jobStates[id]; !exists {
				jobStates[id] = CandidateStateNoSavings
			}
		case "completed":
			if jobStates[id] != CandidateStateQueued {
				jobStates[id] = CandidateStateCompleted
			}
		default:
			jobStates[id] = CandidateStateQueued
		}
	}
	return rows.Err()
}

func candidateStateForFile(f MediaFile, jobState CandidateState) CandidateState {
	if f.Status == MediaStatusMissing {
		return CandidateStateMissing
	}
	if f.ProbeError != nil {
		return CandidateStateProbeFailed
	}
	if jobState != "" {
		return jobState
	}
	if f.IsEfficientCodec {
		return CandidateStateAlreadyEfficient
	}
	if f.VideoCodec == nil {
		return CandidateStateUnknownCodec
	}
	return CandidateStateCandidate
}

// TVSeriesRow is one row of the paginated TV series browse list.
type TVSeriesRow struct {
	Title                 string
	FileCount             int
	SeasonCount           int
	TotalBytes            int64
	EligibleCount         int
	QueuedCount           int
	MissingCount          int
	PredictedSavingsBytes int64
}

const tvEligibleExpr = candidateSQL

const tvQueuedExpr = `status = 'active' AND EXISTS (
			SELECT 1 FROM transcode_jobs j
			WHERE j.media_file_id = media_files.id
			  AND j.status IN ('queued', 'running', 'verifying')
		)`

const (
	tvFileCountExpr     = `COUNT(*)`
	tvEligibleCountExpr = `SUM(CASE WHEN ` + tvEligibleExpr + ` THEN 1 ELSE 0 END)`
	tvQueuedCountExpr   = `SUM(CASE WHEN ` + tvQueuedExpr + ` THEN 1 ELSE 0 END)`
	tvMissingCountExpr  = `SUM(CASE WHEN status = 'missing' THEN 1 ELSE 0 END)`
	tvActiveCountExpr   = `(` + tvFileCountExpr + ` - ` + tvMissingCountExpr + `)`
	tvPendingCountExpr  = `(` + tvEligibleCountExpr + ` + ` + tvQueuedCountExpr + `)`
)

// TVProgress narrows a grouped TV view to how far through re-encoding the group
// is. It is evaluated per group (series or season), not per file.
type TVProgress string

const (
	// TVProgressConverted keeps groups with nothing left to encode, nothing
	// queued, and nothing missing from disk — the "All converted" badge in the UI.
	TVProgressConverted TVProgress = "converted"
	// TVProgressPartial keeps groups where some files are done and some are
	// still eligible or queued.
	TVProgressPartial TVProgress = "partial"
	// TVProgressUnconverted keeps groups where no file has been converted yet;
	// a queued file counts as not yet converted.
	TVProgressUnconverted TVProgress = "unconverted"
	// TVProgressMissing keeps groups holding at least one missing file.
	TVProgressMissing TVProgress = "missing"
)

// tvProgressHaving renders a progress filter as a HAVING clause over the group
// aggregates. An empty progress yields an empty clause.
func tvProgressHaving(p TVProgress) (string, error) {
	switch p {
	case "":
		return "", nil
	case TVProgressConverted:
		return tvEligibleCountExpr + " = 0 AND " + tvQueuedCountExpr + " = 0 AND " + tvMissingCountExpr + " = 0", nil
	case TVProgressPartial:
		return tvPendingCountExpr + " > 0 AND " + tvPendingCountExpr + " < " + tvActiveCountExpr, nil
	case TVProgressUnconverted:
		return tvPendingCountExpr + " > 0 AND " + tvPendingCountExpr + " = " + tvActiveCountExpr, nil
	case TVProgressMissing:
		return tvMissingCountExpr + " > 0", nil
	default:
		return "", fmt.Errorf("unknown progress %q", p)
	}
}

// TVGroupFilter narrows the grouped TV browse views.
type TVGroupFilter struct {
	Search   string
	Series   string
	Progress TVProgress
}

func tvGroupWhere(f TVGroupFilter) ([]string, []any) {
	where := []string{"library_type = 'tv'", "series_title IS NOT NULL", "series_title != ''"}
	var args []any
	if f.Series != "" {
		where = append(where, "series_title = ?")
		args = append(args, f.Series)
	}
	if s := strings.TrimSpace(f.Search); s != "" {
		where = append(where, "LOWER(series_title) LIKE '%' || LOWER(?) || '%'")
		args = append(args, s)
	}
	return where, args
}

type TVSeriesSort string

const (
	SeriesSortTitleAsc     TVSeriesSort = "title_asc"
	SeriesSortSizeDesc     TVSeriesSort = "size_desc"
	SeriesSortSavingsDesc  TVSeriesSort = "savings_desc"
	SeriesSortEpisodesDesc TVSeriesSort = "episodes_desc"
)

var seriesOrderClauses = map[TVSeriesSort]string{
	SeriesSortTitleAsc:     "LOWER(series_title), series_title",
	SeriesSortSizeDesc:     "total_bytes DESC, LOWER(series_title), series_title",
	SeriesSortSavingsDesc:  "predicted_savings_bytes DESC, LOWER(series_title), series_title",
	SeriesSortEpisodesDesc: "file_count DESC, LOWER(series_title), series_title",
}

func ValidSeriesSort(v TVSeriesSort) bool {
	_, ok := seriesOrderClauses[v]
	return ok
}

// TVSeriesGroups returns one page of TV series summaries in the given order.
// It uses a single GROUP BY query so it is O(1) regardless of library size.
func (m *Media) TVSeriesGroups(ctx context.Context, f TVGroupFilter, sort TVSeriesSort, limit, offset int) ([]TVSeriesRow, error) {
	if limit <= 0 {
		limit = defaultFileLimit
	}

	order, ok := seriesOrderClauses[sort]
	if !ok {
		order = seriesOrderClauses[SeriesSortTitleAsc]
	}

	where, args := tvGroupWhere(f)
	having, err := tvProgressHaving(f.Progress)
	if err != nil {
		return nil, err
	}
	if having != "" {
		having = " HAVING " + having
	}

	query := `
		SELECT
			series_title,
			COUNT(*) AS file_count,
			COUNT(DISTINCT season_number) AS season_count,
			SUM(size_bytes) AS total_bytes,
			SUM(CASE WHEN ` + tvEligibleExpr + ` THEN 1 ELSE 0 END) AS eligible_count,
			` + tvQueuedCountExpr + ` AS queued_count,
			SUM(CASE WHEN status = 'missing' THEN 1 ELSE 0 END) AS missing_count,
			SUM(CASE WHEN ` + tvEligibleExpr + ` THEN predicted_savings_bytes ELSE 0 END) AS predicted_savings_bytes
		FROM media_files
		WHERE ` + strings.Join(where, " AND ") + `
		GROUP BY series_title` + having + `
		ORDER BY ` + order + `
		LIMIT ? OFFSET ?`
	args = append(args, limit, offset)

	rows, err := m.r.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []TVSeriesRow
	for rows.Next() {
		var r TVSeriesRow
		if err := rows.Scan(&r.Title, &r.FileCount, &r.SeasonCount, &r.TotalBytes, &r.EligibleCount, &r.QueuedCount, &r.MissingCount, &r.PredictedSavingsBytes); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// TVSeasonRow is one season within a TV series summary.
type TVSeasonRow struct {
	Season                int
	FileCount             int
	EligibleCount         int
	QueuedCount           int
	MissingCount          int
	TotalBytes            int64
	PredictedSavingsBytes int64
	// EpisodeIDs is every file ID in the season (any status), used by bulk
	// actions like "rescan this season" that need explicit IDs rather than
	// a filesystem walk.
	EpisodeIDs []int64
}

// TVSeasonAcrossShowsRow is one season of one series, used by the cross-show
// "largest seasons" ranking rather than a single-series drill-down.
type TVSeasonAcrossShowsRow struct {
	SeriesTitle           string
	Season                int
	FileCount             int
	EligibleCount         int
	QueuedCount           int
	MissingCount          int
	TotalBytes            int64
	PredictedSavingsBytes int64
}

// TVSeasonSort selects the ordering for TVSeasonsAcrossShows.
type TVSeasonSort string

const (
	SeasonSortSizeDesc    TVSeasonSort = "size_desc"
	SeasonSortSavingsDesc TVSeasonSort = "savings_desc"
)

// TVSeasonsAcrossShows ranks every (series, season) pair across the whole TV
// library by total size or predicted savings. One GROUP BY query, so it stays
// O(1) regardless of library size.
func (m *Media) TVSeasonsAcrossShows(ctx context.Context, f TVGroupFilter, sort TVSeasonSort, limit, offset int) ([]TVSeasonAcrossShowsRow, error) {
	if limit <= 0 {
		limit = defaultFileLimit
	}

	where, args := tvGroupWhere(f)
	where = append(where, "season_number IS NOT NULL")
	having, err := tvProgressHaving(f.Progress)
	if err != nil {
		return nil, err
	}
	if having != "" {
		having = " HAVING " + having
	}

	orderBy := "total_bytes DESC, LOWER(series_title), season_number"
	if sort == SeasonSortSavingsDesc {
		orderBy = "predicted_savings_bytes DESC, total_bytes DESC, LOWER(series_title), season_number"
	}

	query := `
		SELECT
			series_title,
			season_number,
			COUNT(*) AS file_count,
			SUM(CASE WHEN ` + tvEligibleExpr + ` THEN 1 ELSE 0 END) AS eligible_count,
			` + tvQueuedCountExpr + ` AS queued_count,
			SUM(CASE WHEN status = 'missing' THEN 1 ELSE 0 END) AS missing_count,
			SUM(size_bytes) AS total_bytes,
			SUM(CASE WHEN ` + tvEligibleExpr + ` THEN predicted_savings_bytes ELSE 0 END) AS predicted_savings_bytes
		FROM media_files
		WHERE ` + strings.Join(where, " AND ") + `
		GROUP BY series_title, season_number` + having + `
		ORDER BY ` + orderBy + `
		LIMIT ? OFFSET ?`
	args = append(args, limit, offset)

	rows, err := m.r.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []TVSeasonAcrossShowsRow
	for rows.Next() {
		var r TVSeasonAcrossShowsRow
		if err := rows.Scan(&r.SeriesTitle, &r.Season, &r.FileCount, &r.EligibleCount, &r.QueuedCount, &r.MissingCount, &r.TotalBytes, &r.PredictedSavingsBytes); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// CountTVSeasonsAcrossShows returns the total number of (series, season) pairs
// matching the search, for pagination.
func (m *Media) CountTVSeasonsAcrossShows(ctx context.Context, f TVGroupFilter) (int64, error) {
	where, args := tvGroupWhere(f)
	where = append(where, "season_number IS NOT NULL")
	having, err := tvProgressHaving(f.Progress)
	if err != nil {
		return 0, err
	}
	if having != "" {
		having = " HAVING " + having
	}

	query := `
		SELECT COUNT(*) FROM (
			SELECT 1 FROM media_files
			WHERE ` + strings.Join(where, " AND ") + `
			GROUP BY series_title, season_number` + having + `
		)`

	var n int64
	if err := m.r.QueryRowContext(ctx, query, args...).Scan(&n); err != nil {
		return 0, err
	}
	return n, nil
}

// TVShowSeasons returns per-season summaries for a single TV series.
func (m *Media) TVShowSeasons(ctx context.Context, seriesTitle string) ([]TVSeasonRow, error) {
	query := `
		SELECT
			season_number,
			COUNT(*) AS file_count,
			SUM(CASE WHEN ` + tvEligibleExpr + ` THEN 1 ELSE 0 END) AS eligible_count,
			` + tvQueuedCountExpr + ` AS queued_count,
			SUM(CASE WHEN status = 'missing' THEN 1 ELSE 0 END) AS missing_count,
			SUM(size_bytes) AS total_bytes,
			SUM(CASE WHEN ` + tvEligibleExpr + ` THEN predicted_savings_bytes ELSE 0 END) AS predicted_savings_bytes
		FROM media_files
		WHERE library_type = 'tv' AND series_title = ? AND season_number IS NOT NULL
		GROUP BY season_number
		ORDER BY season_number`

	rows, err := m.r.QueryContext(ctx, query, seriesTitle)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	bySeason := make(map[int]*TVSeasonRow)
	var out []TVSeasonRow
	for rows.Next() {
		var r TVSeasonRow
		if err := rows.Scan(&r.Season, &r.FileCount, &r.EligibleCount, &r.QueuedCount, &r.MissingCount, &r.TotalBytes, &r.PredictedSavingsBytes); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		bySeason[out[i].Season] = &out[i]
	}

	idRows, err := m.r.QueryContext(ctx, `
		SELECT id, season_number FROM media_files
		WHERE library_type = 'tv' AND series_title = ? AND season_number IS NOT NULL
		ORDER BY season_number, id`, seriesTitle)
	if err != nil {
		return nil, err
	}
	defer idRows.Close()

	for idRows.Next() {
		var id int64
		var season int
		if err := idRows.Scan(&id, &season); err != nil {
			return nil, err
		}
		if r, ok := bySeason[season]; ok {
			r.EpisodeIDs = append(r.EpisodeIDs, id)
		}
	}
	if err := idRows.Err(); err != nil {
		return nil, err
	}

	return out, nil
}

// CountTVSeries returns the total number of distinct TV series matching the filter.
func (m *Media) CountTVSeries(ctx context.Context, f TVGroupFilter) (int64, error) {
	where, args := tvGroupWhere(f)
	having, err := tvProgressHaving(f.Progress)
	if err != nil {
		return 0, err
	}

	query := `SELECT COUNT(DISTINCT series_title) FROM media_files WHERE ` + strings.Join(where, " AND ")
	if having != "" {
		query = `SELECT COUNT(*) FROM (
			SELECT 1 FROM media_files
			WHERE ` + strings.Join(where, " AND ") + `
			GROUP BY series_title HAVING ` + having + `
		)`
	}
	var n int64
	if err := m.r.QueryRowContext(ctx, query, args...).Scan(&n); err != nil {
		return 0, err
	}
	return n, nil
}
