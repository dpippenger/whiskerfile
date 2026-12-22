import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import type { queries, within } from "@testing-library/react/pure";
import { afterAll, afterEach, beforeAll, expect, setSystemTime, test } from "bun:test";
import type { ReactNode } from "react";
import { appointments, medications, vaccinations } from "../../server/db/schema";
import { startApi } from "../../server/test-support";
import { setBadInput, settled, testQueryClient } from "../test-support";

// What is typed into a form is never lost without a word, rendered in a DOM and wired to the real
// API in process. It is noon on Nov 26, 2026.

let rtl: typeof import("@testing-library/react/pure");
let PetProfile: typeof import("./pet-profile").PetProfile;
let EditPet: typeof import("./pet-form").EditPet;
let Calendar: typeof import("./calendar").Calendar;
let wouter: typeof import("wouter");
let memoryLocation: typeof import("wouter/memory-location").memoryLocation;
let page: ReturnType<typeof within<typeof queries>>;

const globals = globalThis as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  // Only the DOM comes from happy-dom; see lab-form.test.tsx.
  const native = {
    fetch,
    Request,
    Response,
    Headers,
    FormData,
    File,
    Blob,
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
  GlobalRegistrator.register({ url: "http://whiskerfile.test/" });
  Object.assign(globalThis, native);
  rtl = await import("@testing-library/react/pure");
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  ({ PetProfile } = await import("./pet-profile"));
  ({ EditPet } = await import("./pet-form"));
  ({ Calendar } = await import("./calendar"));
  wouter = await import("wouter");
  ({ memoryLocation } = await import("wouter/memory-location"));
});

afterEach(async () => {
  // Before the stand-ins go, and before the DOM does after the last test.
  await settled(rtl.cleanup);
  globalThis.fetch = realFetch;
  setSystemTime();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await GlobalRegistrator.unregister();
});

