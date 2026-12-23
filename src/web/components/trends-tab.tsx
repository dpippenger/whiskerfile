import { useMemo, useState } from "react";
import type { Measurement } from "../../server/db/schema";
import type { LabReportWithResults } from "../../server/routes/labs";
import { ANALYTE_CATEGORIES, CATEGORY_LABEL, flagResult, type AnalyteCategory } from "../../shared/labs";
import { fromGrams, type Units } from "../../shared/records";
import { formatDate } from "../../shared/dates";
import { changeSince, dateToUtc, formatChange, type LabSeries, type ZoomWindow } from "../../shared/series";
import { cn } from "../lib/utils";
import { ChartHeading, ChartLegend, KeyGlyph, LegendItem, PeriodPicker } from "./charts/chart-parts";
import { EChart, type ChartSync } from "./charts/echart";
import { labMetrics, LabPlot } from "./charts/lab-plot";
import { timePadding, weightTrendOption } from "../../shared/trend-options";
import { Card } from "./ui/card";

type Metric = { key: string; label: string; code?: string; category?: AnalyteCategory };

const WEIGHT = "weight";

/** Weight, plus up to three tests the latest report flagged (or its first three with a number). */
function defaultSelection(reports: LabReportWithResults[], hasWeight: boolean): string[] {
  const latest = reports[0];
  const flagged = (latest?.results ?? []).filter((r) => {
    const flag = flagResult(r);
    return r.value != null && (flag === "high" || flag === "low");
  });
  const picks = (flagged.length ? flagged : (latest?.results ?? []).filter((r) => r.value != null))
    .slice(0, 3)
    .map((r) => `a${r.analyteId}`);
  return [...(hasWeight ? [WEIGHT] : []), ...picks];
}

const twoDecimals = (value: number) => value.toFixed(2);

/** "+0.2 since Mar 4, 2026", or the latest reading's own date when there is no change to show. */
function latestNote(points: Parameters<typeof changeSince>[0], format?: (value: number) => string): string {
  const since = changeSince(points, points.length - 1);
  return since
    ? `${formatChange(since.change, format)} since ${formatDate(since.date)}`
    : `on ${formatDate(points.at(-1)!.date)}`;
}

function MetricChip({
  metric,
  flag,
  selected,
  onToggle,
}: {
  metric: Metric;
  /** The latest result's flag, marked so out-of-range tests are easy to pick. */
  flag?: "high" | "low" | undefined;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onToggle}
      className={cn(
        "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-strong px-3 text-xs text-foreground-secondary transition hover:bg-white/5 md:min-h-7",
        selected && "border-primary/60 bg-primary/10 text-foreground",
      )}
    >
      {metric.code && <span className="font-mono">{metric.code}</span>}
      {metric.label !== metric.code && (
        <span className={cn(metric.code && "text-muted-foreground")}>{metric.label}</span>
      )}
      {flag && (
        <span className="-mx-1">
          <KeyGlyph kind={flag} color="" />
          <span className="sr-only">, latest {flag}</span>
        </span>
      )}
    </button>
  );
}

type Shared = {
  color: string;
  /** The dates every chart covers, so the same day sits at the same place in each. */
  span: { min?: number; max?: number };
  zoom: ZoomWindow | null;
  onZoom: (zoom: ZoomWindow | null) => void;
  active: ChartSync["active"];
  onActive: ChartSync["onActive"];
};

const CHART_SIZE = "h-60 w-full md:h-72";

function WeightChart({
  weights,
  units,
  color,
  span,
  zoom,
  onZoom,
  active,
  onActive,
}: Shared & { weights: Measurement[]; units: Units }) {
  // Built once: a new option would redraw the chart.
  const points = useMemo(
    () => weights.map((w) => ({ date: w.date, value: fromGrams(w.value, units.weight) })),
    [weights, units.weight],
  );
  const xs = useMemo(() => points.map((p) => dateToUtc(p.date)), [points]);
  const option = useMemo(
    () => weightTrendOption(points, { color, unit: units.weight, format: twoDecimals, span }),
    [points, units.weight, color, span],
  );
  return (
    <Card className="space-y-2">
      <ChartHeading
        title="Weight"
        value={twoDecimals(points.at(-1)!.value)}
        unit={units.weight}
        note={latestNote(points, twoDecimals)}
      />
      <ChartLegend>
        <LegendItem kind="line" color={color}>
          Weigh-in
        </LegendItem>
      </ChartLegend>
      <EChart
        option={option}
        label="Weight over time"
        className={CHART_SIZE}
        zoom={zoom}
        onZoom={onZoom}
        sync={{ xs, active, onActive }}
      />
    </Card>
  );
}

