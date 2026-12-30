import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import type { queries, within } from "@testing-library/react/pure";
import { afterAll, afterEach, beforeAll, expect, setSystemTime, test } from "bun:test";
import { analytes, medicationDoses, medications, medicationSupplies } from "../../server/db/schema";
import { startApi } from "../../server/test-support";
import { settled, testQueryClient } from "../test-support";

// Repeating medications, short courses and medication supplies on the dashboard and a pet's Health
// tab, rendered in a DOM and wired to the real API in process. Both screens read the clock, so
// each test sets the day it is.

let rtl: typeof import("@testing-library/react/pure");
let Dashboard: typeof import("./dashboard").Dashboard;
let PetProfile: typeof import("./pet-profile").PetProfile;
let AppShell: typeof import("../components/app-shell").AppShell;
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
  ({ AppShell } = await import("../components/app-shell"));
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

/** The API at noon on Nov 26, 2026 unless told otherwise, with Miso, and Pepper, who has passed away. */
async function start(now = new Date(2026, 10, 26, 12)) {
  setSystemTime(now);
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
  return { ...api, bravecto, milbemax };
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

test("a pet that has passed away is left off the dashboard until it is shown in Settings", async () => {
  const { call, miso, pepper } = await start();
  show("dashboard", miso);
  expect((await page.findAllByRole("heading", { level: 2 })).map(text)).toEqual(["Miso"]);
  expect(page.queryByRole("button", { name: /In memory/ })).toBeNull();
  rtl.cleanup();

  // With no other pet, the page says where the hidden one is rather than "No pets yet".
  await call(`/api/pets/${miso}`, { method: "DELETE" });
  show("dashboard", pepper);
  expect(await page.findByText("No pets to show")).toBeTruthy();
  expect(page.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
});

test("dashboard search and filters narrow the same list and can be cleared together", async () => {
  const { post, call, miso } = await start();
  await post("/api/pets", { ...pet("Scout"), species: "dog", breed: "Beagle" });
  await post(`/api/pets/${miso}/medications`, course("Daily", { startDate: "2026-11-26", dosesPerDay: 1 }));
  await call("/api/me", { method: "PATCH", body: { showDeceasedPets: true } });
  show("dashboard", miso);

  const names = () => page.getAllByRole("heading", { level: 2 }).map(text);
  const search = await page.findByRole("searchbox");
  const find = (value: string) => rtl.fireEvent.change(search, { target: { value } });
  expect(names()).toEqual(["Miso", "Scout", "Pepper"]);
  find("  BEAGle ");
  expect(names()).toEqual(["Scout"]);
  find("cat");
  expect(names()).toEqual(["Miso", "Pepper"]);
  rtl.fireEvent.click(page.getByRole("button", { name: /In memory 1/ }));
  expect(names()).toEqual(["Pepper"]);
  find("miso");
  expect(page.getByText("No matching pets")).toBeTruthy();
  rtl.fireEvent.click(page.getByRole("button", { name: "Show all pets" }));
  expect(names()).toEqual(["Miso", "Scout", "Pepper"]);

  rtl.fireEvent.click(page.getByRole("button", { name: /With alerts 1/ }));
  expect(names()).toEqual(["Miso"]);
  expect(page.getByText("Daily").closest("a")?.getAttribute("href")).toBe(`/pets/${miso}/health`);
  rtl.fireEvent.click(page.getByRole("button", { name: "Mark Daily as given" }));
  expect(await page.findByText("No current alerts")).toBeTruthy();
  expect(page.getByRole("button", { name: /With alerts 0/, pressed: true })).toBeTruthy();
  setSystemTime(new Date(2026, 10, 27, 7));
  rtl.act(() => void document.dispatchEvent(new Event("visibilitychange")));
  expect(names()).toEqual(["Miso"]);
});

test("the dashboard counts a pet once across alerts and links to the matching records", async () => {
  const { post, miso, db } = await start();
  await post(`/api/pets/${miso}/measurements`, { kind: "weight", value: 4000, date: "2026-11-25" });
  await post(`/api/pets/${miso}/vaccinations`, {
    vaccine: "Rabies",
    dateGiven: "2025-11-25",
    dueDate: "2026-11-25",
    lot: null,
    vetId: null,
    notes: null,
  });
  const analyteId = db
    .select()
    .from(analytes)
    .all()
    .find((a) => a.code === "BUN")!.id;
  const report = await post(`/api/pets/${miso}/labs`, {
    date: "2026-11-25",
    source: "in_house",
    lab: "Clinic",
    accession: null,
    notes: null,
    entryId: null,
    vetId: null,
    fileIds: [],
    results: [{ analyteId, valueText: "39", unit: "mg/dL", refLow: 16, refHigh: 37 }],
  });
  show("dashboard", miso);
  rtl.fireEvent.click(await page.findByRole("button", { name: /With alerts 1/ }));
  const destination = (item: string) => page.getByText(item).closest("a")?.getAttribute("href");
  expect(destination("Miso")).toBe(`/pets/${miso}`);
  expect(destination("Miso’s weight")).toBe(`/pets/${miso}/weight`);
  expect(destination("Rabies overdue")).toBe(`/pets/${miso}/health`);
  expect(destination("BUN 39")).toBe(`/pets/${miso}/labs/${report}`);
});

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
  // A medication that doesn't repeat has nothing due, and a dose of it can still be logged.
  const plain = text(page.getByText("Methimazole").closest("li")!);
  expect(plain).toMatch(/^MethimazoleSince Jan 31, 2026Given as neededAdded by aMark as given$/);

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
  // It is given as needed unless a schedule is chosen, and only the chosen one's fields are offered.
  const given = dialog.getByLabelText<HTMLSelectElement>("How it is given");
  expect(given.value).toBe("asNeeded");
  expect(dialog.queryByLabelText("Repeats every")).toBeNull();
  rtl.fireEvent.change(given, { target: { value: "interval" } });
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

test("midnight moves today while the dashboard stays open", async () => {
  await openCourses("dashboard");
  const amoxicillin = async () => text((await page.findByText("Amoxicillin")).closest("li")!);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Mark Amoxicillin as given" }));
  await rtl.waitFor(async () => expect(await amoxicillin()).toMatch(/Day 4 of 10.*2 of 2 given today/));
  expect(page.queryByRole("button", { name: "Mark Amoxicillin as given" })).toBeNull();

  // The next morning the app is looked at again, with nothing new recorded.
  setSystemTime(new Date(2026, 10, 27, 7));
  rtl.act(() => void document.dispatchEvent(new Event("visibilitychange")));
  expect(await amoxicillin()).toMatch(/Day 5 of 10.*0 of 2 given today/);
  expect(page.getByRole("button", { name: "Mark Amoxicillin as given" })).toBeTruthy();
});

test("the Health tab shows a course's progress, ticks off a dose, and sums up a finished course", async () => {
  await openCourses("health");
  const row = async (drug: string) => text((await page.findByText(drug)).closest("li")!);
  expect(await row("Amoxicillin")).toMatch(
    /^AmoxicillinDay 4 of 101 of 2 given today1 dose missedSince Nov 23, 2026 until Dec 2, 20262 doses a day/,
  );
  // An end date alone gives the day count and no doses to count, though one can be logged.
  expect(await row("Gabapentin")).toBe(
    "GabapentinDay 7 of 10Since Nov 20, 2026 until Nov 29, 2026Given as neededAdded by aMark as given",
  );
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
  const given = dialog.getByLabelText<HTMLSelectElement>("How it is given");
  expect(given.value).toBe("asNeeded");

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

  // Doses per day and a repeat interval don't go together: an interval typed and then switched away from is not sent.
  rtl.fireEvent.change(given, { target: { value: "interval" } });
  rtl.fireEvent.change(dialog.getByLabelText("Repeats every"), { target: { value: "1" } });
  rtl.fireEvent.change(given, { target: { value: "daily" } });
  expect(dialog.queryByLabelText("Repeats every")).toBeNull();
  rtl.fireEvent.change(dialog.getByLabelText("Doses per day"), { target: { value: "3" } });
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
  expect(saved).toMatchObject({
    startDate: "2026-11-20",
    endDate: "2026-11-26",
    dosesPerDay: 3,
    repeatEvery: null,
    repeatUnit: null,
  });
});

/**
 * Miso has Methimazole, half a tablet twice a day with 30 counted on Nov 1 (so
 * it runs out Dec 1, inside its week of warning) and one refill left after that one;
 * Benazepril, which ran out on Nov 24 with no refills left; and Atenolol, with
 * months of supply. Pepper has a medication that would have run out.
 */
async function openSupplies(view: View) {
  const api = await start();
  const { post, miso, pepper } = api;
  const supplied = async (petId: number, drug: string, fields: object, supply: object) => {
    const id = await post(`/api/pets/${petId}/medications`, course(drug, { supplyWarnDays: 7, ...fields }));
    await post(`/api/medications/${id}/supplies`, supply);
    return id;
  };
  const daily = { dosesPerDay: 1, amountPerDose: 1 };
  const counted = (quantity: number) => ({ kind: "count", date: "2026-11-20", quantity });
  const methimazole = await supplied(
    miso,
    "Methimazole",
    { dosesPerDay: 2, amountPerDose: 0.5, refillsRemaining: 2 },
    { kind: "refill", date: "2026-11-01", quantity: 30 },
  );
  await supplied(miso, "Benazepril", { ...daily, refillsRemaining: 0 }, counted(4));
  await supplied(miso, "Atenolol", daily, counted(60));
  await supplied(pepper, "Insulin", daily, counted(4));
  show(view, miso);
  const supplies = () => api.db.select().from(medicationSupplies).all();
  const stored = (id: number) =>
    api.db
      .select()
      .from(medications)
      .all()
      .find((m) => m.id === id)!;
  return { ...api, methimazole, supplies, stored };
}

test("the dashboard warns of a supply that is running low or has run out", async () => {
  await openSupplies("dashboard");
  const list = await page.findByRole("list", { name: "Medications running low" });
  // Run out first; nothing for Atenolol, which has months left, or for Pepper, who has passed away.
  expect(rtl.within(list).getAllByRole("listitem").map(text)).toEqual([
    "Benazepril ran out Nov 24, 2026 · prescription needs renewing",
    "Methimazole running low · runs out Dec 1, 2026",
  ]);
  expect(page.getAllByRole("list", { name: "Medications running low" })).toHaveLength(1);
  expect(document.body.textContent).not.toContain("Insulin");
});

test("the Health tab shows when each supply runs out, records a refill, and corrects or removes an entry", async () => {
  const screen = await openSupplies("health");
  const row = async (drug: string) => text((await page.findByText(drug)).closest("li")!);
  expect(await row("Methimazole")).toMatch(
    /Running low · runs out Dec 1, 2026.*30 on hand on Nov 1, 2026 · about 5 left · 0.5 a dose · 1 refill left/,
  );
  expect(await row("Benazepril")).toMatch(/Ran out Nov 24, 2026 · prescription needs renewing.*no refills left/);
  // Far from running out: the date, with no warning.
  expect(await row("Atenolol")).toMatch(/^Atenolol0 of 1 given todayRuns out Jan 19, 2027Since/);

  // A refill today: sixty tablets last sixty days, and it used the last refill.
  rtl.fireEvent.click(page.getByRole("button", { name: "Update Methimazole supply" }));
  const dialog = rtl.within(page.getByRole("dialog", { name: "Update Methimazole supply" }));
  expect(dialog.getByLabelText<HTMLSelectElement>("Entry").value).toBe("refill");
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(dialog.getByText("Use a number from 0, with up to 3 decimals")).toBeTruthy();
  rtl.fireEvent.change(dialog.getByLabelText("Quantity on hand"), { target: { value: "60" } });
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await rtl.waitFor(async () =>
    expect(await row("Methimazole")).toMatch(
      /^Methimazole0 of 2 given todayRuns out Jan 25, 2027.*60 on hand on Nov 26, 2026 · 0.5 a dose · no refills left.*Refills and counts \(2\)/,
    ),
  );
  expect(screen.supplies().at(-1)).toMatchObject({ kind: "refill", date: "2026-11-26", quantity: 60 });
  expect(screen.stored(screen.methimazole).refillsRemaining).toBe(0);

  // Corrected: it was a count, of three and a half tablets. With no refills left, the warning says to renew.
  rtl.fireEvent.click(page.getByRole("button", { name: "Edit Methimazole refill of Nov 26, 2026", hidden: true }));
  const edit = rtl.within(page.getByRole("dialog", { name: "Edit supply entry" }));
  rtl.fireEvent.change(edit.getByLabelText("Entry"), { target: { value: "count" } });
  rtl.fireEvent.change(edit.getByLabelText("Quantity on hand"), { target: { value: "3.5" } });
  rtl.fireEvent.click(edit.getByRole("button", { name: "Save" }));
  await rtl.waitFor(async () =>
    expect(await row("Methimazole")).toMatch(
      /Running low · runs out Nov 29, 2026 · prescription needs renewing.*3.5 on hand/,
    ),
  );

  // An entry can't be dated after today.
  rtl.fireEvent.click(page.getByRole("button", { name: "Edit Methimazole count of Nov 26, 2026", hidden: true }));
  const again = rtl.within(page.getByRole("dialog", { name: "Edit supply entry" }));
  rtl.fireEvent.change(again.getByLabelText("Date"), { target: { value: "2026-11-27" } });
  rtl.fireEvent.click(again.getByRole("button", { name: "Save" }));
  expect(again.getByText("Can't be in the future")).toBeTruthy();

  // Removed: the refill before it is what is on hand again.
  rtl.fireEvent.click(again.getByRole("button", { name: "Delete" }));
  rtl.fireEvent.click(again.getByRole("button", { name: "Confirm delete" }));
  await rtl.waitFor(async () =>
    expect(await row("Methimazole")).toMatch(
      /runs out Dec 1, 2026.*30 on hand on Nov 1, 2026.*Refills and counts \(1\)/,
    ),
  );
  expect(screen.supplies()).toHaveLength(4);
});

test("the medication form takes the usual dose, the refills and the days of warning as typed", async () => {
  const screen = await openSupplies("health");
  rtl.fireEvent.click(await page.findByRole("button", { name: "Edit Atenolol" }));
  const dialog = rtl.within(page.getByRole("dialog", { name: "Edit medication" }));
  const input = (label: string) => dialog.getByLabelText<HTMLInputElement>(label);
  expect(input("Usual dose").value).toBe("1");
  expect(input("Refills remaining").value).toBe("");
  expect(input("Warn when supply is under").value).toBe("7");

  rtl.fireEvent.change(input("Usual dose"), { target: { value: "0.25" } });
  rtl.fireEvent.change(input("Refills remaining"), { target: { value: "3" } });
  rtl.fireEvent.change(input("Warn when supply is under"), { target: { value: "" } });
  // Off unless asked for, so a daily medication does not fill the timeline.
  expect(input("Show doses given on the timeline").checked).toBe(false);
  rtl.fireEvent.click(input("Show doses given on the timeline"));
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  // Sixty tablets at a quarter a day last 240 days from the count.
  await rtl.waitFor(() =>
    expect(text(page.getByText("Atenolol").closest("li")!)).toMatch(
      /Runs out Jul 18, 2027.*60 on hand on Nov 20, 2026 · about 58.5 left · 0.25 a dose · 3 refills left/,
    ),
  );
  const saved = screen.db
    .select()
    .from(medications)
    .all()
    .find((m) => m.drug === "Atenolol");
  expect(saved).toMatchObject({
    amountPerDose: 0.25,
    refillsRemaining: 3,
    supplyWarnDays: null,
    dosesOnTimeline: true,
  });
});

test("a dose marked as given carries the time, which everyone sees and which can be corrected", async () => {
  const screen = await open("health");
  const row = async () => text((await page.findByText("Methimazole")).closest("li")!);
  // Noon on Nov 26, by the browser's clock.
  rtl.fireEvent.click(await page.findByRole("button", { name: "Mark Methimazole as given" }));
  await rtl.waitFor(async () => expect(await row()).toContain("Given today at 12:00 PM by a"));
  expect(screen.doses().at(-1)).toMatchObject({ date: "2026-11-26", time: "12:00" });
  expect(await row()).toMatch(/Doses given \(1\)Nov 26, 2026 at 12:00 PM · a/);

  // A second dose the same day is listed after the first; the first is corrected to the morning.
  // Minutes later: the test sign-in lasts five.
  setSystemTime(new Date(2026, 10, 26, 12, 3));
  rtl.fireEvent.click(page.getByRole("button", { name: "Mark Methimazole as given" }));
  await rtl.waitFor(async () => expect(await row()).toContain("Given today at 12:00 PM by a, at 12:03 PM by a"));
  rtl.fireEvent.click(page.getAllByRole("button", { name: "Edit Methimazole dose of Nov 26, 2026", hidden: true })[1]!);
  const dialog = rtl.within(page.getByRole("dialog", { name: "Edit dose" }));
  expect((dialog.getByLabelText("Time given") as HTMLInputElement).value).toBe("12:00");
  rtl.fireEvent.change(dialog.getByLabelText("Time given"), { target: { value: "08:10" } });
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await rtl.waitFor(async () => expect(await row()).toContain("Given today at 8:10 AM by a, at 12:03 PM by a"));

  // A dose logged before times were kept reads as a day alone.
  expect(text(page.getByText("Bravecto").closest("li")!)).toMatch(/Doses given \(1\)Oct 20, 2026 · a/);
});

test("a dose marked without a connection is refused at once, not logged later with the wrong time", async () => {
  const { post, miso, doses } = await start();
  await post(`/api/pets/${miso}/medications`, course("Methimazole"));
  show("health", miso);
  const mark = await page.findByRole("button", { name: "Mark Methimazole as given" });
  const connected = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new TypeError("Failed to fetch"))) as unknown as typeof fetch;
  onlineManager.setOnline(false);
  try {
    rtl.fireEvent.click(mark);
    expect((await page.findByRole("alert")).textContent).toBe("Failed to fetch");
  } finally {
    globalThis.fetch = connected;
    onlineManager.setOnline(true);
  }
  expect(doses()).toEqual([]);
  // Tapped again later, it is that tap's time.
  setSystemTime(new Date(2026, 10, 26, 12, 3));
  rtl.fireEvent.click(mark);
  await rtl.waitFor(() => expect(doses()).toMatchObject([{ date: "2026-11-26", time: "12:03" }]));
});

