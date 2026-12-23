import { expect, test } from "bun:test";
import { formatDate } from "./dates";
import { parseLabValue } from "./labs";
import { dateToUtc, labSeries } from "./series";
import {
  CHART_THEME,
  compareOption,
  escapeHtml,
  labTrendOption,
  PRINT_THEME,
  timePadding,
  visibleY,
  weightTrendOption,
} from "./trend-options";

type Item = {
  value: [number, number];
  symbol: string;
  symbolRotate: number;
  symbolSize: number;
  itemStyle: { color: string; borderColor?: string };
};
type Series = { id: string; data: unknown[]; stack?: string };

const series = labSeries([
  { date: "2026-05-02", order: 1, valueText: "1.9", ...parseLabValue("1.9"), unit: "mg/dL", refLow: 0.6, refHigh: 2.4 },
  {
    date: "2026-11-06",
    order: 2,
    valueText: "<0.5",
    ...parseLabValue("<0.5"),
    unit: "mg/dL",
    refLow: 0.8,
    refHigh: 2.4,
  },
  {
    date: "2026-12-01",
    order: 3,
    valueText: "2.9",
    ...parseLabValue("2.9"),
    unit: "mg/dL",
    refLow: null,
    refHigh: 2.4,
  },
]);
const option = labTrendOption(series.points, { color: "#a855f7", unit: "mg/<b>dL", name: "Creatinine" });
const byId = (id: string) => (option.series as Series[]).find((s) => s.id === id)!;

test("charts show dates in UTC on a time axis", () => {
  expect(option.useUTC).toBe(true);
  expect(option.xAxis.type).toBe("time");
});

test("results are drawn over a band of each result's own range, broken where one-sided", () => {
  const [x0, x1, x2] = [dateToUtc("2026-05-02"), dateToUtc("2026-11-06"), dateToUtc("2026-12-01")];
  // Half a gap past each end, so the first and latest results' ranges have width.
  expect(byId("range-low").data).toEqual([
    [x0 - (x1 - x0) / 2, 0.6],
    [x0, 0.6],
    [x1, 0.8],
    [x2, null],
    [x2 + (x2 - x1) / 2, null],
  ]);
  expect(byId("range").stack).toBe("range");
  // Split at midpoints: each result sits over its own range, the latest included.
  expect((byId("range") as Series & { step?: string }).step).toBe("middle");
  expect((byId("range").data[3] as [number, number | null])[1]).toBeNull();
});

test("a single result still shows its range, within the padded axis", () => {
  const single = labSeries([
    {
      date: "2026-06-01",
      order: 1,
      valueText: "1.9",
      ...parseLabValue("1.9"),
      unit: "mg/dL",
      refLow: 0.6,
      refHigh: 2.4,
    },
  ]);
  const opt = labTrendOption(single.points, { color: "#a855f7", unit: "mg/dL", name: "Creatinine" });
  const day = dateToUtc("2026-06-01");
  const data = (opt.series as Series[]).find((s) => s.id === "range")!.data as [number, number][];
  expect(data.map(([x]) => x)).toEqual([day - 30 * 86_400_000, day, day + 30 * 86_400_000]);
  for (const [, height] of data) expect(height).toBeCloseTo(1.8);
  // The band's ends stay inside the padded axis.
  expect(opt.xAxis).toMatchObject({ min: day - 30 * 86_400_000, max: day + 30 * 86_400_000 });
});

test("results with no printed range are drawn with no band", () => {
  const bare = labSeries([
    {
      date: "2026-05-02",
      order: 1,
      valueText: "1.9",
      ...parseLabValue("1.9"),
      unit: null,
      refLow: null,
      refHigh: null,
    },
    {
      date: "2026-11-06",
      order: 2,
      valueText: "2.1",
      ...parseLabValue("2.1"),
      unit: null,
      refLow: null,
      refHigh: null,
    },
  ]);
  const opt = labTrendOption(bare.points, { color: "#a855f7", unit: null, name: "T4" });
  const heights = (id: string) =>
    ((opt.series as Series[]).find((s) => s.id === id)!.data as [number, number | null][]).map(([, y]) => y);
  expect(heights("range-low")).toEqual([null, null, null, null]);
  expect(heights("range")).toEqual([null, null, null, null]);
  expect((opt.series as Series[]).find((s) => s.id === "values")!.data).toHaveLength(2);

  // And a test with nothing to draw yet gives an empty chart, not an error.
  const empty = labTrendOption([], { color: "#a855f7", unit: null, name: "T4" });
  expect((empty.series as Series[]).map((s) => s.data)).toEqual([[], [], [], [], []]);
});

