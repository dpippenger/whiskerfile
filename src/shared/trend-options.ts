import { formatDate } from "./dates";
import { formatRange, type Flag } from "./labs";
import { changeSince, dateToUtc, formatChange, rangeBand, utcToDate, type LabPoint, type ZoomWindow } from "./series";

// Chart options are built here as plain data, so they can be tested without a
// browser. On screen they follow the app's dark theme (see src/web/index.css);
// in a printed report they are drawn for paper.

export const CHART_THEME = {
  text: "#aaaabd",
  strong: "#f7f8f8",
  /** What the chart sits on: rings points, and fills hollow ones. */
  surface: "#1b1b27",
  grid: "rgba(255, 255, 255, 0.06)",
  tooltipBg: "#272736",
  tooltipBorder: "rgba(255, 255, 255, 0.16)",
  band: "rgba(74, 222, 128, 0.1)",
  limit: "rgba(74, 222, 128, 0.5)",
  flag: { high: "#fb7185", low: "#fbbf24", normal: "#4ade80" } as Record<Flag, string>,
  /** Tooltips, animation and zoom. */
  interactive: true,
};

/** For paper: darker text and flags, a visible grid and band, and nothing to hover or drag. */
export const PRINT_THEME: typeof CHART_THEME = {
  text: "#4b5563",
  strong: "#111827",
  surface: "#ffffff",
  grid: "rgba(0, 0, 0, 0.12)",
  tooltipBg: "#ffffff",
  tooltipBorder: "rgba(0, 0, 0, 0.12)",
  band: "rgba(22, 163, 74, 0.12)",
  limit: "rgba(22, 163, 74, 0.6)",
  flag: { high: "#dc2626", low: "#d97706", normal: "#16a34a" },
  interactive: false,
};

export type ChartTheme = typeof CHART_THEME;

/** Escapes text for the tooltip, which ECharts renders as HTML. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const DAY = 86_400_000;

/**
 * Bounds for a time axis, a little wider than its points so none sits on the
 * edge. It spans at least a few weeks: with every point on one day, ECharts
 * would zoom to hours and repeat that day's date across the axis.
 */
export function timePadding(xs: number[]): { min?: number; max?: number } {
  if (xs.length === 0) return {};
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const pad = hi - lo < DAY ? 30 * DAY : (hi - lo) * 0.03;
  return { min: lo - pad, max: hi + pad };
}

type PlottedSeries = { stack?: string; step?: string; data: { value: number[] }[] | (number | null)[][] };

/**
 * Round bounds and steps for the y axis that fit what a zoomed chart shows, so a line
 * flat against years of history opens up over a few months. Lines running out
 * of view count at the height they leave it. Null when nothing is in view.
 */