test("interaction rules are set on the medication form, shown from both sides, and warn before a dose", async () => {
  const screen = await open("health");
  const row = async (drug: string) => text((await page.findByText(drug)).closest("li")!);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Edit Methimazole" }));
  const dialog = rtl.within(page.getByRole("dialog", { name: "Edit medication" }));
  // Every other medication of the pet is offered, none with a rule yet.
  expect((dialog.getByLabelText("Bravecto") as HTMLSelectElement).value).toBe("none");
  expect(dialog.queryByLabelText("Methimazole")).toBeNull();
  rtl.fireEvent.change(dialog.getByLabelText("Bravecto"), { target: { value: "never" } });
  // Hours apart needs the hours.
  rtl.fireEvent.change(dialog.getByLabelText("Milbemax"), { target: { value: "hours" } });
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(dialog.getByText("Use a whole number of hours from 1 to 720")).toBeTruthy();
  rtl.fireEvent.change(dialog.getByLabelText("Hours apart from Milbemax"), { target: { value: "6" } });
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));

  // Both are being given, so never-together is a standing warning on each; the hours are a line on each.
  await rtl.waitFor(async () =>
    expect(await row("Methimazole")).toMatch(
      /^MethimazoleNot to be given with Bravecto.*Keep 6 hours apart from Milbemax/,
    ),
  );
  expect(await row("Bravecto")).toContain("Not to be given with Methimazole");
  expect(await row("Milbemax")).toContain("Keep 6 hours apart from Methimazole");

  // The form opens with the rules as saved, from the other side too; "No rule" removes one.
  rtl.fireEvent.click(page.getByRole("button", { name: "Edit Milbemax" }));
  const other = rtl.within(page.getByRole("dialog", { name: "Edit medication" }));
  expect((other.getByLabelText("Hours apart from Methimazole") as HTMLInputElement).value).toBe("6");
  rtl.fireEvent.click(other.getByRole("button", { name: "Cancel" }));

  // Milbemax at noon; Methimazole minutes later is held back with the reason.
  rtl.fireEvent.click(page.getByRole("button", { name: "Mark Milbemax as given" }));
  await rtl.waitFor(async () => expect(await row("Milbemax")).toContain("Given today at 12:00 PM by a"));
  setSystemTime(new Date(2026, 10, 26, 12, 3));
  rtl.fireEvent.click(page.getByRole("button", { name: "Mark Methimazole as given" }));
  const warning = await page.findByRole("alert");
  expect(text(warning)).toBe(
    "Methimazole was not marked as given" +
      "Keep 6 hours apart from Milbemax, which a gave on Nov 26, 2026 at 12:00 PM." +
      "Give anywayCancel",
  );
  expect(screen.doses()).toHaveLength(3);
  // Cancel logs nothing; giving it anyway logs it at the time of that press.
  rtl.fireEvent.click(page.getByRole("button", { name: "Don't give Methimazole" }));
  expect(page.queryByRole("alert")).toBeNull();
  rtl.fireEvent.click(page.getByRole("button", { name: "Mark Methimazole as given" }));
  rtl.fireEvent.click(await page.findByRole("button", { name: "Give Methimazole anyway" }));
  await rtl.waitFor(async () => expect(await row("Methimazole")).toContain("Given today at 12:03 PM by a"));
  expect(screen.doses().at(-1)).toMatchObject({ date: "2026-11-26", time: "12:03" });

  // Correcting that dose to another broken time warns too, and saving again keeps it.
  rtl.fireEvent.click(page.getByRole("button", { name: "Edit Methimazole dose of Nov 26, 2026", hidden: true }));
  const dose = rtl.within(page.getByRole("dialog", { name: "Edit dose" }));
  rtl.fireEvent.change(dose.getByLabelText("Time given"), { target: { value: "13:00" } });
  rtl.fireEvent.click(dose.getByRole("button", { name: "Save" }));
  expect(text(await dose.findByRole("alert"))).toMatch(
    /^Keep 6 hours apart from Milbemax.*Save again to keep the dose as it is\./,
  );
  expect(screen.doses().at(-1)).toMatchObject({ time: "12:03" });
  // The warning was about 13:00: another time is judged afresh, not let through by a second save.
  rtl.fireEvent.change(dose.getByLabelText("Time given"), { target: { value: "12:30" } });
  expect(dose.queryByRole("alert")).toBeNull();
  rtl.fireEvent.click(dose.getByRole("button", { name: "Save" }));
  await dose.findByRole("alert");
  expect(screen.doses().at(-1)).toMatchObject({ time: "12:03" });
  rtl.fireEvent.click(dose.getByRole("button", { name: "Save" }));
  await rtl.waitFor(async () => expect(await row("Methimazole")).toContain("Given today at 12:30 PM by a"));

  // A rule someone else sets while this form is open is not on the page; saving the form leaves it alone.
  rtl.fireEvent.click(page.getByRole("button", { name: "Edit Bravecto" }));
  const stale = rtl.within(page.getByRole("dialog", { name: "Edit medication" }));
  const { milbemax } = screen;
  await screen.call(`/api/medications/${milbemax}`, {
    method: "PUT",
    body: course("Milbemax", {
      repeatEvery: 3,
      repeatUnit: "month",
      interactions: [{ medicationId: screen.bravecto, hoursApart: 48 }],
    }),
  });
  rtl.fireEvent.change(stale.getByLabelText("Notes"), { target: { value: "On the neck" } });
  rtl.fireEvent.click(stale.getByRole("button", { name: "Save" }));
  await rtl.waitFor(async () => expect(await row("Bravecto")).toContain("On the neck"));
  expect(await row("Bravecto")).toMatch(/Not to be given with Methimazole.*Keep 48 hours apart from Milbemax/);

  // Setting a rule back to "No rule" removes it from both medications.
  rtl.fireEvent.click(page.getByRole("button", { name: "Edit Methimazole" }));
  const again = rtl.within(page.getByRole("dialog", { name: "Edit medication" }));
  expect((again.getByLabelText("Bravecto") as HTMLSelectElement).value).toBe("never");
  rtl.fireEvent.change(again.getByLabelText("Bravecto"), { target: { value: "none" } });
  rtl.fireEvent.click(again.getByRole("button", { name: "Save" }));
  await rtl.waitFor(async () => expect(await row("Bravecto")).not.toContain("Not to be given"));
  expect(await row("Methimazole")).toContain("Keep 6 hours apart from Milbemax");
});