test("every printed limit is drawn, one-sided ones too, and the ranges can be left out", () => {
  const ys = (id: string) => (byId(id).data as [number, number | null][]).map(([, y]) => y);
  // The latest report prints only an upper limit: no band there, but its limit is still a line.
  expect(ys("limit-low")).toEqual([0.6, 0.6, 0.8, null, null]);
  expect(ys("limit-high")).toEqual([2.4, 2.4, 2.4, 2.4, 2.4]);
  // The crosshair looks only for results, never for the ends of a range.
  const backdrop = (option.series as (Series & { tooltip?: { show: boolean } })[]).filter((s) => s.id !== "values");
  expect(backdrop.map((s) => s.tooltip)).toEqual(Array(4).fill({ show: false }));

  const plain = labTrendOption(series.points, { color: "#a855f7", unit: "mg/dL", name: "Creatinine", ranges: false });
  expect((plain.series as Series[]).map((s) => s.data.length)).toEqual([3, 0, 0, 0, 0]);
});

test("flagged points are triangles in the flag's colour, and limit values are hollow", () => {
  const items = byId("values").data as Item[];
  expect(items.map((i) => i.value)).toEqual([
    [dateToUtc("2026-05-02"), 1.9],
    [dateToUtc("2026-11-06"), 0.5],
    [dateToUtc("2026-12-01"), 2.9],
  ]);
  // A circle, a triangle pointing down for low, and one pointing up for high.
  expect(items.map((i) => [i.symbol, i.symbolRotate])).toEqual([
    ["circle", 0],
    ["triangle", 180],
    ["triangle", 0],
  ]);
  expect(items[0]!.itemStyle.color).toBe("#a855f7");
  // Hollow: filled like the page, outlined in its flag's colour.
  expect(items[1]!.itemStyle).toMatchObject({ color: CHART_THEME.surface, borderColor: CHART_THEME.flag.low });
  expect(items[2]!.itemStyle.color).toBe(CHART_THEME.flag.high);
});

test("on a dense line plain points shrink to dots, and flagged ones don't", () => {
  const results = Array.from({ length: 24 }, (_, i) => ({
    date: `20${10 + i}-01-01`,
    order: i,
    valueText: i === 5 ? "9" : "1",
    value: i === 5 ? 9 : 1,
    comparator: null,
    unit: null,
    refLow: 0,
    refHigh: 2,
  }));
  const opt = labTrendOption(labSeries(results).points, { color: "#a855f7", unit: null, name: "T4" });
  const items = (opt.series as Series[]).find((s) => s.id === "values")!.data as Item[];
  expect(items[0]!.symbolSize).toBe(4);
  expect(items[5]).toMatchObject({ symbol: "triangle", symbolSize: 12 });
});

test("tooltips show the printed text, the date as formatted elsewhere, and escape HTML", () => {
  const show = (dataIndex: number) => option.tooltip.formatter([{ seriesId: "values", dataIndex }]);
  const tip = show(1);
  expect(tip).toContain("&lt;0.5");
  expect(tip).toContain(escapeHtml(formatDate("2026-11-06")));
  expect(tip).toContain("mg/&lt;b&gt;dL");
  expect(tip).not.toContain("<b>dL");
  expect(tip).toContain("Low");
  expect(tip).toContain("Range 0.8–2.4");
  // No change from or to a limit such as <0.5, which has no exact number.
  expect(tip).not.toContain("since");
  expect(show(2)).not.toContain("since");
  // Two results of one day are both listed.
  const both = option.tooltip.formatter([
    { seriesId: "values", dataIndex: 0 },
    { seriesId: "values", dataIndex: 2 },
  ]);
  expect(both).toContain("1.9");
  expect(both).toContain("2.9");
});

