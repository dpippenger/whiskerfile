import type { ReactNode } from "react";
import type { Flag } from "../../../shared/labs";
import { chartPeriods, type ZoomWindow } from "../../../shared/series";
import { CHART_THEME } from "../../../shared/trend-options";
import { cn } from "../../lib/utils";

/** What a legend entry stands for, drawn the way the chart draws it. */
export type ChartKey = "line" | "high" | "low" | "limit" | "range" | "bound";

export function KeyGlyph({ kind, color }: { kind: ChartKey; color: string }) {
  return (
    <svg viewBox="0 0 20 12" className="h-3 w-5 shrink-0" aria-hidden>
      {kind === "line" && (
        <>
          <line x1="1" y1="6" x2="19" y2="6" stroke={color} strokeWidth="2" strokeLinecap="round" />
          <circle cx="10" cy="6" r="4" fill={color} />
        </>
      )}
      {kind === "high" && <path d="M10 1.5 15 10.5H5Z" fill={CHART_THEME.flag.high} />}
      {kind === "low" && <path d="M10 10.5 15 1.5H5Z" fill={CHART_THEME.flag.low} />}
      {kind === "limit" && <circle cx="10" cy="6" r="4" fill="none" stroke={color} strokeWidth="2" />}
      {kind === "range" && <rect x="1" y="1.5" width="18" height="9" fill={CHART_THEME.band} />}
      {kind === "range" && <path d="M1 1.5H19M1 10.5H19" stroke={CHART_THEME.limit} strokeDasharray="4 3" />}
      {kind === "bound" && <path d="M1 6H19" stroke={CHART_THEME.limit} strokeWidth="1.5" strokeDasharray="4 3" />}
    </svg>
  );
}

/** The row under a chart's heading that says what each mark means. */
export function ChartLegend({ children }: { children: ReactNode }) {
  return (
    <ul aria-label="Legend" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-foreground-secondary">
      {children}
    </ul>
  );
}

export function LegendItem({ kind, color, children }: { kind: ChartKey; color: string; children: ReactNode }) {
  return (
    <li className="inline-flex min-h-7 items-center gap-1.5">
      <KeyGlyph kind={kind} color={color} />
      {children}
    </li>
  );
}

/** Buttons that zoom every chart on the page to its latest months or years; nothing when the history is short. */
export function PeriodPicker({
  xs,
  zoom,
  onZoom,
}: {
  xs: number[];
  zoom: ZoomWindow | null;
  onZoom: (zoom: ZoomWindow | null) => void;
}) {
  const periods = chartPeriods(xs);
  if (periods.length === 0) return null;
  const choices = [...periods, { label: "All", name: "All readings", window: null }];
  return (
    <div role="group" aria-label="Period" className="inline-flex gap-1 rounded-lg bg-background-secondary p-1">
      {choices.map(({ label, name, window }) => {
        const on = window ? zoom?.[0] === window[0] && zoom[1] === window[1] : zoom === null;
        return (
          <button
            key={label}
            type="button"
            aria-label={name}
            aria-pressed={on}
            onClick={() => onZoom(window)}
            className={cn(
              "min-h-9 min-w-10 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition hover:text-foreground md:min-h-7",
              on && "bg-elevated text-foreground shadow-sm",
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** A chart's name and its latest reading, with the change since the one before. */
export function ChartHeading({
  title,
  code,
  value,
  unit,
  flag = null,
  note,
}: {
  title: string;
  code?: string;
  value: string;
  unit: string | null;
  flag?: Flag | null;
  /** Such as "+0.2 since Mar 4, 2026". */
  note: string;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <h3 className="font-semibold">
        {title}
        {code && code !== title && <span className="ml-1.5 font-mono font-normal text-muted-foreground">{code}</span>}
      </h3>
      <p className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-xl font-semibold">{value}</span>
        {unit && <span className="text-muted-foreground">{unit}</span>}
        {(flag === "high" || flag === "low") && (
          <span className="inline-flex items-center gap-0.5 self-center rounded-full border border-border-strong py-0.5 pr-2 pl-1 text-xs">
            <KeyGlyph kind={flag} color="" />
            {flag === "high" ? "High" : "Low"}
          </span>
        )}
        <span className="text-xs text-muted-foreground">{note}</span>
      </p>
    </div>
  );
}