export function visibleY(
  series: PlottedSeries[],
  [from, to]: ZoomWindow,
): { min: number; max: number; interval: number } | null {
  const ys: number[] = [];
  for (const s of series) {
    // The band's series hold heights to stack, and the limits' lines already cover it.
    if (s.stack) continue;
    const points = s.data.map((d) => (Array.isArray(d) ? d : d.value));
    for (const [i, [x, y]] of points.entries()) {
      if (x == null || y == null) continue;
      if (x >= from && x <= to) ys.push(y);
      const [nextX, nextY] = points[i + 1] ?? [];
      if (nextX == null || nextY == null || nextX < from || x > to) continue;
      // The stretch to the next point is at least partly in view.
      if (s.step) {
        // A stepped limit holds until midway to the next result.
        const middle = (x + nextX) / 2;
        if (from <= middle) ys.push(y);
        if (to >= middle) ys.push(nextY);
      } else {
        for (const edge of [from, to]) {
          if (x < edge && edge < nextX) ys.push(y + ((nextY - y) * (edge - x)) / (nextX - x));
        }
      }
    }
  }
  if (ys.length === 0) return null;
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  // About four steps of 1, 2 or 5 times a power of ten.
  const rough = (hi - lo || Math.abs(hi) * 0.1 || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((m) => m * power >= rough)! * power;
  const round = (n: number) => Number((n * step).toPrecision(12));
  const min = Math.floor(lo / step + 1e-9);
  const max = Math.ceil(hi / step - 1e-9);
  return { min: round(min === max ? min - 1 : min), max: round(min === max ? max + 1 : max), interval: step };
}

/** One point under the crosshair, as ECharts hands it to a tooltip formatter. */
type Hovered = { seriesId?: string; dataIndex: number; axisValue?: number | string };

const muted = (text: string, theme: ChartTheme) => `<div style="color:${theme.text}">${escapeHtml(text)}</div>`;

/** A tooltip for a chart of one series: the point's own text, and the change since the one before. */
const pointTooltip = (tip: (index: number) => string) => (hovered: Hovered[]) =>
  hovered
    .filter((h) => h.seriesId === "values")
    .map((h) => tip(h.dataIndex))
    .join('<div style="height:8px"></div>');

const base = (
  opts: { zoomBar: boolean; xs: number[]; span?: { min?: number; max?: number } | undefined; color: string },
  tooltip: (hovered: Hovered[]) => string,
  theme: ChartTheme,
) => {
  const zoomBar = opts.zoomBar && theme.interactive;
  return {
    // Dates are midnight UTC; showing them in UTC keeps each point on its own day.
    useUTC: true,
    animation: theme.interactive,
    animationDuration: 500,
    textStyle: { fontFamily: "Inter Variable, system-ui, sans-serif", color: theme.text },
    grid: { top: 12, right: 12, bottom: zoomBar ? 36 : theme.interactive ? 4 : 24, left: 8, containLabel: true },
    xAxis: {
      type: "time",
      ...(opts.span ?? timePadding(opts.xs)),
      axisLine: { lineStyle: { color: theme.grid } },
      axisTick: { show: false },
      axisLabel: {
        color: theme.text,
        fontSize: 11,
        hideOverlap: true,
        // Name the month on day ticks, so a short span doesn't read as bare numbers.
        formatter: { year: "{yyyy}", month: "{MMM}", day: "{MMM} {d}", hour: "{MMM} {d}", minute: "{MMM} {d}" },
      },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      scale: true,
      splitNumber: 4,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: theme.text, fontSize: 11 },
      splitLine: { lineStyle: { color: theme.grid } },
    },
    // The crosshair finds the nearest reading from anywhere on the chart, so
    // nobody has to land on a point.
    tooltip: {
      show: theme.interactive,
      trigger: "axis",
      axisPointer: { type: "line", snap: true, lineStyle: { color: theme.text, type: "solid", width: 1 } },
      backgroundColor: theme.tooltipBg,
      borderColor: theme.tooltipBorder,
      borderRadius: 8,
      textStyle: { color: theme.strong, fontSize: 12 },
      confine: true,
      formatter: tooltip,
    },
    // Every screen chart can be zoomed by the page's period buttons; long ones also show a slider.
    // A slider rather than drag-to-zoom, so a swipe over the chart still scrolls the page on a phone.
    // Printed charts leave it out entirely, so the server needn't load the zoom component.
    ...(theme.interactive && {
      dataZoom: [
        {
          type: "slider",
          show: zoomBar,
          height: 20,
          bottom: 8,
          filterMode: "none",
          showDetail: false,
          borderColor: "transparent",
          backgroundColor: theme.grid,
          fillerColor: `${opts.color}26`,
          dataBackground: { lineStyle: { color: theme.text, opacity: 0.4 }, areaStyle: { opacity: 0 } },
          selectedDataBackground: { lineStyle: { color: opts.color }, areaStyle: { opacity: 0 } },
          handleStyle: { color: theme.strong, borderColor: theme.surface },
          moveHandleSize: 0,
        },
      ],
    }),
  };
};

/** Enough points that a zoom slider helps. */
const ZOOM_FROM = 8;
/** Enough points that full-size ones would hide the line. */
const DENSE_FROM = 20;

/**
 * How a point is drawn: a disc in the line's colour, or a triangle in the
 * flag's colour pointing up for high and down for low, so a flag never rests on
 * colour alone. A "<" or ">" result is hollow. The surface-coloured ring keeps
 * points apart from the line. On a dense line, points with nothing to say
 * shrink to dots.
 */
function mark(color: string, point: { flag?: Flag | null; limit?: boolean; dense: boolean }, theme: ChartTheme) {
  const { flag, limit } = point;
  const flagged = flag === "high" || flag === "low";
  if (point.dense && !flagged && !limit) {
    return { symbol: "circle", symbolRotate: 0, symbolSize: 4, itemStyle: { color, borderWidth: 0 } };
  }
  const ink = flagged ? theme.flag[flag] : color;
  return {
    symbol: flagged ? "triangle" : "circle",
    symbolRotate: flag === "low" ? 180 : 0,
    symbolSize: (theme.interactive ? 10 : 7) + (flagged ? 2 : 0),
    itemStyle: limit
      ? { color: theme.surface, borderColor: ink, borderWidth: 2 }
      : { color: ink, borderColor: theme.surface, borderWidth: theme.interactive ? 2 : 1 },
  };
}

