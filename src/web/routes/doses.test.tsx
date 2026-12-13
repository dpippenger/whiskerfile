import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import type { queries, within } from "@testing-library/react/pure";
import { afterAll, afterEach, beforeAll, expect, setSystemTime, test } from "bun:test";
import { medicationDoses, medications } from "../../server/db/schema";
import { startApi } from "../../server/test-support";
import { settled, testQueryClient } from "../test-support";

// Repeating medications and short courses on the dashboard and a pet's Health
// tab, rendered in a DOM and wired to the real API in process. Both screens read the clock, so
// each test sets the day it is.

let rtl: typeof import("@testing-library/react/pure");
let Dashboard: typeof import("./dashboard").Dashboard;
let PetProfile: typeof import("./pet-profile").PetProfile;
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
  ({ Dashboard } = await import("./dashboard"));
  ({ PetProfile } = await import("./pet-profile"));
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

const pet = (name: string, deceasedOn: string | null = null) => ({
  name,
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
  deceasedOn,
});
const course = (drug: string, fields: object = {}) => ({
  drug,
  dose: "",
  frequency: "",
  startDate: "2026-01-31",
  endDate: "",
  reason: "",
  notes: "",
  ...fields,
});

type View = "dashboard" | "health";

/** The API at noon on Nov 26, 2026, with Miso, and Pepper, who has passed away. */
async function start() {
  setSystemTime(new Date(2026, 10, 26, 12));
  const api = await startApi();
  const { call } = api;
  const post = async (path: string, body: object) =>
    ((await (await call(path, { method: "POST", body })).json()) as { id: number }).id;
  globalThis.fetch = ((path: string, init?: RequestInit) =>
    call(path, {
      method: init?.method,
      ...(typeof init?.body === "string" ? { raw: init.body } : { body: init?.body ?? undefined }),
    })) as unknown as typeof fetch;
  const miso = await post("/api/pets", pet("Miso"));
  const pepper = await post("/api/pets", pet("Pepper", "2026-06-01"));
  const doses = () => api.db.select().from(medicationDoses).all();
  return { ...api, post, miso, pepper, doses };
}

/** Renders the dashboard, or Miso's Health tab. */
function show(view: View, miso: number) {
  const route = memoryLocation({ path: view === "dashboard" ? "/" : `/pets/${miso}/health` });
  page = rtl.within(document.body);
  rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <wouter.Router hook={route.hook} searchHook={route.searchHook}>
        {view === "dashboard" ? <Dashboard /> : <PetProfile id={miso} tab="health" />}
      </wouter.Router>
    </QueryClientProvider>,
  );
}

/**
 * Miso has Bravecto every month (last given Oct 20, so overdue since Nov 20),
 * Milbemax every 3 months (last given Sep 10, so due Dec 10) and Methimazole,
 * which doesn't repeat. Pepper has a monthly treatment never given.
 */
async function open(view: View) {
  const api = await start();
  const { post, miso, pepper } = api;
  const bravecto = await post(
    `/api/pets/${miso}/medications`,
    course("Bravecto", { repeatEvery: 1, repeatUnit: "month" }),
  );
  await post(`/api/medications/${bravecto}/doses`, { date: "2026-10-20", notes: "" });
  const milbemax = await post(
    `/api/pets/${miso}/medications`,
    course("Milbemax", { repeatEvery: 3, repeatUnit: "month" }),
  );
  await post(`/api/medications/${milbemax}/doses`, { date: "2026-09-10", notes: "" });
  await post(`/api/pets/${miso}/medications`, course("Methimazole"));
  await post(`/api/pets/${pepper}/medications`, course("Advocate", { repeatEvery: 1, repeatUnit: "month" }));
  show(view, miso);
  return { ...api, bravecto };
}

/**
 * Miso is on day 4 of 10 of Amoxicillin twice a day (one dose missed on the
 * 24th, one of today's given), day 7 of 10 of Gabapentin with no doses per
 * day, and finished five days of Cefalexin twice a day with three doses
 * logged. Pepper has a course that would be running today.
 */