/** Opens the "Log a dose" panel from the page at `path`. */
async function openPanel(path: string) {
  const route = memoryLocation({ path });
  page = rtl.within(document.body);
  rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <wouter.Router hook={route.hook} searchHook={route.searchHook}>
        <AppShell>{null}</AppShell>
      </wouter.Router>
    </QueryClientProvider>,
  );
  // One in the sidebar and one in the phone's top bar; the DOM here has no styles to hide either.
  rtl.fireEvent.click(page.getAllByRole("button", { name: "Log a dose" })[0]!);
  const panel = rtl.within(page.getByRole("dialog", { name: "Log a dose" }));
  await panel.findByLabelText("Pet");
  const pick = (label: string, option: string) => {
    const select = panel.getByLabelText<HTMLSelectElement>(label);
    const found = [...select.options].find((o) => o.text === option);
    if (!found) throw new Error(`${label} offers ${options(label).join(", ")}`);
    rtl.fireEvent.change(select, { target: { value: found.value } });
  };
  const options = (label: string) => [...panel.getByLabelText<HTMLSelectElement>(label).options].map((o) => o.text);
  const chosen = (label: string) => panel.getByLabelText<HTMLSelectElement>(label).selectedOptions[0]?.text;
  const submit = () => rtl.fireEvent.click(panel.getByRole("button", { name: "Log dose" }));
  return { panel, pick, options, chosen, submit };
}