/** The line through a chart's readings. It comes first, so its points are always series 0. */
const line = (color: string, dense: boolean) => ({
  type: "line",
  z: 3,
  lineStyle: { color, width: 2, cap: "round", join: "round" },
  itemStyle: { color },
  emphasis: { scale: dense ? 2.5 : 1.5, lineStyle: { width: 2 } },
});

/**
 * One test's results over time: a line in the pet's colour with flagged points
 * marked, over each result's own printed range. Every printed limit is a dashed
 * line, and a two-sided range is shaded between them.
 */
export function labTrendOption(
  points: LabPoint[],
  opts: {
    color: string;
    unit: string | null;
    name: string;
    /** Bounds shared with a page's other charts, so their dates line up. */
    span?: { min?: number; max?: number };
    /** False leaves the ranges out, so the axis fits the results alone. */
    ranges?: boolean;
  },
  theme: ChartTheme = CHART_THEME,
) {
  const band = opts.ranges === false ? [] : rangeBand(points);
  // With step "middle" each stretch splits at the midpoint between results, so
  // every result — including the latest — sits over the range printed on its
  // own report. The band is stretched half a gap past each end (30 days when
  // there is no gap, within timePadding's span), so the outer results' ranges
  // have width and a single result still shows its range.
  const gap = (i: number) => (band.length > 1 ? band[i + 1]!.x - band[i]!.x : 0);
  const extended =
    band.length === 0
      ? []
      : [
          { ...band[0]!, x: band[0]!.x - (gap(0) / 2 || 30 * DAY) },
          ...band,
          { ...band.at(-1)!, x: band.at(-1)!.x + (gap(band.length - 2) / 2 || 30 * DAY) },
        ];
  const backdrop = {
    type: "line",
    step: "middle",
    silent: true,
    symbol: "none",
    connectNulls: false,
    // Not something to point at: the crosshair only looks for results.
    tooltip: { show: false },
  };
  // Stack whatever the signs: a range like -2 to 2 has a negative base.
  const stacked = { ...backdrop, stack: "range", stackStrategy: "all", lineStyle: { opacity: 0 } };
  const limit = { ...backdrop, lineStyle: { color: theme.limit, width: 1, type: [6, 4] } };

  const tip = (i: number) => {
    const p = points[i]!;
    const range = formatRange(p.refLow, p.refHigh);
    const flag =
      p.flag === "high" || p.flag === "low"
        ? ` <span style="color:${theme.flag[p.flag]}">${p.flag === "high" ? "▲" : "▼"}</span> ${p.flag === "high" ? "High" : "Low"}`
        : "";
    const since = changeSince(points, i);
    return [
      muted(formatDate(p.date), theme),
      `<div><b style="font-size:14px">${escapeHtml(p.valueText)}</b>${opts.unit ? ` ${escapeHtml(opts.unit)}` : ""}${flag}</div>`,
      range ? muted(`Range ${range}`, theme) : "",
      since ? muted(`${formatChange(since.change)} since ${formatDate(since.date)}`, theme) : "",
    ].join("");
  };

  return {
    ...base(
      {
        zoomBar: points.length >= ZOOM_FROM,
        xs: points.map((p) => dateToUtc(p.date)),
        span: opts.span,
        color: opts.color,
      },
      pointTooltip(tip),
      theme,
    ),
    series: [
      {
        id: "values",
        name: opts.name,
        ...line(opts.color, points.length >= DENSE_FROM),
        data: points.map((p) => ({
          value: [dateToUtc(p.date), p.value],
          ...mark(opts.color, { flag: p.flag, limit: p.comparator != null, dense: points.length >= DENSE_FROM }, theme),
        })),
      },
      { id: "range-low", ...stacked, data: extended.map((b) => [b.x, b.low]) },
      {
        id: "range",
        ...stacked,
        areaStyle: { color: theme.band },
        data: extended.map((b) => [b.x, b.height]),
      },
      { id: "limit-low", ...limit, data: extended.map((b) => [b.x, b.refLow]) },
      { id: "limit-high", ...limit, data: extended.map((b) => [b.x, b.refHigh]) },
    ],
  };
}