test("weight charts use the reader's unit", () => {
  const weights = weightTrendOption(
    [
      { date: "2026-01-01", value: 8.81 },
      { date: "2026-02-01", value: 8.6 },
    ],
    { color: "#60a5fa", unit: "lb", format: (v) => v.toFixed(2) },
  );
  const item = (weights.series as unknown as { data: Item[] }[])[0]!.data[0]!;
  expect(item.value).toEqual([dateToUtc("2026-01-01"), 8.81]);
  const show = (dataIndex: number) => weights.tooltip.formatter([{ seriesId: "values", dataIndex }]);
  expect(show(0)).toContain(">8.81</b> lb");
  expect(show(0)).not.toContain("since");
  expect(show(1)).toContain(`−0.21 since ${formatDate("2026-01-01")}`);
  // Zoomed by the page's period buttons; too short for a slider of its own.
  expect(weights.dataZoom).toMatchObject([{ show: false }]);
});

test("a range with a negative lower limit is stacked from that limit, not from zero", () => {
  const negative = labSeries([
    {
      date: "2026-01-01",
      order: 1,
      valueText: "-1",
      value: -1,
      comparator: null,
      unit: "mmol/L",
      refLow: -2,
      refHigh: 2,
    },
  ]);
  const opt = labTrendOption(negative.points, { color: "#a855f7", unit: "mmol/L", name: "Base excess" });
  const band = (opt.series as (Series & { stackStrategy?: string })[]).filter((s) => s.stack === "range");
  expect(band.map((s) => s.id)).toEqual(["range-low", "range"]);
  expect(band.map((s) => s.stackStrategy)).toEqual(["all", "all"]);
  // Lower limit, then the height that sits on it: -2 + 4 = 2.
  expect(band.map((s) => (s.data[0] as [number, number])[1])).toEqual([-2, 4]);
});

test("a time axis has room at its ends, and spans weeks when its points share one day", () => {
  const day = dateToUtc("2026-06-01");
  expect(timePadding([day])).toEqual({ min: day - 30 * 86_400_000, max: day + 30 * 86_400_000 });
  expect(timePadding([day, day])).toEqual({ min: day - 30 * 86_400_000, max: day + 30 * 86_400_000 });
  const later = dateToUtc("2026-09-09");
  expect(timePadding([day, later])).toEqual({ min: day - 3 * 86_400_000, max: later + 3 * 86_400_000 });
  expect(timePadding([])).toEqual({});
  const single = weightTrendOption([{ date: "2026-06-01", value: 9 }], { color: "#fff", unit: "lb", format: String });
  expect(single.xAxis).toMatchObject({ min: day - 30 * 86_400_000, max: day + 30 * 86_400_000 });
  // A page's charts can share one span instead.
  const shared = weightTrendOption([{ date: "2026-06-01", value: 9 }], {
    color: "#fff",
    unit: "lb",
    format: String,
    span: { min: 1, max: 2 },
  });
  expect(shared.xAxis).toMatchObject({ min: 1, max: 2 });
});

test("a zoomed chart's y axis fits what is in view, with round bounds", () => {
  const values = { data: [[0, 100], [10, 9.1], [20, 8.8], [30, 50]].map((value) => ({ value })) }; // prettier-ignore
  // Only the points in view, not the 100 and 50 outside.
  expect(visibleY([values], [10, 20])).toMatchObject({ min: 8.8, max: 9.1 });
  // A line leaving the view counts where it leaves: halfway from 8.8 to 50.
  expect(visibleY([values], [10, 25])!.max).toBeGreaterThanOrEqual(29.4);
  expect(visibleY([values], [10, 25])!.max).toBeLessThan(50);
  // With no point in view, the stretch of line crossing it.
  expect(visibleY([{ data: [[0, 10], [100, 20]] }], [40, 60])).toEqual({ min: 14, max: 16, interval: 0.5 }); // prettier-ignore
  // Limits in view count in full; the band's stacked heights never do.
  const limit = { step: "middle", data: [[0, 37], [100, 37]] }; // prettier-ignore
  expect(visibleY([values, limit, { stack: "range", data: [[15, 900]] }], [10, 20])!.max).toBe(40);
  // A stepped limit changes midway between results, so one replaced before the view starts is not in it.
  const stepped = { step: "middle", data: [[0, 100], [100, 5]] }; // prettier-ignore
  expect(visibleY([stepped], [80, 100])!.max).toBeLessThan(10);
  expect(visibleY([stepped], [0, 20])!.min).toBeGreaterThan(80);
  expect(visibleY([stepped], [40, 60])).toMatchObject({ min: 0, max: 100 });
  // One level value still has an axis around it, and an empty view has none.
  const level = visibleY([{ data: [[5, 9]] }], [0, 10])!;
  expect(level.min).toBeLessThan(9);
  expect(level.max).toBeGreaterThan(9);
  expect(visibleY([{ data: [[5, null]] }], [0, 10])).toBeNull();
});

