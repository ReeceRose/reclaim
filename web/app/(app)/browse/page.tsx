"use client";

import { Suspense } from "react";
import { MoviesContent } from "@/components/browse/movies-content";
import { SeasonsContent } from "@/components/browse/seasons-content";
import { TVContent } from "@/components/browse/tv-content";
import { FilterSelect } from "@/components/filter-select";
import { STATE_OPTIONS } from "@/components/media/candidate-state";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  parseQueryEnum,
  useQueryParam,
  useQueryParams,
} from "@/hooks/use-query-params";
import { useSearchQuery } from "@/hooks/use-search-query";
import type { CandidateState, TVProgress } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  BROWSE_TAB,
  MOVIE_SORT,
  MOVIE_SORT_OPTIONS,
  PROGRESS_OPTIONS,
  QUERY_PARAMS,
  SEASON_SORT,
  SEASON_SORT_OPTIONS,
  TV_SORT,
  TV_SORT_OPTIONS,
  VIEW_MODE,
} from "./browse";

function BrowsePage() {
  const [tabRaw] = useQueryParam(QUERY_PARAMS.TAB, BROWSE_TAB.TV);
  const tab = parseQueryEnum(
    tabRaw,
    [BROWSE_TAB.TV, BROWSE_TAB.MOVIES, BROWSE_TAB.SEASONS] as const,
    BROWSE_TAB.TV,
  );

  const [tvSortRaw, setTVSort] = useQueryParam(
    QUERY_PARAMS.TV_SORT,
    TV_SORT.ALPHA,
  );
  const tvSort = parseQueryEnum(
    tvSortRaw,
    TV_SORT_OPTIONS.map((o) => o.value),
    TV_SORT.ALPHA,
  );

  const [movieSortRaw, setMovieSort] = useQueryParam(
    QUERY_PARAMS.MOVIE_SORT,
    MOVIE_SORT.RECENT,
  );
  const movieSort = parseQueryEnum(
    movieSortRaw,
    MOVIE_SORT_OPTIONS.map((o) => o.value),
    MOVIE_SORT.RECENT,
  );

  const [seasonSortRaw, setSeasonSort] = useQueryParam(
    QUERY_PARAMS.SEASON_SORT,
    SEASON_SORT.SIZE,
  );
  const seasonSort = parseQueryEnum(
    seasonSortRaw,
    SEASON_SORT_OPTIONS.map((o) => o.value),
    SEASON_SORT.SIZE,
  );

  const [progressRaw, setProgress] = useQueryParam(QUERY_PARAMS.PROGRESS);
  const progress = parseQueryEnum<TVProgress | "">(
    progressRaw,
    PROGRESS_OPTIONS.map((o) => o.value),
    "",
  );

  const [movieStateRaw, setMovieState] = useQueryParam(
    QUERY_PARAMS.MOVIE_STATE,
  );
  const movieState = parseQueryEnum<CandidateState | "">(
    movieStateRaw,
    STATE_OPTIONS.map((o) => o.value),
    "",
  );

  const [viewRaw, setView] = useQueryParam(QUERY_PARAMS.VIEW, VIEW_MODE.GRID);
  const view = parseQueryEnum(
    viewRaw,
    [VIEW_MODE.GRID, VIEW_MODE.LIST] as const,
    VIEW_MODE.GRID,
  );

  const { set: setQuery } = useQueryParams();
  const {
    input: search,
    setInput: setSearch,
    committed: committedSearch,
  } = useSearchQuery();
  const selectTab = (next: string) => {
    setSearch("");
    setQuery({
      [QUERY_PARAMS.TAB]: next === BROWSE_TAB.TV ? null : next,
      q: null,
    });
  };

  const isTV = tab === BROWSE_TAB.TV;
  const isSeasons = tab === BROWSE_TAB.SEASONS;
  const isMovies = tab === BROWSE_TAB.MOVIES;
  const isList = view === VIEW_MODE.LIST;
  const sortOptions = isSeasons
    ? SEASON_SORT_OPTIONS
    : isTV
      ? TV_SORT_OPTIONS
      : MOVIE_SORT_OPTIONS;
  const sortValue = isSeasons ? seasonSort : isTV ? tvSort : movieSort;
  const setSort = isSeasons ? setSeasonSort : isTV ? setTVSort : setMovieSort;

  return (
    <div className="flex flex-col min-w-0 h-screen overflow-hidden max-sm:h-full">
      <div
        className="flex flex-col gap-2 px-4 py-3.5 border-b border-line shrink-0 sm:flex-row sm:items-center sm:gap-4 sm:px-7 sm:py-4"
        style={{
          background: "rgba(22,22,22,.82)",
          backdropFilter: "blur(10px)",
        }}
      >
        <div className="min-w-0">
          <div className="text-title font-bold tracking-tight">Browse</div>
          <div className="text-sm text-muted-fg mt-px">
            Your media library at a glance
          </div>
        </div>
      </div>

      <div
        className="border-b border-line-soft shrink-0"
        style={{ background: "var(--bg)" }}
      >
        <div className="flex items-center gap-3 px-4 py-3 sm:px-7 flex-wrap">
          <div className="inline-flex bg-surface border border-line rounded-xl p-1 gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => selectTab(BROWSE_TAB.TV)}
              aria-pressed={isTV}
              className={cn(
                "rounded-lg text-xs font-semibold py-2 px-3 transition-colors cursor-pointer",
                isTV
                  ? "bg-brand-soft text-brand"
                  : "text-muted-fg hover:text-text",
              )}
            >
              TV Shows
            </button>
            <button
              type="button"
              onClick={() => selectTab(BROWSE_TAB.MOVIES)}
              aria-pressed={isMovies}
              className={cn(
                "rounded-lg text-xs font-semibold py-2 px-3 transition-colors cursor-pointer",
                isMovies
                  ? "bg-brand-soft text-brand"
                  : "text-muted-fg hover:text-text",
              )}
            >
              Movies
            </button>
            <button
              type="button"
              onClick={() => selectTab(BROWSE_TAB.SEASONS)}
              aria-pressed={isSeasons}
              className={cn(
                "rounded-lg text-xs font-semibold py-2 px-3 transition-colors cursor-pointer",
                isSeasons
                  ? "bg-brand-soft text-brand"
                  : "text-muted-fg hover:text-text",
              )}
            >
              Seasons
            </button>
          </div>

          <Select value={sortValue} onValueChange={setSort}>
            <SelectTrigger
              aria-label="Sort"
              className="rounded-xl bg-surface text-sm h-auto py-2 gap-1 w-40"
            >
              <span className="text-xs text-muted-dim shrink-0">Sort</span>
              <span className="text-muted-dim mx-px">·</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sortOptions.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {isMovies ? (
            <FilterSelect
              label="State"
              value={movieState}
              options={STATE_OPTIONS}
              onChange={setMovieState}
              className="min-w-40"
            />
          ) : (
            <FilterSelect
              label="Status"
              value={progress}
              options={[...PROGRESS_OPTIONS]}
              onChange={setProgress}
              className="min-w-44"
            />
          )}

          <div className="flex-1 relative max-w-xs">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-dim pointer-events-none"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isTV || isSeasons ? "Search TV shows…" : "Search movies…"
              }
              aria-label={isMovies ? "Search movies" : "Search TV shows"}
              className="rounded-xl pl-8 text-sm"
            />
          </div>

          <div className="inline-flex bg-surface border border-line rounded-xl p-1 gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setView(VIEW_MODE.GRID)}
              className={cn(
                "rounded-lg p-2 transition-colors cursor-pointer",
                !isList
                  ? "bg-brand-soft text-brand"
                  : "text-muted-fg hover:text-text",
              )}
              aria-label="Grid view"
              aria-pressed={!isList}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="w-3.5 h-3.5"
              >
                <rect x="3" y="3" width="7" height="7" />
                <rect x="14" y="3" width="7" height="7" />
                <rect x="3" y="14" width="7" height="7" />
                <rect x="14" y="14" width="7" height="7" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => setView(VIEW_MODE.LIST)}
              className={cn(
                "rounded-lg p-2 transition-colors cursor-pointer",
                isList
                  ? "bg-brand-soft text-brand"
                  : "text-muted-fg hover:text-text",
              )}
              aria-label="List view"
              aria-pressed={isList}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="w-3.5 h-3.5"
              >
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <circle cx="3" cy="6" r="1" fill="currentColor" stroke="none" />
                <circle
                  cx="3"
                  cy="12"
                  r="1"
                  fill="currentColor"
                  stroke="none"
                />
                <circle
                  cx="3"
                  cy="18"
                  r="1"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-4 pt-4 pb-6 sm:px-7">
        {isSeasons ? (
          <SeasonsContent
            search={committedSearch}
            sort={seasonSort}
            progress={progress}
            view={view}
          />
        ) : isTV ? (
          <TVContent
            search={committedSearch}
            sort={tvSort}
            progress={progress}
            view={view}
          />
        ) : (
          <MoviesContent
            search={committedSearch}
            sort={movieSort}
            state={movieState}
            view={view}
          />
        )}
      </div>
    </div>
  );
}

function BrowseSkeleton() {
  return (
    <div className="flex flex-col min-w-0 h-screen overflow-hidden max-sm:h-full">
      <div className="px-4 py-3.5 border-b border-line sm:px-7 sm:py-4">
        <Skeleton className="h-7 w-28 mb-2" />
        <Skeleton className="h-3 w-48" />
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<BrowseSkeleton />}>
      <BrowsePage />
    </Suspense>
  );
}