const MISO = {
  name: "Miso",
  species: "cat",
  breed: null,
  sex: "female",
  reproductive: "altered",
  dob: "2020-03-14",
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
const COURSE = {
  drug: "Amoxicillin",
  dose: "",
  frequency: "",
  startDate: "2026-11-20",
  endDate: "2026-12-31",
  reason: "",
  notes: "",
};

/** The API with Miso, and every request the screen sends to it. */
async function start() {
  setSystemTime(new Date(2026, 10, 26, 12));
  const api = await startApi();
  const post = async (path: string, body: object) =>
    ((await (await api.call(path, { method: "POST", body })).json()) as { id: number }).id;
  const requests: string[] = [];
  globalThis.fetch = ((path: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? "GET"} ${path}`);
    return api.call(path, {
      method: init?.method,
      ...(typeof init?.body === "string" ? { raw: init.body } : { body: init?.body ?? undefined }),
    });
  }) as unknown as typeof fetch;
  const miso = await post("/api/pets", MISO);
  /** The requests that write, or that ask for a report. */
  const sent = () => requests.filter((r) => !r.startsWith("GET") || r.includes("report.pdf"));
  return { ...api, post, miso, sent };
}

function show(path: string, screen: ReactNode) {
  const route = memoryLocation({ path });
  page = rtl.within(document.body);
  rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <wouter.Router hook={route.hook} searchHook={route.searchHook}>
        {screen}
      </wouter.Router>
    </QueryClientProvider>,
  );
}

const dialog = (name: string) => rtl.within(page.getByRole("dialog", { name }));
/** The error under a field, as a screen reader finds it. */
const errorOf = (input: HTMLElement) =>
  document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent;
const DATE = "Finish or clear this date";
const TIME = "Finish or clear this time";
const NUMBER = "Finish or clear this number";

/** Backspace in one part of a filled input: the browser then reports no value at all. */
function halfClear(input: HTMLElement) {
  setBadInput(input, true);
  rtl.fireEvent.change(input, { target: { value: "" } });
}

test("a medication with a half-typed stop date or number is not saved as if it were empty", async () => {
  const { post, miso, db, sent } = await start();
  await post(`/api/pets/${miso}/medications`, COURSE);
  show(`/pets/${miso}/health`, <PetProfile id={miso} tab="health" />);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Edit Amoxicillin" }));
  const form = dialog("Edit medication");
  const stopped = form.getByLabelText("Stopped");
  const amount = form.getByLabelText("Amount per dose");
  const length = form.getByLabelText("Course length");
  halfClear(stopped);
  setBadInput(amount, true);
  setBadInput(length, true);
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  expect(errorOf(stopped)).toBe(DATE);
  expect(errorOf(amount)).toBe(NUMBER);
  expect(errorOf(length)).toBe(NUMBER);
  expect(form.getByText("Check the highlighted fields.")).toBeTruthy();
  expect(sent()).toEqual([]);

  // Finished, or cleared on purpose, each is saved as it reads.
  rtl.fireEvent.change(stopped, { target: { value: "2026-12-30" } });
  for (const input of [stopped, amount, length]) setBadInput(input, false);
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  await rtl.waitFor(() => expect(page.queryByRole("dialog", { name: "Edit medication" })).toBeNull());
  expect(db.select().from(medications).all()).toMatchObject([{ endDate: "2026-12-30", amountPerDose: null }]);
});

test("a vaccination's next due date that doesn't exist is refused beside the other errors", async () => {
  const { miso, db, sent } = await start();
  show(`/pets/${miso}`, <PetProfile id={miso} />);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Add record" }));
  rtl.fireEvent.click(dialog("Add record").getByRole("button", { name: /Vaccination/ }));
  const form = dialog("Add vaccination");
  const due = form.getByLabelText("Next due");
  // Feb 30 typed: the value was empty and stays so, so the form hears of no change.
  setBadInput(due, true);
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  expect(errorOf(due)).toBe(DATE);
  expect(errorOf(form.getByLabelText("Vaccine"))).toBeTruthy();
  rtl.fireEvent.change(form.getByLabelText("Vaccine"), { target: { value: "Rabies" } });
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  expect(errorOf(due)).toBe(DATE);
  expect(sent()).toEqual([]);

  setBadInput(due, false);
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  await rtl.waitFor(() => expect(db.select().from(vaccinations).all()).toMatchObject([{ dueDate: null }]));
});

test("an appointment with a half-typed time is neither saved nor recorded as a visit", async () => {
  const { post, miso, db, sent } = await start();
  const booked = { date: "2026-11-26", time: "", vetId: null, reason: "Recheck", notes: "" };
  const id = await post(`/api/pets/${miso}/appointments`, booked);
  show(`/calendar?appointment=${id}`, <Calendar />);
  await page.findByRole("dialog", { name: "Edit appointment" });
  const form = dialog("Edit appointment");
  const time = form.getByLabelText("Time");
  setBadInput(time, true);
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  expect(errorOf(time)).toBe(TIME);
  expect(sent()).toEqual([]);

  // Finished, the error goes; half typed again, the visit isn't recorded either.
  rtl.fireEvent.change(time, { target: { value: "10:30" } });
  halfClear(time);
  rtl.fireEvent.click(form.getByRole("button", { name: "Record the visit" }));
  expect(errorOf(time)).toBe(TIME);
  expect(page.queryByRole("dialog", { name: "Add vet visit" })).toBeNull();

  rtl.fireEvent.change(time, { target: { value: "10:30" } });
  setBadInput(time, false);
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  await rtl.waitFor(() => expect(db.select().from(appointments).all()).toMatchObject([{ time: "10:30" }]));
});

test("a pet's half-cleared date of birth is not saved as unknown", async () => {
  const { miso, sent } = await start();
  show(`/pets/${miso}/edit`, <EditPet id={miso} />);
  const born = await page.findByLabelText("Date of birth");
  halfClear(born);
  rtl.fireEvent.click(page.getByRole("button", { name: "Save changes" }));
  expect(errorOf(born)).toBe(DATE);
  expect(page.getByText("Check the highlighted fields.")).toBeTruthy();
  expect(sent()).toEqual([]);

  setBadInput(born, false);
  rtl.fireEvent.click(page.getByRole("button", { name: "Save changes" }));
  await rtl.waitFor(() => expect(sent()).toEqual([`PUT /api/pets/${miso}`]));
});

test("a report with a half-typed period is not made for every record instead", async () => {
  const { miso, sent } = await start();
  show(`/pets/${miso}`, <PetProfile id={miso} />);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Report" }));
  const form = dialog("Health report");
  const from = form.getByLabelText("From");
  setBadInput(from, true);
  rtl.fireEvent.click(form.getByRole("button", { name: "Download PDF" }));
  expect(errorOf(from)).toBe(DATE);
  expect(form.getByText("Check the highlighted fields.")).toBeTruthy();
  expect(sent()).toEqual([]);

  // Closed and opened again, it starts clean.
  rtl.fireEvent.click(form.getByRole("button", { name: "Cancel" }));
  rtl.fireEvent.click(page.getByRole("button", { name: "Report" }));
  expect(errorOf(dialog("Health report").getByLabelText("From"))).toBeUndefined();
});