test("the side panel logs a dose from picks of pet, medication, dose and time", async () => {
  const { post, miso, doses } = await start();
  const methimazole = await post(`/api/pets/${miso}/medications`, course("Methimazole", { dose: "2.5 mg" }));
  await post(`/api/pets/${miso}/medications`, course("Atenolol"));
  await post(`/api/pets/${miso}/medications`, course("Cefalexin", { endDate: "2026-02-10" }));
  await post(`/api/medications/${methimazole}/doses`, {
    date: "2026-11-25",
    time: "22:00",
    dose: "1.25 mg",
    notes: "",
  });
  await post(`/api/medications/${methimazole}/doses`, { date: "2026-11-25", time: "09:00", notes: "" });
  await post(`/api/medications/${methimazole}/doses`, { date: "2026-11-25", notes: "" });

  const { panel, pick, options, chosen, submit } = await openPanel("/");
  // Pepper has passed away. With no pet's page open nothing is assumed.
  expect(options("Pet")).toEqual(["Choose a pet", "Miso"]);
  await panel.findByLabelText("Medication");
  expect(options("Medication")).toEqual(["Choose a medication", "Atenolol", "Methimazole", "Cefalexin"]);
  expect(chosen("Medication")).toBe("Choose a medication");
  submit();
  expect(panel.getByText("Choose a medication", { selector: "p" })).toBeTruthy();
  expect(doses()).toHaveLength(3);

  // Only amounts the household has entered are offered, the label's first and already picked.
  pick("Medication", "Methimazole");
  expect(options("Dose")).toEqual(["2.5 mg (usual)", "1.25 mg", "Another amount…"]);
  expect(chosen("Time")).toBe("Now");
  // Now is when it is logged, not when the panel was opened.
  setSystemTime(new Date(2026, 10, 26, 12, 3));
  submit();
  expect((await panel.findByText(/^Logged/)).textContent).toBe("Logged Methimazole, 2.5 mg · Nov 26, 2026 at 12:03 PM");
  expect(doses().at(-1)).toMatchObject({
    medicationId: methimazole,
    date: "2026-11-26",
    time: "12:03",
    dose: "2.5 mg",
  });
  const recent = () =>
    rtl
      .within(panel.getByRole("list", { name: "Given to Miso in the last 24 hours" }))
      .getAllByRole("listitem")
      .map(text);
  await rtl.waitFor(() => expect(recent()[0]).toBe("Methimazole · 2.5 mg12:03 PM · a"));
  // Yesterday evening's still counts; yesterday morning's is over a day ago, and one with no time isn't guessed at.
  expect(recent().slice(1)).toEqual(["Methimazole · 1.25 mgYesterday · 10:00 PM · a"]);
  // Ready for the next, with nothing picked: a second press logs nothing.
  expect(chosen("Medication")).toBe("Choose a medication");
  submit();
  expect(doses()).toHaveLength(4);

  // One with no dose on its label, typed in, given a while ago.
  pick("Medication", "Atenolol");
  rtl.fireEvent.change(panel.getByLabelText("Amount given"), { target: { value: "half a tablet" } });
  pick("Time", "1 hour ago");
  submit();
  await rtl.waitFor(() =>
    expect(doses().at(-1)).toMatchObject({ date: "2026-11-26", time: "11:03", dose: "half a tablet" }),
  );
});

