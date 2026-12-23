import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
// Loaded before there is a DOM; see labs.test.tsx.
import * as echarts from "echarts/core";
import type { ZoomWindow } from "../../../shared/series";
import { dateToUtc } from "../../../shared/series";
import { weightTrendOption } from "../../../shared/trend-options";
import { settled } from "../../test-support";

// The chart's own state: what part is in view, and the crosshair shared with
// the charts beside it. The options it draws are tested without a DOM.

let rtl: typeof import("@testing-library/react/pure");
let EChart: typeof import("./echart").EChart;
const globals = globalThis as unknown as Record<string, unknown>;

beforeAll(async () => {
  const native = { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, queueMicrotask, MessageChannel };
  GlobalRegistrator.register({ url: "http://whiskerfile.test/" });
  Object.assign(globalThis, native);
  // happy-dom lays nothing out; a chart needs a size to place its points.
  for (const [name, value] of [
    ["clientWidth", 600],
    ["clientHeight", 300],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
  }
  rtl = await import("@testing-library/react/pure");
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  ({ EChart } = await import("./echart"));
});

afterEach(() => settled(rtl.cleanup));

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await GlobalRegistrator.unregister();
});

const DATES = ["2026-01-01", "2026-03-01", "2026-05-01", "2026-07-01"];
const XS = DATES.map(dateToUtc);
const weights = (values: number[], dates = DATES) => ({
  ...weightTrendOption(
    values.map((value, i) => ({ date: dates[i]!, value })),
    { color: "#a855f7", unit: "lb", format: String },
  ),
  animation: false,
});
const chartOf = (name: string) =>
  echarts.getInstanceByDom(rtl.within(document.body).getByRole("img", { name }) as HTMLElement)!;
type Shown = { start: number; end: number; startValue: number; endValue: number };
const zoomOf = (name: string) => (chartOf(name).getOption()["dataZoom"] as Shown[])[0]!;
const yOf = (name: string) => (chartOf(name).getOption()["yAxis"] as { min: number | null; max: number | null }[])[0]!;
const pointerOf = (name: string) =>
  (chartOf(name).getOption()["xAxis"] as { axisPointer: { status: string; value: number } }[])[0]!.axisPointer;

test("the slider reports the part in view, and null for all of it", () => {
  const seen: (ZoomWindow | null)[] = [];
  rtl.render(<EChart option={weights([9, 8, 7, 6])} label="Weight" onZoom={(zoom) => seen.push(zoom)} />);
  rtl.act(() => chartOf("Weight").dispatchAction({ type: "dataZoom", startValue: XS[1], endValue: XS[2] }));
  expect(seen).toEqual([[XS[1]!, XS[2]!]]);
  rtl.act(() => chartOf("Weight").dispatchAction({ type: "dataZoom", start: 0, end: 100 }));
  expect(seen.at(-1)).toBeNull();
});

test("the page's window is shown, survives a new option, and fits the y axis to what is in view", () => {
  const reported: unknown[] = [];
  const show = (values: number[], zoom: ZoomWindow | null) => (
    <EChart option={weights(values)} label="Weight" zoom={zoom} onZoom={(z) => reported.push(z)} />
  );
  const { rerender } = rtl.render(show([90, 8, 7, 6], null));
  expect(yOf("Weight").max).toBeNull();
  rerender(show([90, 8, 7, 6], [XS[1]!, XS[3]!]));
  expect(zoomOf("Weight")).toMatchObject({ startValue: XS[1], endValue: XS[3] });
  expect(yOf("Weight")).toMatchObject({ min: 6, max: 8 });
  rerender(show([90, 5, 4, 3], [XS[1]!, XS[3]!]));
  expect(zoomOf("Weight")).toMatchObject({ startValue: XS[1], endValue: XS[3] });
  expect(yOf("Weight")).toMatchObject({ min: 3, max: 5 });
  rerender(show([90, 5, 4, 3], null));
  expect(zoomOf("Weight")).toMatchObject({ start: 0, end: 100 });
  expect(yOf("Weight").max).toBeNull();
  // Only the reader's own dragging is reported.
  expect(reported).toEqual([]);
});

test("a window past the chart's own dates never cuts off a reading that is shown", () => {
  // As when the pet with the latest readings is hidden while zoomed to them.
  const dates = ["2026-07-01", "2026-08-15"];
  const later: ZoomWindow = [dateToUtc("2026-08-10"), dateToUtc("2026-12-01")];
  const beyond: ZoomWindow = [dateToUtc("2026-10-01"), dateToUtc("2026-12-01")];
  for (const zoom of [later, beyond]) {
    rtl.render(<EChart option={weights([5, 5.5], dates)} label="Weight" zoom={zoom} />);
    const { startValue, endValue } = zoomOf("Weight");
    const y = yOf("Weight");
    for (const [i, value] of [5, 5.5].entries()) {
      const x = dateToUtc(dates[i]!);
      if (x < startValue || x > endValue) continue;
      expect(y.min ?? value).toBeLessThanOrEqual(value);
      expect(y.max ?? value).toBeGreaterThanOrEqual(value);
    }
    rtl.cleanup();
  }
});

test("a chart follows another's crosshair on a day they share, and lets go of it otherwise", () => {
  const active: (number | null)[] = [];
  const show = (x: number | null) => (
    <EChart
      option={weights([9, 8, 7, 6])}
      label="Weight"
      sync={{ xs: XS, active: x, onActive: (a) => active.push(a) }}
    />
  );
  const { rerender } = rtl.render(show(null));
  rerender(show(XS[2]!));
  expect(pointerOf("Weight")).toMatchObject({ status: "show", value: XS[2] });
  // A day it has no reading for: nothing stays behind at the last one.
  rerender(show(dateToUtc("2026-05-20")));
  expect(pointerOf("Weight").status).toBe("hide");
  rerender(show(XS[1]!));
  rerender(show(null));
  expect(pointerOf("Weight").status).toBe("hide");
  // It only followed, so it never spoke for the page.
  expect(active).toEqual([]);

  // Pointed at itself, it leads, and says when the mouse has gone.
  const box = rtl.within(document.body).getByRole("img", { name: "Weight" });
  rtl.fireEvent.pointerEnter(box, { pointerType: "mouse" });
  rtl.act(() => chartOf("Weight").dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: 3 }));
  expect(active.at(-1)).toBe(XS[3]!);
  rtl.fireEvent.pointerLeave(box, { pointerType: "mouse" });
  expect(active.at(-1)).toBeNull();
});