function LabChart({ petId, metric, series, ...shared }: Shared & { petId: number; metric: Metric; series: LabSeries }) {
  const latest = series.points.at(-1)!;
  return (
    <Card className="space-y-2">
      <ChartHeading
        title={metric.label}
        code={metric.code}
        value={latest.valueText}
        unit={series.unit}
        flag={latest.flag}
        note={latestNote(series.points)}
      />
      <LabPlot {...shared} petId={petId} name={metric.label} series={series} className={CHART_SIZE} />
    </Card>
  );
}

/**
 * Charts of a pet's weight and lab results over time, one per chosen metric.
 * They share one span of dates, one zoom and one crosshair, so they read as
 * one record: pointing at a visit in one shows that day's readings in all.
 */
export function TrendsTab({
  petId,
  reports,
  weights,
  units,
  color,
}: {
  petId: number;
  reports: LabReportWithResults[];
  weights: Measurement[];
  units: Units;
  color: string;
}) {
  const labs = useMemo(() => labMetrics(reports), [reports]);
  const [selected, setSelected] = useState(() => defaultSelection(reports, weights.length > 0));
  const toggle = (key: string) => setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key]));
  const [zoom, setZoom] = useState<ZoomWindow | null>(null);
  const [active, setActive] = useState<number | null>(null);

  // Every reading's date, chosen or not, so picking a chart never moves the others.
  const xs = useMemo(
    () => [
      ...weights.map((w) => dateToUtc(w.date)),
      ...labs.flatMap((l) => l.series.points.map((p) => dateToUtc(p.date))),
    ],
    [weights, labs],
  );
  const span = useMemo(() => timePadding(xs), [xs]);

  if (xs.length === 0) {
    return (
      <Card className="py-12 text-center text-muted-foreground">
        Nothing to chart yet. Weights and lab results with numbers appear here.
      </Card>
    );
  }

  const showWeight = weights.length > 0 && selected.includes(WEIGHT);
  const shownLabs = labs.filter((l) => selected.includes(l.metric.key));
  const shared = { color, span, zoom, onZoom: setZoom, active, onActive: setActive };
  const groups = [
    ...(weights.length > 0
      ? [{ name: "Body", metrics: [{ metric: { key: WEIGHT, label: "Weight" } as Metric, flag: undefined }] }]
      : []),
    ...ANALYTE_CATEGORIES.map((category) => ({
      name: CATEGORY_LABEL[category],
      metrics: labs
        .filter((l) => l.metric.category === category)
        .map((l) => {
          const flag = l.series.points.at(-1)?.flag;
          return { metric: l.metric as Metric, flag: flag === "high" || flag === "low" ? flag : undefined };
        }),
    })).filter((g) => g.metrics.length > 0),
  ];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @7xl/main:grid-cols-[18rem_minmax(0,1fr)] @7xl/main:items-start">
      <Card className="space-y-3 @7xl/main:sticky @7xl/main:top-4">
        <h2 className="text-sm font-semibold text-foreground-secondary">Show</h2>
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          {groups.map((group) => (
            <div key={group.name} className="space-y-1.5">
              <h3 className="text-xs text-muted-foreground">{group.name}</h3>
              <div className="flex flex-wrap gap-1.5">
                {group.metrics.map(({ metric, flag }) => (
                  <MetricChip
                    key={metric.key}
                    metric={metric}
                    flag={flag}
                    selected={selected.includes(metric.key)}
                    onToggle={() => toggle(metric.key)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </Card>

      <div className="space-y-4">
        {!showWeight && shownLabs.length === 0 ? (
          <Card className="py-12 text-center text-muted-foreground">Choose what to chart.</Card>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <PeriodPicker xs={xs} zoom={zoom} onZoom={setZoom} />
            {shownLabs.length > 0 && (
              <p className="hidden text-xs text-muted-foreground [@media(hover:hover)]:block">
                Click a lab result to open its report.
              </p>
            )}
          </div>
        )}
        {showWeight && <WeightChart {...shared} weights={weights} units={units} />}
        {shownLabs.map((lab) => (
          <LabChart key={lab.metric.key} {...shared} petId={petId} metric={lab.metric} series={lab.series} />
        ))}
      </div>
    </div>
  );
}