test("the side panel starts on the open pet and its only medication, and takes a typed time", async () => {
  const { post, miso, doses } = await start();
  const zeus = await post("/api/pets", pet("Zeus"));
  await post(`/api/pets/${zeus}/medications`, course("Gabapentin", { dose: "50 mg" }));
  const { panel, pick, chosen, submit } = await openPanel(`/pets/${zeus}/weight`);
  expect(chosen("Pet")).toBe("Zeus");
  await panel.findByLabelText("Medication");
  expect(chosen("Medication")).toBe("Gabapentin");

  pick("Time", "Another time…");
  rtl.fireEvent.change(panel.getByLabelText("Date given"), { target: { value: "2026-11-27" } });
  submit();
  expect(panel.getByText("Can't be in the future")).toBeTruthy();
  rtl.fireEvent.change(panel.getByLabelText("Date given"), { target: { value: "2026-11-25" } });
  rtl.fireEvent.change(panel.getByLabelText("Time given"), { target: { value: "21:30" } });
  submit();
  await rtl.waitFor(() => expect(doses()).toMatchObject([{ date: "2026-11-25", time: "21:30", dose: "50 mg" }]));

  // A pet with nothing on record is sent to where a medication is added.
  pick("Pet", "Miso");
  expect((await panel.findByRole("link", { name: "Miso's page" })).getAttribute("href")).toBe(`/pets/${miso}/health`);
});

