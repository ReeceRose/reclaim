"use client";

import { useState } from "react";
import { formatBytes, formatDayFull, formatDayLabel } from "@/lib/format";
import type { SeriesPoint } from "@/lib/savings-series";

export function SavingsChart({ series }: { series: SeriesPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);

  const W = 760;
  const H = 200;
  const padBottom = 24;
  const padTop = 10;
  const plotH = H - padBottom - padTop;

  const max = Math.max(...series.map((p) => p.cumulative), 1);
  const x = (i: number) =>
    series.length <= 1 ? 0 : (i / (series.length - 1)) * W;
  const y = (v: number) => padTop + plotH - (v / max) * plotH;

  const line = series
    .map(
      (p, i) =>
        `${i === 0 ? "M" : "L"}${x(i).toFixed(2)},${y(p.cumulative).toFixed(2)}`,
    )
    .join(" ");
  const area = `${line} L${W},${padTop + plotH} L0,${padTop + plotH} Z`;

  const gridValues = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const labelStep = Math.max(1, Math.floor(series.length / 6));
  const active = hover != null ? series[hover] : null;

  return (
    <div className="relative">
      <div className="flex justify-between text-2xs text-muted-dim mb-1.5 tnum">
        <span>{series.length > 0 ? formatDayFull(series[0].day) : ""}</span>
        <span>
          {series.length > 0
            ? formatDayFull(series[series.length - 1].day)
            : ""}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block overflow-visible"
        role="img"
        aria-label="Cumulative storage reclaimed over time"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0 || series.length === 0) return;
          const rel = (e.clientX - rect.left) / rect.width;
          const idx = Math.round(rel * (series.length - 1));
          setHover(Math.min(series.length - 1, Math.max(0, idx)));
        }}
      >
        <defs>
          <linearGradient id="savings-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {gridValues.map((v) => (
          <g key={v}>
            <line
              x1="0"
              x2={W}
              y1={y(v).toFixed(2)}
              y2={y(v).toFixed(2)}
              stroke="var(--line-soft)"
              strokeWidth="1"
            />
            <text
              x="4"
              y={(y(v) - 4).toFixed(2)}
              fill="var(--muted-dim)"
              fontSize="10"
            >
              {formatBytes(v)}
            </text>
          </g>
        ))}

        <path d={area} fill="url(#savings-fill)" />
        <path
          d={line}
          fill="none"
          stroke="var(--brand)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          style={{ filter: "drop-shadow(0 0 6px var(--brand-soft))" }}
        />

        {series.map((p, i) =>
          i % labelStep === 0 || i === series.length - 1 ? (
            <text
              key={p.day}
              x={x(i).toFixed(2)}
              y={H - 6}
              fill="var(--muted-dim)"
              fontSize="10"
              textAnchor={
                i === 0 ? "start" : i === series.length - 1 ? "end" : "middle"
              }
            >
              {formatDayLabel(p.day)}
            </text>
          ) : null,
        )}

        {active && hover != null && (
          <g>
            <line
              x1={x(hover).toFixed(2)}
              x2={x(hover).toFixed(2)}
              y1={padTop}
              y2={padTop + plotH}
              stroke="var(--brand)"
              strokeWidth="1"
              strokeDasharray="3 3"
              opacity="0.7"
            />
            <circle
              cx={x(hover).toFixed(2)}
              cy={y(active.cumulative).toFixed(2)}
              r="3.5"
              fill="var(--brand)"
              stroke="var(--surface)"
              strokeWidth="1.5"
            />
          </g>
        )}
      </svg>

      <div className="h-9 mt-1">
        {active ? (
          <div className="text-xs text-muted-fg tnum">
            <b className="text-text font-semibold">
              {formatDayFull(active.day)}
            </b>{" "}
            · total {formatBytes(active.cumulative)}
            {active.encoded > 0 && (
              <span className="text-brand">
                {" "}
                · +{formatBytes(active.encoded)} encoded
              </span>
            )}
            {active.replaced !== 0 && (
              <span
                className={active.replaced > 0 ? "text-green" : "text-gold"}
              >
                {" "}
                · {active.replaced > 0 ? "+" : "−"}
                {formatBytes(Math.abs(active.replaced))} replaced
              </span>
            )}
          </div>
        ) : (
          <div className="text-xs text-muted-dim">
            Hover the chart for a daily breakdown.
          </div>
        )}
      </div>
    </div>
  );
}
