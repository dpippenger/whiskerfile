import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import type { LabReportWithResults } from "../../../server/routes/labs";
import { formatRange } from "../../../shared/labs";
import { dateToUtc, labSeries, type LabSeries, type ZoomWindow } from "../../../shared/series";
import { labTrendOption } from "../../../shared/trend-options";
import { cn } from "../../lib/utils";
import { ChartLegend, KeyGlyph, LegendItem } from "./chart-parts";
import { EChart, type ChartSync } from "./echart";

/** Every test with at least one numeric result, with its results across reports. */
export function labMetrics(reports: LabReportWithResults[]) {
  const ids = new Set(reports.flatMap((r) => r.results.filter((x) => x.value != null).map((x) => x.analyteId)));
  return [...ids]
    .map((analyteId) => {
      const rows = reports.flatMap((report) =>
        report.results
          .filter((x) => x.analyteId === analyteId)
          .map((x) => ({ ...x, date: report.date, order: report.id })),
      );
      const first = rows[0]!;
      return {
        analyteId,
        metric: { key: `a${analyteId}`, label: first.name, code: first.code, category: first.category },
        series: labSeries(rows),
        sortOrder: first.sortOrder,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/** One test's results over time with its legend. Clicking a result opens the report it is from. */
export function LabPlot({
  petId,
  name,
  series,
  color,
  span,
  zoom,
  onZoom,
  active = null,
  onActive,
  className,
}: {
  petId: number;
  name: string;
  series: LabSeries;
  color: string;
  /** The dates to cover, when the page's charts share them; otherwise the results' own. */
  span?: { min?: number; max?: number };
  zoom: ZoomWindow | null;
  onZoom: (zoom: ZoomWindow | null) => void;
  active?: ChartSync["active"];
  /** Given when the page's charts share a crosshair. */
  onActive?: ChartSync["onActive"];
  className: string;
}) {
  const [, navigate] = useLocation();
  const [ranges, setRanges] = useState(true);
  const { points, unit } = series;
  const xs = useMemo(() => points.map((p) => dateToUtc(p.date)), [points]);
  // Built once: a new option would redraw the chart.
  const option = useMemo(
    () => labTrendOption(points, { color, unit, name, ranges, ...(span && { span }) }),
    [points, unit, name, color, span, ranges],
  );
  const flags = new Set(points.map((p) => p.flag));
  const latestRange = points.findLast((p) => p.refLow != null || p.refHigh != null);
  const left = [
    series.otherUnits && `${series.otherUnits} in another unit`,
    series.unread && `${series.unread} without a number`,
  ].filter(Boolean);
  return (
    <div className="space-y-2">
      <ChartLegend>
        <LegendItem kind="line" color={color}>
          Result
        </LegendItem>
        {flags.has("high") && (
          <LegendItem kind="high" color={color}>
            High
          </LegendItem>
        )}
        {flags.has("low") && (
          <LegendItem kind="low" color={color}>
            Low
          </LegendItem>
        )}
        {points.some((p) => p.comparator) && (
          <LegendItem kind="limit" color={color}>
            Given as a limit, such as &lt;0.5
          </LegendItem>
        )}
        {latestRange && (
          <li>
            <button
              type="button"
              aria-pressed={ranges}
              title={ranges ? "Hide the reference range" : "Show the reference range"}
              onClick={() => setRanges((on) => !on)}
              className={cn(
                "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-strong px-2.5 transition hover:bg-white/5 md:min-h-7",
                !ranges && "text-muted-foreground line-through opacity-60",
              )}
            >
              <KeyGlyph
                kind={latestRange.refLow != null && latestRange.refHigh != null ? "range" : "bound"}
                color={color}
              />
              Reference range {formatRange(latestRange.refLow, latestRange.refHigh)}
            </button>
          </li>
        )}
      </ChartLegend>
      <EChart
        option={option}
        label={`${name} over time`}
        className={className}
        zoom={zoom}
        onZoom={onZoom}
        sync={onActive && { xs, active, onActive }}
        onPointClick={(i) => navigate(`/pets/${petId}/labs/${points[i]!.order}`)}
      />
      {left.length > 0 && <p className="text-xs text-muted-foreground">Not shown: {left.join(", ")}.</p>}
    </div>
  );
}