test("the side panel warns of a broken rule and of a day's doses already given", async () => {
  const { post, miso, doses } = await start();
  const sucralfate = await post(`/api/pets/${miso}/medications`, course("Sucralfate", { dosesPerDay: 1 }));
  const methimazole = await post(
    `/api/pets/${miso}/medications`,
    course("Methimazole", { interactions: [{ medicationId: sucralfate, hoursApart: 2 }] }),
  );
  await post(`/api/medications/${sucralfate}/doses`, { date: "2026-11-26", time: "11:30", notes: "" });
  const { panel, pick, submit } = await openPanel(`/pets/${miso}`);
  await panel.findByLabelText("Medication");
  pick("Medication", "Sucralfate");
  expect(panel.getByText("Today's dose is already logged.")).toBeTruthy();

  pick("Medication", "Methimazole");
  submit();
  expect(text(await panel.findByRole("alert"))).toContain("Methimazole was not logged");
  expect(doses()).toHaveLength(1);
  // The warning is about that dose; picking another time asks again.
  pick("Time", "15 minutes ago");
  expect(panel.queryByRole("alert")).toBeNull();
  submit();
  rtl.fireEvent.click(await panel.findByRole("button", { name: "Give anyway" }));
  await rtl.waitFor(() => expect(doses().at(-1)).toMatchObject({ medicationId: methimazole, time: "11:45" }));
});