test("comparisons draw a line per pet in its colour, with names escaped", () => {
  const pets = [
    {
      id: 1,
      name: "Miso <3",
      color: "#a855f7",
      points: [{ x: 10.5, value: 2.6, label: "2.6", date: "2026-11-06", limit: false }],
    },
    {
      id: 2,
      name: "Reggie",
      color: "#60a5fa",
      points: [{ x: 5.4, value: 0.5, label: "<0.5", date: "2026-09-01", limit: true }],
    },
  ];
  const byAge = compareOption(pets, { axis: "age", unit: "mg/dL" });
  expect(byAge.xAxis).toMatchObject({ type: "value", name: "Age (years)" });
  // The axis's name needs room of its own under the labels.
  expect(byAge.grid.bottom - compareOption(pets, { axis: "date", unit: null }).grid.bottom).toBe(20);
  const lines = byAge.series as unknown as {
    name: string;
    lineStyle: { color: string };
    data: Item[];
  }[];
  expect(lines.map((l) => [l.name, l.lineStyle.color])).toEqual([
    ["Miso <3", "#a855f7"],
    ["Reggie", "#60a5fa"],
  ]);
  // Hollow for a result given as a limit.
  expect(lines.map((l) => l.data[0]!.itemStyle.color)).toEqual(["#a855f7", CHART_THEME.surface]);
  // Every pet with a reading by that age, each with its latest: at 10.5 both, at 5.4 only Reggie.
  const show = (axisValue: number) => byAge.tooltip.formatter([{ dataIndex: 0, axisValue }]);
  expect(show(10.5)).toContain("Age 10 yr 6 mo");
  expect(show(10.5)).toContain("Miso &lt;3");
  expect(show(10.5)).toContain("<b>2.6</b> mg/dL");
  expect(show(10.5)).toContain("<b>&lt;0.5</b>");
  expect(show(5.4)).not.toContain("Miso");
  expect(compareOption(pets, { axis: "date", unit: null }).xAxis).toMatchObject({ type: "time" });
});

test("printed charts have nothing to hover, animate or drag, and paper colours", () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ date: `2026-0${(i % 9) + 1}-01`, value: 4000 + i }));
  const screen = weightTrendOption(many, { color: "#60a5fa", unit: "kg", format: String });
  expect(screen.dataZoom).toMatchObject([{ show: true }]);

  const print = weightTrendOption(many, { color: "#60a5fa", unit: "kg", format: String }, PRINT_THEME);
  // Left out entirely: the server draws without the zoom component.
  expect("dataZoom" in print).toBe(false);
  expect(print.animation).toBe(false);
  expect(print.tooltip.show).toBe(false);
  expect(print.grid.bottom).toBe(24);

  const lab = labTrendOption(series.points, { color: "#a855f7", unit: "mg/dL", name: "Creatinine" }, PRINT_THEME);
  const values = (lab.series as unknown as { id: string; data: Item[] }[]).find((s) => s.id === "values")!;
  expect(values.data.at(-1)!.itemStyle.color).toBe(PRINT_THEME.flag.high);
  expect(lab.yAxis.axisLabel.color).toBe(PRINT_THEME.text);
});
