import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
// Loaded before there is a DOM: ECharts looks for `window` once, when first
// imported, and the PDF report's tests draw without one in this same process.
import "echarts/core";
import type { LabReportWithResults, LabResultRow } from "../../server/routes/labs";
import { parseLabValue } from "../../shared/labs";
import { settled } from "../test-support";

let rtl: typeof import("@testing-library/react/pure");
let LabReportView: typeof import("./labs").LabReportView;
const globals = globalThis as unknown as Record<string, unknown>;

beforeAll(async () => {
  // Only the DOM comes from happy-dom; timers stay Bun's (see lab-form.test.tsx).
  const native = { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, queueMicrotask, MessageChannel };
  GlobalRegistrator.register({ url: "http://whiskerfile.test/pets/1/labs/2" });
  Object.assign(globalThis, native);
  rtl = await import("@testing-library/react/pure");
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  ({ LabReportView } = await import("./labs"));
});

afterEach(() => settled(rtl.cleanup));

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await GlobalRegistrator.unregister();
});

const report = (id: number, date: string, results: [analyteId: number, name: string, valueText: string][]) =>
  ({
    id,
    petId: 1,
    date,
    source: "reference_lab",
    lab: null,
    accession: null,
    notes: null,
    entryId: null,
    vetId: null,
    author: "dev@localhost",
    attachments: [],
    results: results.map(([analyteId, name, valueText]) => ({
      id: id * 100 + analyteId,
      reportId: id,
      analyteId,
      code: name.toUpperCase(),
      name,
      category: "chemistry",
      sortOrder: analyteId,
      valueText,
      ...parseLabValue(valueText),
      unit: "mg/dL",
      refLow: 1,
      refHigh: 3,
    })) as LabResultRow[],
  }) as unknown as LabReportWithResults;

test("a test with earlier results opens into a chart of them, and one without doesn't", () => {
  const latest = report(2, "2026-11-06", [
    [1, "Creatinine", "3.4"],
    [2, "Phosphorus", "2.0"],
    [3, "Snap test", "Negative"],
  ]);
  const earlier = report(1, "2026-05-02", [
    [1, "Creatinine", "1.9"],
    [3, "Snap test", "Negative"],
  ]);
  rtl.render(<LabReportView petId={1} report={latest} reports={[latest, earlier]} color="#a855f7" />);
  const page = rtl.within(document.body);

  // Phosphorus has one result and the snap test no numbers: nothing to draw for either.
  const rows = page.getAllByTitle("Results over time");
  expect(rows).toHaveLength(1);
  expect(rows[0]!.getAttribute("aria-expanded")).toBe("false");
  expect(page.queryByRole("img", { name: "Creatinine over time" })).toBeNull();

  rtl.fireEvent.click(rows[0]!);
  expect(rows[0]!.getAttribute("aria-expanded")).toBe("true");
  expect(page.getByRole("img", { name: "Creatinine over time" })).toBeTruthy();
  const legend = rtl.within(page.getByRole("list", { name: "Legend" }));
  expect(legend.getByText("High")).toBeTruthy();
  expect(legend.queryByText("Low")).toBeNull();

  const range = legend.getByRole("button", { name: "Reference range 1–3" });
  rtl.fireEvent.click(range);
  expect(range.getAttribute("aria-pressed")).toBe("false");

  rtl.fireEvent.click(rows[0]!);
  expect(page.queryByRole("img", { name: "Creatinine over time" })).toBeNull();
});