test("a new medication says what its doses are measured in, and logging one starts on its usual dose", async () => {
  const { post, miso, db, doses } = await start();
  const saved = () => db.select().from(medications).all().at(-1);
  show("health", miso);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Add record" }));
  rtl.fireEvent.click(
    rtl.within(page.getByRole("dialog", { name: "Add record" })).getByRole("button", { name: /^Medication/ }),
  );
  const form = rtl.within(page.getByRole("dialog", { name: "Add medication" }));
  const set = (label: string, value: string) => rtl.fireEvent.change(form.getByLabelText(label), { target: { value } });
  const offered = () => [...form.getByLabelText<HTMLSelectElement>("Usual dose").options].map((o) => o.text);
  set("Medication", "Methimazole");
  set("Strength on the label", "2.5 mg");
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  expect(form.getByText("Choose how a dose is measured")).toBeTruthy();
  expect(saved()).toBeUndefined();

  set("Measured in", "ml");
  expect(offered().slice(0, 4)).toEqual(["Not set", "0.25 ml", "0.5 ml", "0.75 ml"]);
  set("Usual dose", "0.75");
  // An amount in ml means nothing in pills, so it goes with the unit.
  set("Measured in", "pill");
  expect(form.getByLabelText<HTMLSelectElement>("Usual dose").value).toBe("");
  expect(offered().slice(0, 7)).toEqual([
    "Not set",
    "1/4 pill",
    "1/2 pill",
    "3/4 pill",
    "1 pill",
    "1 1/2 pills",
    "2 pills",
  ]);
  set("Usual dose", "0.5");
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  await rtl.waitFor(() => expect(saved()).toMatchObject({ doseUnit: "pill", amountPerDose: 0.5, dose: "2.5 mg" }));
  const row = async () => text((await page.findByText("Methimazole")).closest("li")!);
  expect(await row()).toContain("1/2 pill (2.5 mg)");
  // With a usual dose and no schedule it is given as needed, and its supply can be counted.
  expect(page.getByRole("button", { name: "Update Methimazole supply" })).toBeTruthy();
  await settled(rtl.cleanup);

  await post(`/api/pets/${miso}/medications`, course("Amoxicillin", { doseUnit: "ml", dose: "50 mg/ml" }));
  const { panel, pick, options, chosen, submit } = await openPanel(`/pets/${miso}`);
  await panel.findByLabelText("Medication");
  pick("Medication", "Methimazole");
  expect(chosen("Dose")).toBe("1/2 pill (usual)");
  // Strayed from this once; the usual dose stays as it was.
  pick("Dose", "1 pill");
  submit();
  await rtl.waitFor(() => expect(doses().at(-1)).toMatchObject({ dose: "1 pill" }));
  await panel.findByText(/^Logged Methimazole, 1 pill/);
  pick("Medication", "Methimazole");
  expect(chosen("Dose")).toBe("1/2 pill (usual)");

  // With no usual dose none is assumed, least of all the first in the list.
  pick("Medication", "Amoxicillin");
  expect(options("Dose").slice(0, 3)).toEqual(["Choose the dose", "0.25 ml", "0.5 ml"]);
  submit();
  expect(panel.getByText("Choose the dose", { selector: "p" })).toBeTruthy();
  pick("Dose", "Another amount…");
  submit();
  expect(panel.getByText("Enter a number above 0")).toBeTruthy();
  rtl.fireEvent.change(panel.getByLabelText("Amount in ml"), { target: { value: "0.0625" } });
  submit();
  // Kept as typed, never rounded.
  await rtl.waitFor(() => expect(doses().at(-1)).toMatchObject({ dose: "0.0625 ml" }));
  expect(doses()).toHaveLength(2);
});

