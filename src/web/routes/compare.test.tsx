import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
// Loaded before there is a DOM; see labs.test.tsx.
import * as echarts from "echarts/core";
import { startApi } from "../../server/test-support";
import { dateToUtc } from "../../shared/series";
import { settled, testQueryClient } from "../test-support";

// The Compare page rendered in a DOM and wired to the real API in process:
// what its zoom does when the reader drags the slider or hides a pet.

let rtl: typeof import("@testing-library/react/pure");
let Compare: typeof import("./compare").Compare;
const globals = globalThis as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  // Only the DOM comes from happy-dom; see lab-form.test.tsx.
  const native = {
    fetch,
    Request,
    Response,
    Headers,
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    setImmediate,
    clearImmediate,
    queueMicrotask,
    MessageChannel,
  };
  GlobalRegistrator.register({ url: "http://whiskerfile.test/compare" });
  Object.assign(globalThis, native);
  for (const [name, value] of [
    ["clientWidth", 600],
    ["clientHeight", 300],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
  }
  rtl = await import("@testing-library/react/pure");
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  ({ Compare } = await import("./compare"));
});

afterEach(async () => {
  await settled(rtl.cleanup);
  globalThis.fetch = realFetch;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await GlobalRegistrator.unregister();
});

test("a stretch with no readings stays in view, and hiding the pet a period shows brings everything back", async () => {
  const { call } = await startApi();
  globalThis.fetch = ((path: string, init?: RequestInit) =>
    call(path, { method: init?.method, body: init?.body ?? undefined })) as unknown as typeof fetch;
  const post = async (path: string, body: object) =>
    ((await (await call(path, { method: "POST", body })).json()) as { id: number }).id;
  for (const [name, dates] of [
    ["Miso", ["2025-01-01", "2025-06-01"]],
    ["Zeus", ["2025-02-01", "2026-10-01"]],
  ] as const) {
    const id = await post("/api/pets", { ...PET, name });
    for (const date of dates) await post(`/api/pets/${id}/measurements`, { date, kind: "weight", value: 4000 });
  }
  rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <Compare />
    </QueryClientProvider>,
  );
  const page = rtl.within(document.body);
  const chart = echarts.getInstanceByDom((await page.findByRole("img", { name: "Weight by pet" })) as HTMLElement)!;
  const shown = () => (chart.getOption()["dataZoom"] as { startValue: number; endValue: number; start: number }[])[0]!;

  // Dragged to where the line crosses with no reading on it.
  const [from, to] = [dateToUtc("2025-10-01"), dateToUtc("2026-03-01")];
  rtl.act(() => chart.dispatchAction({ type: "dataZoom", startValue: from, endValue: to }));
  expect(shown()).toMatchObject({ startValue: from, endValue: to });
  expect(page.getByRole("button", { name: "All readings" }).getAttribute("aria-pressed")).toBe("false");
  rtl.fireEvent.click(page.getByRole("button", { name: "All readings" }));
  expect(shown().start).toBe(0);

  // The last 3 months are Zeus's alone: without him there is nothing in them to show.
  rtl.fireEvent.click(page.getByRole("button", { name: "Last 3 months" }));
  expect(shown().start).toBeGreaterThan(0);
  rtl.fireEvent.click(page.getByRole("button", { name: /^Zeus/ }));
  expect(shown().start).toBe(0);
  expect(page.queryByRole("button", { name: "All readings", pressed: true })).toBeTruthy();
});

const PET = {
  species: "cat",
  breed: null,
  sex: "female",
  reproductive: "altered",
  dob: null,
  dobEstimated: false,
  coatColor: null,
  eyeColor: null,
  microchip: null,
  chipRegistryId: null,
  photoFileId: null,
  vetId: null,
  notes: null,
  deceasedOn: null,
};

test("a pet that has passed away is neither drawn nor offered until it is shown in Settings", async () => {
  const { call } = await startApi();
  globalThis.fetch = ((path: string, init?: RequestInit) =>
    call(path, { method: init?.method, body: init?.body ?? undefined })) as unknown as typeof fetch;
  for (const [name, deceasedOn] of [
    ["Miso", null],
    ["Pepper", "2026-06-01"],
  ] as const) {
    const res = await call("/api/pets", { method: "POST", body: { ...PET, name, deceasedOn } });
    const { id } = (await res.json()) as { id: number };
    await call(`/api/pets/${id}/measurements`, {
      method: "POST",
      body: { date: "2025-01-01", kind: "weight", value: 4000 },
    });
  }
  const legend = async () => {
    rtl.render(
      <QueryClientProvider client={testQueryClient()}>
        <Compare />
      </QueryClientProvider>,
    );
    const page = rtl.within(document.body);
    await page.findByRole("img", { name: "Weight by pet" });
    return rtl
      .within(page.getByRole("list", { name: "Legend" }))
      .getAllByRole("button")
      .map((b) => b.textContent?.replace(/[\d.]+$/, ""));
  };
  expect(await legend()).toEqual(["Miso"]);
  rtl.cleanup();
  await call("/api/me", { method: "PATCH", body: { showDeceasedPets: true } });
  expect(await legend()).toEqual(["Miso", "Pepper"]);
});
