import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { queries, within } from "@testing-library/react/pure";
import { afterAll, afterEach, beforeAll, expect, setSystemTime, test } from "bun:test";
import { medicationDoses } from "../../server/db/schema";
import { startApi } from "../../server/test-support";

// Repeating medications on the dashboard and a pet's Health tab, rendered in a
// DOM and wired to the real API in process. Both screens read the clock, so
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

afterEach(() => {
  rtl.cleanup();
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

/**
 * The dashboard, or Miso's Health tab, at noon on Nov 26, 2026. Miso has
 * Bravecto every month (last given Oct 20, so overdue since Nov 20), Milbemax
 * every 3 months (last given Sep 10, so due Dec 10) and Methimazole, which
 * doesn't repeat. Pepper has passed away with a monthly treatment never given.
 */
async function open(view: "dashboard" | "health") {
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

  const route = memoryLocation({ path: view === "dashboard" ? "/" : `/pets/${miso}/health` });
  page = rtl.within(document.body);
  rtl.render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <wouter.Router hook={route.hook} searchHook={route.searchHook}>
        {view === "dashboard" ? <Dashboard /> : <PetProfile id={miso} tab="health" />}
      </wouter.Router>
    </QueryClientProvider>,
  );
  const doses = () => api.db.select().from(medicationDoses).all();
  return { ...api, bravecto, doses };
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