test("the last day's doses are all listed on the night after the clocks go forward", async () => {
  const zone = process.env.TZ;
  process.env.TZ = "Europe/London";
  try {
    // 24 hours before half past midnight on the 30th is 23:30 on the 28th: the 29th had only 23 hours.
    const { post, miso } = await start(new Date(2026, 2, 30, 0, 30));
    const id = await post(`/api/pets/${miso}/medications`, course("Methimazole"));
    for (const [date, time] of [
      ["2026-03-28", "23:00"],
      ["2026-03-28", "23:45"],
      ["2026-03-29", "20:00"],
    ]) {
      await post(`/api/medications/${id}/doses`, { date, time, notes: "" });
    }
    const { panel } = await openPanel(`/pets/${miso}`);
    const list = await panel.findByRole("list", { name: "Given to Miso in the last 24 hours" });
    expect(rtl.within(list).getAllByRole("listitem").map(text)).toEqual([
      "MethimazoleYesterday · 8:00 PM · a",
      "MethimazoleMar 28, 2026 · 11:45 PM · a",
    ]);
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("a dose's amount is in its log, survives a correction to its notes, and can be corrected itself", async () => {
  const { post, miso, doses } = await start();
  const id = await post(`/api/pets/${miso}/medications`, course("Methimazole"));
  await post(`/api/medications/${id}/doses`, { date: "2026-11-26", time: "08:00", dose: "1/2 pill", notes: "" });
  show("health", miso);
  const row = async () => text((await page.findByText("Methimazole")).closest("li")!);
  expect(await row()).toContain("Nov 26, 2026 at 8:00 AM · 1/2 pill · a");
  const correct = (label: string, value: string) => {
    rtl.fireEvent.click(page.getByRole("button", { name: "Edit Methimazole dose of Nov 26, 2026", hidden: true }));
    const dialog = rtl.within(page.getByRole("dialog", { name: "Edit dose" }));
    expect(dialog.getByLabelText<HTMLInputElement>("Dose").value).toBe("1/2 pill");
    rtl.fireEvent.change(dialog.getByLabelText(label), { target: { value } });
    rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  };
  correct("Notes", "With food");
  await rtl.waitFor(async () => expect(await row()).toContain("With food"));
  expect(doses()).toMatchObject([{ dose: "1/2 pill", notes: "With food" }]);
  correct("Dose", "1 pill");
  await rtl.waitFor(async () => expect(await row()).toContain("8:00 AM · 1 pill · a"));
  expect(doses()).toMatchObject([{ dose: "1 pill", notes: "With food" }]);
});

test("a medication given as needed is added with what is on hand, counts down by the doses logged and is recounted", async () => {
  const { miso, db } = await start();
  const supplies = () => db.select().from(medicationSupplies).all();
  show("health", miso);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Add record" }));
  rtl.fireEvent.click(
    rtl.within(page.getByRole("dialog", { name: "Add record" })).getByRole("button", { name: /^Medication/ }),
  );
  const form = rtl.within(page.getByRole("dialog", { name: "Add medication" }));
  const set = (label: string, value: string) => rtl.fireEvent.change(form.getByLabelText(label), { target: { value } });
  set("Medication", "Trazodone");
  set("Measured in", "pill");
  // A new medication is given as needed until a schedule is chosen; an interval has no supply to count.
  expect(form.getByLabelText<HTMLSelectElement>("How it is given").value).toBe("asNeeded");
  set("How it is given", "interval");
  expect(form.queryByLabelText("Quantity on hand")).toBeNull();
  set("How it is given", "asNeeded");
  expect(form.queryByLabelText("Doses per day")).toBeNull();
  // The warning is in doses left, there being no days to count.
  expect(form.getByText("In doses left. Leave empty for no warning.")).toBeTruthy();
  set("Quantity on hand", "-1");
  set("Warn when supply is under", "3");
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  expect(form.getByText("Use a number from 0, with up to 3 decimals")).toBeTruthy();
  // A quantity is counted down by the usual dose, so one is asked for.
  expect(form.getByText("Enter the usual dose, which the supply is counted by")).toBeTruthy();
  set("Usual dose", "0.5");
  set("Quantity on hand", "3");
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));

  const row = async () => text((await page.findByText("Trazodone")).closest("li")!);
  await rtl.waitFor(async () =>
    expect(await row()).toMatch(
      /^Trazodone3 left · 6 doses · 1\/2 pill.*Given as needed3 on hand on Nov 26, 2026 · 1\/2 pill a dose/,
    ),
  );
  expect(db.select().from(medications).all().at(-1)).toMatchObject({
    repeatEvery: null,
    dosesPerDay: null,
    supplyWarnDoses: 3,
  });
  expect(supplies()).toMatchObject([{ kind: "count", date: "2026-11-26", quantity: 3 }]);

  // Each dose logged after the count takes the usual dose off it; with three doses left it is low. Minutes apart: the test sign-in lasts five.
  for (const [minute, left] of [
    [1, /^Trazodone2.5 left · 5 doses.*last given Nov 26, 2026/],
    [2, /^Trazodone2 left · 4 doses/],
    [3, /^TrazodoneRunning low · 1.5 left · 3 doses/],
  ] as const) {
    setSystemTime(new Date(2026, 10, 26, 12, minute));
    rtl.fireEvent.click(page.getByRole("button", { name: "Mark Trazodone as given" }));
    await rtl.waitFor(async () => expect(await row()).toMatch(left));
  }

  // One was dropped: a count says what is really there, against what the app expected, and is counted from afresh.
  rtl.fireEvent.click(page.getByRole("button", { name: "Update Trazodone supply" }));
  const dialog = rtl.within(page.getByRole("dialog", { name: "Update Trazodone supply" }));
  expect(dialog.queryByText(/should be left/)).toBeNull();
  rtl.fireEvent.change(dialog.getByLabelText("Entry"), { target: { value: "count" } });
  expect(dialog.getByText(/^About 1.5 should be left by the last entry\./)).toBeTruthy();
  rtl.fireEvent.change(dialog.getByLabelText("Quantity on hand"), { target: { value: "0.25" } });
  setSystemTime(new Date(2026, 10, 26, 12, 4));
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  // Less than one usual dose is none to give.
  await rtl.waitFor(async () =>
    expect(await row()).toMatch(/^TrazodoneNone left.*0.25 on hand on Nov 26, 2026 · 1\/2 pill/),
  );
  expect(page.getByRole("button", { name: "Mark Trazodone as given" })).toBeTruthy();
  await settled(rtl.cleanup);

  show("dashboard", miso);
  expect(text(await page.findByText("Trazodone none left"))).toBe("Trazodone none left");
});