async function openCourses(view: View) {
  const api = await start();
  const { post, miso, pepper } = api;
  const twiceDaily = (drug: string, startDate: string, endDate: string) =>
    course(drug, { startDate, endDate, dosesPerDay: 2 });
  const amoxicillin = await post(
    `/api/pets/${miso}/medications`,
    twiceDaily("Amoxicillin", "2026-11-23", "2026-12-02"),
  );
  for (const date of ["2026-11-23", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-25", "2026-11-26"]) {
    await post(`/api/medications/${amoxicillin}/doses`, { date, notes: "" });
  }
  await post(`/api/pets/${miso}/medications`, course("Gabapentin", { startDate: "2026-11-20", endDate: "2026-11-29" }));
  const cefalexin = await post(`/api/pets/${miso}/medications`, twiceDaily("Cefalexin", "2026-11-01", "2026-11-05"));
  for (const date of ["2026-11-01", "2026-11-01", "2026-11-02"]) {
    await post(`/api/medications/${cefalexin}/doses`, { date, notes: "" });
  }
  await post(`/api/pets/${pepper}/medications`, twiceDaily("Clavaseptin", "2026-11-23", "2026-12-02"));
  show(view, miso);
  return { ...api, amoxicillin };
}

const text = (element: Element) => element.textContent!.replace(/\s+/g, " ");

test("the dashboard lists doses that are overdue or near, and one tap marks one as given", async () => {
  const screen = await open("dashboard");
  const due = () =>
    rtl
      .within(page.getByRole("list", { name: "Medications due" }))
      .getAllByRole("listitem")
      .map(text);
  await page.findByRole("list", { name: "Medications due" });
  // Overdue first; nothing for Methimazole, which doesn't repeat, or for Pepper, who has passed away.
  expect(due()).toHaveLength(2);
  expect(due()[0]).toMatch(/^Bravecto overdue/);
  expect(due()[1]).toMatch(/^Milbemax due Dec 10, 2026/);
  expect(page.getAllByRole("list", { name: "Medications due" })).toHaveLength(1);
  expect(document.body.textContent).not.toContain("Advocate");
  // The button sits beside the card's link, not inside it.
  const button = page.getByRole("button", { name: "Mark Bravecto as given" });
  expect(button.closest("a")).toBeNull();

  rtl.fireEvent.click(button);
  // Logged today, by the person signed in; the next dose follows a month on.
  await rtl.waitFor(() => expect(due()[0]).toMatch(/^Bravecto due Dec 26, 2026/));
  expect(due()[1]).toMatch(/^Milbemax due Dec 10, 2026/);
  expect(screen.doses()).toHaveLength(3);
  expect(screen.doses().at(-1)).toMatchObject({ medicationId: screen.bravecto, date: "2026-11-26", notes: null });
});

test("the Health tab shows each interval and next dose, marks one given, and corrects or removes a dose", async () => {
  const screen = await open("health");
  const row = async () => text((await page.findByText("Bravecto")).closest("li")!);
  expect(await row()).toMatch(/Bravecto.*Overdue since Nov 20, 2026.*Every month · last given Oct 20, 2026/);
  expect(text(page.getByText("Milbemax").closest("li")!)).toMatch(/Due Dec 10, 2026.*Every 3 months/);
  // A medication that doesn't repeat reads as it always did, with nothing to mark.
  const plain = text(page.getByText("Methimazole").closest("li")!);
  expect(plain).toMatch(/^MethimazoleSince Jan 31, 2026Added by a$/);

  rtl.fireEvent.click(page.getByRole("button", { name: "Mark Bravecto as given" }));
  await rtl.waitFor(async () => expect(await row()).toMatch(/Due Dec 26, 2026.*last given Nov 26, 2026/));
  expect(await row()).toContain("Doses given (2)");

  // Corrected: it was really given two days earlier.
  rtl.fireEvent.click(page.getByRole("button", { name: "Edit Bravecto dose of Nov 26, 2026", hidden: true }));
  const dialog = rtl.within(page.getByRole("dialog", { name: "Edit dose" }));
  rtl.fireEvent.change(dialog.getByLabelText("Date given"), { target: { value: "2026-11-24" } });
  rtl.fireEvent.change(dialog.getByLabelText("Notes"), { target: { value: "Given by the sitter" } });
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await rtl.waitFor(async () => expect(await row()).toMatch(/Due Dec 24, 2026.*last given Nov 24, 2026/));
  expect(await row()).toContain("Given by the sitter");
  expect(screen.doses().at(-1)).toMatchObject({ date: "2026-11-24", notes: "Given by the sitter" });

  // A dose can't be dated after today.
  rtl.fireEvent.click(page.getByRole("button", { name: "Edit Bravecto dose of Nov 24, 2026", hidden: true }));
  const again = rtl.within(page.getByRole("dialog", { name: "Edit dose" }));
  rtl.fireEvent.change(again.getByLabelText("Date given"), { target: { value: "2026-11-27" } });
  rtl.fireEvent.click(again.getByRole("button", { name: "Save" }));
  expect(again.getByText("Can't be in the future")).toBeTruthy();

  // Removed: the dose before it decides what is due again.
  rtl.fireEvent.click(again.getByRole("button", { name: "Delete" }));
  rtl.fireEvent.click(again.getByRole("button", { name: "Confirm delete" }));
  await rtl.waitFor(async () => expect(await row()).toMatch(/Overdue since Nov 20, 2026.*last given Oct 20, 2026/));
  expect(screen.doses()).toHaveLength(2);
});

test("the medication form takes an interval as typed and none by default", async () => {
  const screen = await open("health");
  rtl.fireEvent.click(await page.findByRole("button", { name: "Edit Methimazole" }));
  const dialog = rtl.within(page.getByRole("dialog", { name: "Edit medication" }));
  const every = dialog.getByLabelText<HTMLInputElement>("Repeats every");
  expect(every.value).toBe("");

  rtl.fireEvent.change(every, { target: { value: "0" } });
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(dialog.getByText("Use a whole number from 1 to 999")).toBeTruthy();

  rtl.fireEvent.change(every, { target: { value: "2" } });
  rtl.fireEvent.change(dialog.getByLabelText("Interval unit"), { target: { value: "week" } });
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  // No dose logged yet, so the first is due on the start date.
  await rtl.waitFor(() =>
    expect(text(page.getByText("Methimazole").closest("li")!)).toMatch(/Overdue since Jan 31, 2026.*Every 2 weeks/),
  );
  expect(screen.doses()).toHaveLength(2);
});

test("the dashboard shows how far each course is and ticks off today's doses", async () => {
  const screen = await openCourses("dashboard");
  const courses = () =>
    rtl
      .within(page.getByRole("list", { name: "Medications in progress" }))
      .getAllByRole("listitem")
      .map(text);
  await page.findByRole("list", { name: "Medications in progress" });
  // Nothing for Cefalexin, which has ended, or for Pepper, who has passed away.
  expect(courses()).toEqual([
    "AmoxicillinDay 4 of 101 of 2 given today1 dose missedMark as given",
    "GabapentinDay 7 of 10",
  ]);
  expect(document.body.textContent).not.toContain("Clavaseptin");
  // A course is not "due": that list is for medications that repeat.
  expect(page.queryByRole("list", { name: "Medications due" })).toBeNull();
  const button = page.getByRole("button", { name: "Mark Amoxicillin as given" });
  expect(button.closest("a")).toBeNull();

  rtl.fireEvent.click(button);
  // Today's second dose: nothing is left to tick off.
  await rtl.waitFor(() => expect(courses()[0]).toBe("AmoxicillinDay 4 of 102 of 2 given today1 dose missed"));
  expect(page.queryByRole("button", { name: "Mark Amoxicillin as given" })).toBeNull();
  expect(screen.doses().at(-1)).toMatchObject({ medicationId: screen.amoxicillin, date: "2026-11-26", notes: null });
});

test("the Health tab shows a course's progress, ticks off a dose, and sums up a finished course", async () => {
  await openCourses("health");
  const row = async (drug: string) => text((await page.findByText(drug)).closest("li")!);
  expect(await row("Amoxicillin")).toMatch(
    /^AmoxicillinDay 4 of 101 of 2 given today1 dose missedSince Nov 23, 2026 until Dec 2, 20262 doses a day/,
  );
  // An end date alone gives the day count and nothing to tick off.
  expect(await row("Gabapentin")).toBe("GabapentinDay 7 of 10Since Nov 20, 2026 until Nov 29, 2026Added by a");
  // The finished course is history, with what it came to.
  expect(await row("Cefalexin")).toMatch(/Medication · Nov 1, 2026 to Nov 5, 2026 · 3 of 10 doses given/);

  rtl.fireEvent.click(page.getByRole("button", { name: "Mark Amoxicillin as given" }));
  await rtl.waitFor(async () => expect(await row("Amoxicillin")).toMatch(/2 of 2 given today.*Doses given \(7\)/));
  expect(page.queryByRole("button", { name: "Mark Amoxicillin as given" })).toBeNull();
});

test("the medication form takes a course by its length or its stop date and stores only the dates", async () => {
  const screen = await openCourses("health");
  rtl.fireEvent.click(await page.findByRole("button", { name: "Edit Gabapentin" }));
  const dialog = rtl.within(page.getByRole("dialog", { name: "Edit medication" }));
  const length = dialog.getByLabelText<HTMLInputElement>("Course length");
  const stopped = dialog.getByLabelText<HTMLInputElement>("Stopped");
  // Nov 20 to Nov 29, both counted.
  expect(length.value).toBe("10");
  expect(dialog.getByLabelText<HTMLInputElement>("Doses per day").value).toBe("");

  // A length sets the stop date; a stop date sets the length; no length means no stop date.
  rtl.fireEvent.change(length, { target: { value: "14" } });
  expect(stopped.value).toBe("2026-12-03");
  rtl.fireEvent.change(stopped, { target: { value: "2026-11-27" } });
  expect(length.value).toBe("8");
  rtl.fireEvent.change(length, { target: { value: "" } });
  expect(stopped.value).toBe("");
  rtl.fireEvent.change(length, { target: { value: "7" } });
  expect(stopped.value).toBe("2026-11-26");

  // A length that isn't a whole number of days is refused and leaves the stop date alone.
  rtl.fireEvent.change(length, { target: { value: "1.5" } });
  expect(stopped.value).toBe("2026-11-26");
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(dialog.getByText("Use a whole number of days from 1 to 9999")).toBeTruthy();
  expect(screen.db.select().from(medications).all()[1]).toMatchObject({ drug: "Gabapentin", endDate: "2026-11-29" });
  rtl.fireEvent.change(length, { target: { value: "7" } });

  // Doses per day and a repeat interval don't go together.
  rtl.fireEvent.change(dialog.getByLabelText("Doses per day"), { target: { value: "3" } });
  rtl.fireEvent.change(dialog.getByLabelText("Repeats every"), { target: { value: "1" } });
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(dialog.getByText("Leave empty for a medication that repeats on an interval")).toBeTruthy();

  rtl.fireEvent.change(dialog.getByLabelText("Repeats every"), { target: { value: "" } });
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  // The last day of seven, with three doses to tick off.
  await rtl.waitFor(() =>
    expect(text(page.getByText("Gabapentin").closest("li")!)).toMatch(/Day 7 of 70 of 3 given today.*3 doses a day/),
  );
  const saved = screen.db
    .select()
    .from(medications)
    .all()
    .find((m) => m.drug === "Gabapentin");
  expect(saved).toMatchObject({ startDate: "2026-11-20", endDate: "2026-11-26", dosesPerDay: 3 });
});