/** Weights over time in the reader's unit. */
export function weightTrendOption(
  points: { date: string; value: number }[],
  opts: {
    color: string;
    unit: string;
    format: (value: number) => string;
    span?: { min?: number; max?: number };
  },
  theme: ChartTheme = CHART_THEME,
) {
  const tip = (i: number) => {
    const p = points[i]!;
    const since = changeSince(points, i);
    return [
      muted(formatDate(p.date), theme),
      `<div><b style="font-size:14px">${escapeHtml(opts.format(p.value))}</b> ${escapeHtml(opts.unit)}</div>`,
      since ? muted(`${formatChange(since.change, opts.format)} since ${formatDate(since.date)}`, theme) : "",
    ].join("");
  };
  return {
    ...base(
      {
        zoomBar: points.length >= ZOOM_FROM,
        xs: points.map((p) => dateToUtc(p.date)),
        span: opts.span,
        color: opts.color,
      },
      pointTooltip(tip),
      theme,
    ),
    series: [
      {
        id: "values",
        ...line(opts.color, points.length >= DENSE_FROM),
        // A wash under the line, fading out: the axis doesn't start at zero, so it is never a solid block.
        ...(theme.interactive && {
          areaStyle: {
            origin: "start",
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `${opts.color}40` },
                { offset: 1, color: `${opts.color}00` },
              ],
            },
          },
        }),
        data: points.map((p) => ({
          value: [dateToUtc(p.date), p.value],
          ...mark(opts.color, { dense: points.length >= DENSE_FROM }, theme),
        })),
      },
    ],
  };
}

/** Ages on an axis are fractions of a year; shown as "5 yr 4 mo". */
function ageLabel(years: number): string {
  const months = Math.floor(years * 12 + 1e-6);
  return `${Math.floor(months / 12)} yr ${months % 12} mo`;
}

/**
 * One line per pet in its own colour, against dates or ages; the page's legend
 * says which colour is which. No range band: ranges differ per pet. The tooltip
 * lists every pet, each with its latest reading up to the crosshair.
 */
export function compareOption(
  pets: {
    id: number;
    name: string;
    color: string;
    points: { x: number; value: number; label: string; date: string; limit: boolean }[];
  }[],
  opts: { axis: "date" | "age"; unit: string | null },
  theme: ChartTheme = CHART_THEME,
) {
  const xs = pets.flatMap((p) => p.points.map((pt) => pt.x));
  const unit = opts.unit ? ` ${escapeHtml(opts.unit)}` : "";
  const tooltip = (hovered: Hovered[]) => {
    const x = Number(hovered[0]?.axisValue);
    const rows = pets.flatMap((p) => {
      const at = p.points.findLast((pt) => pt.x <= x);
      if (!at) return [];
      const key = `<span style="display:inline-block;width:12px;height:2px;border-radius:1px;vertical-align:middle;background:${p.color}"></span>`;
      const when = at.x === x && opts.axis === "date" ? "" : ` · ${formatDate(at.date)}`;
      return [
        `<div style="margin-top:4px">${key} <b>${escapeHtml(at.label)}</b>${unit} <span style="color:${theme.text}">${escapeHtml(p.name + when)}</span></div>`,
      ];
    });
    return [muted(opts.axis === "date" ? formatDate(utcToDate(x)) : `Age ${ageLabel(x)}`, theme), ...rows].join("");
  };
  const chart = base(
    { zoomBar: pets.some((p) => p.points.length >= ZOOM_FROM), xs, color: theme.text },
    tooltip,
    theme,
  );
  return {
    ...chart,
    // Room for the age axis's name between its labels and the slider.
    grid: { ...chart.grid, bottom: chart.grid.bottom + (opts.axis === "age" ? 20 : 0) },
    xAxis:
      opts.axis === "date"
        ? chart.xAxis
        : {
            type: "value",
            name: "Age (years)",
            nameLocation: "middle",
            nameGap: 26,
            nameTextStyle: { color: theme.text, fontSize: 11 },
            scale: true,
            axisLine: { lineStyle: { color: theme.grid } },
            axisLabel: { color: theme.text, fontSize: 11 },
            splitLine: { show: false },
          },
    series: pets.map((p) => ({
      id: String(p.id),
      name: p.name,
      ...line(p.color, p.points.length >= DENSE_FROM),
      // Pointing at a pet, on its line or in the legend, fades the others.
      emphasis: { focus: "series", scale: 1.5, lineStyle: { width: 3 } },
      blur: { lineStyle: { opacity: 0.2 }, itemStyle: { opacity: 0.2 } },
      data: p.points.map((pt) => ({
        value: [pt.x, pt.value],
        // Hollow for a result given as a limit, such as <0.5, as on a pet's own charts.
        ...mark(p.color, { limit: pt.limit, dense: p.points.length >= DENSE_FROM }, theme),
      })),
    })),
  };
}
