import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { QueryClientProvider } from "@tanstack/react-query";
import type { queries, within } from "@testing-library/react/pure";
import { afterAll, afterEach, beforeAll, expect, setSystemTime, test } from "bun:test";
import { eq } from "drizzle-orm";
import { appointments, entries } from "../../server/db/schema";
import { startApi } from "../../server/test-support";
import { settled, testQueryClient } from "../test-support";

// The Calendar screen rendered in a DOM and wired to the real API in process.
// The screen takes its `today` as a prop, so each test names the day it is.
// Without a stylesheet both layouts are in the document, so the tests read the
// agenda (the phone's list) and the "Needs attention" block by name.

let rtl: typeof import("@testing-library/react/pure");
let Calendar: typeof import("./calendar").Calendar;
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
  GlobalRegistrator.register({ url: "http://whiskerfile.test/calendar" });
  Object.assign(globalThis, native);
  rtl = await import("@testing-library/react/pure");
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  ({ Calendar } = await import("./calendar"));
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

const TODAY = "2026-11-26";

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
const VET = { name: "", clinic: "", phone: "", email: "", address: "", website: "", notes: "" };
const booked = (date: string, time: string, reason: string) => ({ date, time, vetId: null, reason, notes: "" });

/** The month view of TODAY's month; the bare address is today's Day view. */
const MONTH = `/calendar?month=${TODAY.slice(0, 7)}`;

/**
 * The Calendar on `today` (null: whatever the clock says) at `address` (November's month view unless given), or
 * Miso's page (`view` "pet", always on the clock's day), for a household with Miso (a vaccine
 * overdue since October, a visit on Nov 20 and one on Dec 8), Zeus (a course
 * ending Nov 30) and Pepper, who has passed away but still has rows.
 */
async function open(
  today: string | null = TODAY,
  address = MONTH,
  view: "calendar" | "pet" = "calendar",
  /** Records added to Miso before the screen is shown. */
  more?: (post: (path: string, body: object) => Promise<number>, miso: number) => Promise<void>,
) {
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
  const zeus = await post("/api/pets", pet("Zeus"));
  const pepper = await post("/api/pets", pet("Pepper", "2022-01-12"));
  const dose = { vaccine: "Rabies", dateGiven: "2025-10-22", dueDate: "2026-10-22", lot: "", vetId: null, notes: "" };
  await post(`/api/pets/${miso}/vaccinations`, dose);
  await post(`/api/pets/${pepper}/vaccinations`, { ...dose, dateGiven: "2019-06-01", dueDate: "2020-06-01" });
  await post(`/api/pets/${zeus}/medications`, {
    drug: "Amoxicillin",
    dose: "",
    frequency: "",
    startDate: "2026-11-20",
    endDate: "2026-11-30",
    reason: "",
    notes: "",
  });
  const recheck = await post(`/api/pets/${miso}/appointments`, booked("2026-11-20", "", "Blood pressure recheck"));
  const vet = await post("/api/vets", { ...VET, name: "Dr. Okafor" });
  await post(`/api/pets/${miso}/appointments`, { ...booked("2026-12-08", "14:30", "Thyroid recheck"), vetId: vet });
  await post(`/api/pets/${pepper}/appointments`, booked("2026-11-27", "", "Pepper's check-up"));
  await more?.(post, miso);

  // An address held in memory: the router's own listens to the window it was
  // first imported under, which is another test file's.
  const route = memoryLocation({ path: address, record: true });
  page = rtl.within(document.body);
  rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <wouter.Router hook={route.hook} searchHook={route.searchHook}>
        {view === "calendar" ? <Calendar today={today ?? undefined} /> : <PetProfile id={miso} />}
      </wouter.Router>
    </QueryClientProvider>,
  );
  /** Every address visited, oldest first. */
  const visited = route.history!;
  // The pet filter fills in once the calendar has loaded; a pet's page lists its appointments.
  // (An appointment's form opened by the address lists the pets too.)
  if (view === "calendar") await page.findAllByRole("option", { name: "Miso" });
  else await page.findByRole("list", { name: "Appointments" });

  const texts = (list: HTMLElement) => rtl.within(list).queryAllByRole("listitem");
  /** The agenda as text: each day's heading followed by its events. */
  const agenda = () =>
    [...page.getByRole("list", { name: "Agenda" }).children].map((day) => day.textContent!.replace(/\s+/g, " "));
  const attention = () => page.queryByRole("region", { name: "Needs attention" });
  const inAgenda = () => rtl.within(page.getByRole("list", { name: "Agenda" }));
  const dialog = (name: string) => rtl.within(page.getByRole("dialog", { name }));
  return { ...api, miso, zeus, vet, recheck, visited, texts, agenda, attention, inAgenda, dialog };
}

test("the month lists living pets' events, and what is late is called out", async () => {
  const screen = await open();

  expect(page.getByRole("heading", { level: 2, name: /November 2026/ })).toBeTruthy();
  const agenda = screen.agenda();
  expect(agenda).toHaveLength(2);
  expect(agenda[0]).toMatch(/Nov(ember)? 20.*Blood pressure recheck.*Miso.*Not recorded/);
  expect(agenda[1]).toMatch(/Nov(ember)? 30.*Amoxicillin: last day.*Zeus/);
  // Nothing for Pepper, who has passed away, in the list or the filter.
  expect(document.body.textContent).not.toContain("Pepper");

  // Late across every month, oldest first: October's vaccine is listed while November is shown.
  const late = screen.texts(screen.attention()!).map((item) => item.textContent);
  expect(late).toHaveLength(2);
  expect(late[0]).toMatch(/Rabies due.*Miso.*Oct.*22.*Overdue/);
  expect(late[1]).toMatch(/Blood pressure recheck.*Miso.*Nov.*20.*Not recorded/);
});

test("the calendar opens when the browser's language is not a tag Intl.Locale accepts", async () => {
  // Chromium reports the POSIX locale this way; the week's first day comes from the resolved locale instead.
  Object.defineProperty(navigator, "language", { value: "en-US@posix", configurable: true });
  try {
    await open();
    expect(rtl.within(page.getByRole("table", { name: "Month" })).getAllByRole("columnheader")).toHaveLength(7);
  } finally {
    delete (navigator as { language?: string }).language;
  }
});

test("what is late depends only on the day the browser says it is", async () => {
  // The same records a month and a half earlier: nothing is late yet.
  const screen = await open("2026-10-10", "/calendar?month=2026-10");
  expect(page.getByRole("heading", { level: 2, name: /October 2026/ })).toBeTruthy();
  expect(screen.attention()).toBeNull();
  expect(screen.agenda()).toHaveLength(1);
  expect(screen.agenda()[0]).toMatch(/Oct(ober)? 22.*Rabies due.*Miso$/);
});

test("the month comes from the address and steps with the buttons", async () => {
  const screen = await open(TODAY, "/calendar?month=2026-12");
  expect(page.getByRole("heading", { level: 2, name: /December 2026/ })).toBeTruthy();
  expect(screen.agenda()).toHaveLength(1);
  expect(screen.agenda()[0]).toMatch(/Dec(ember)? 8.*Thyroid recheck.*Miso.*(2:30|14:30)/);
  // What is late stays in view whatever month is shown.
  expect(screen.texts(screen.attention()!)).toHaveLength(2);

  rtl.fireEvent.click(page.getByRole("button", { name: "Next month" }));
  expect(page.getByRole("heading", { level: 2, name: /January 2027/ })).toBeTruthy();
  expect(screen.visited).toEqual(["/calendar?month=2026-12", "/calendar?month=2027-01"]);
  expect(screen.agenda()).toEqual([]);
  // Said once the month's doses have been read, not before: the request cannot have been answered yet.
  expect(page.queryByText("Nothing this month.")).toBeNull();
  expect(page.getByRole("status").textContent).toBe("Loading the doses given…");
  expect(await page.findByText("Nothing this month.")).toBeTruthy();

  rtl.fireEvent.click(page.getByRole("button", { name: "Today" }));
  expect(page.getByRole("heading", { level: 2, name: /November 2026/ })).toBeTruthy();
  expect(screen.visited.at(-1)).toBe(MONTH);
  rtl.fireEvent.click(page.getByRole("button", { name: "Previous month" }));
  expect(screen.visited.at(-1)).toBe("/calendar?month=2026-10");
  // Each step is its own entry, so Back returns to the month before.
  expect(screen.visited).toHaveLength(4);
});

test("an address that names no month or day shows today by the clock", async () => {
  for (const address of ["/calendar", "/calendar?month=2026-13", "/calendar?day=2026-11-31"]) {
    const screen = await open(TODAY, address);
    expect(page.getByRole("heading", { level: 2, name: /Thursday, November 26, 2026/ })).toBeTruthy();
    expect(page.getByRole("button", { name: "Day" }).getAttribute("aria-pressed")).toBe("true");
    expect(page.queryByRole("list", { name: "Agenda" })).toBeNull();
    expect(await page.findByText("Nothing on this day.")).toBeTruthy();
    // What is late is still called out above it.
    expect(screen.texts(screen.attention()!)).toHaveLength(2);
    await settled(rtl.cleanup);
  }
});

test("the pet filter narrows the month and the late list, and stays in the address", async () => {
  const screen = await open();
  const filter = page.getByRole<HTMLSelectElement>("combobox", { name: "Pet" });
  expect([...filter.options].map((o) => o.textContent)).toEqual(["All pets", "Miso", "Zeus"]);

  rtl.fireEvent.change(filter, { target: { value: String(screen.zeus) } });
  // The choice replaces the address rather than adding a step to go back through.
  expect(screen.visited).toEqual([`${MONTH}&pet=${screen.zeus}`]);
  expect(screen.agenda()).toHaveLength(1);
  expect(screen.agenda()[0]).toContain("Amoxicillin: last day");
  // Zeus has nothing late.
  expect(screen.attention()).toBeNull();

  rtl.fireEvent.change(filter, { target: { value: String(screen.miso) } });
  expect(screen.agenda()).toHaveLength(1);
  expect(screen.agenda()[0]).toContain("Blood pressure recheck");
  expect(screen.texts(screen.attention()!)).toHaveLength(2);

  rtl.fireEvent.change(filter, { target: { value: "" } });
  expect(screen.visited).toEqual([MONTH]);
  expect(screen.agenda()).toHaveLength(2);
});

test("an event opens the record it came from", async () => {
  const screen = await open();
  const health = `/pets/${screen.miso}/health`;
  const vaccine = rtl.within(screen.attention()!).getByRole("link", { name: /Rabies due/ });
  expect(vaccine.getAttribute("href")).toBe(health);
  const course = screen.inAgenda().getByRole("link", { name: /Amoxicillin: last day/ });
  expect(course.getAttribute("href")).toBe(`/pets/${screen.zeus}/health`);

  rtl.fireEvent.click(screen.inAgenda().getByRole("button", { name: /Blood pressure recheck/ }));
  const form = screen.dialog("Edit appointment");
  expect((form.getByLabelText("Reason") as HTMLInputElement).value).toBe("Blood pressure recheck");
  expect((form.getByLabelText("Date") as HTMLInputElement).value).toBe("2026-11-20");
  // An appointment stays on its pet.
  expect((form.getByLabelText("Pet") as HTMLSelectElement).disabled).toBe(true);
});

test("a supply is on the day it runs out, and late once that day has passed", async () => {
  const screen = await open(TODAY, MONTH, "calendar", async (post, miso) => {
    const supplied = async (drug: string, quantity: number) => {
      const id = await post(`/api/pets/${miso}/medications`, {
        drug,
        dose: "",
        frequency: "",
        startDate: "2026-01-31",
        endDate: "",
        reason: "",
        notes: "",
        dosesPerDay: 1,
        amountPerDose: 1,
      });
      await post(`/api/medications/${id}/supplies`, { kind: "count", date: "2026-11-20", quantity });
    };
    // Three tablets cover Nov 20 to 22; nine cover through the 28th.
    await supplied("Methimazole", 3);
    await supplied("Benazepril", 9);
  });
  const late = screen.texts(screen.attention()!).map((item) => item.textContent);
  expect(late.at(-1)).toMatch(/Methimazole runs out.*Miso.*Nov.*23.*Ran out/);
  const upcoming = screen.inAgenda().getByRole("link", { name: /Benazepril runs out/ });
  expect(upcoming.getAttribute("href")).toBe(`/pets/${screen.miso}/health`);
  expect(screen.agenda().find((day) => day.includes("Benazepril"))).toMatch(/Nov(ember)? 29/);
});

test("the doses given are listed on their day, apart from what is due", async () => {
  const screen = await open(TODAY, MONTH, "calendar", async (post, miso) => {
    const id = await post(`/api/pets/${miso}/medications`, {
      drug: "Methimazole",
      dose: "",
      frequency: "",
      startDate: "2026-11-20",
      endDate: "",
      reason: "",
      notes: "",
      dosesPerDay: 2,
    });
    const give = (date: string, time: string, dose = "") =>
      post(`/api/medications/${id}/doses`, { date, time, dose, notes: "" });
    await give("2026-11-25", "08:00", "1/2 pill");
    await give("2026-11-25", "19:30", "1/2 pill");
    await give("2026-11-26", "08:05");
    await give("2026-10-31", "08:00");
  });
  // The month's doses are read on their own, after the calendar.
  await screen.inAgenda().findByRole("link", { name: /Methimazole given ×2/ });
  // Both of the 25th's doses on one line; the 26th has its first, so the second is what is due.
  const days = screen.agenda();
  expect(days.find((day) => /Nov(ember)? 25/.test(day))).toMatch(
    /Methimazole given ×2.*Miso.*8:00\sAM \(1\/2 pill\), 7:30\sPM \(1\/2 pill\)/,
  );
  const today = days.find((day) => /Nov(ember)? 26/.test(day))!;
  expect(today).toMatch(/Methimazole due \(1 of 2 given\).*Today.*Methimazole given.*8:05\sAM/);
  expect(today).not.toContain("×");
  // October's dose belongs to October, and a dose given is never something late.
  expect(days.join()).not.toMatch(/Oct/);
  expect(screen.attention()!.textContent).not.toContain("given");
  const given = screen.inAgenda().getByRole("link", { name: /Methimazole given ×2/ });
  expect(given.getAttribute("href")).toBe(`/pets/${screen.miso}/health`);

  // The grid has room for one line a medication; a day's number opens that day by the clock.
  const grid = rtl.within(page.getByRole("table", { name: "Month" }));
  expect(grid.getByRole("link", { name: /Miso: Methimazole given ×2/ })).toBeTruthy();
  rtl.fireEvent.click(grid.getByRole("button", { name: /November 25/ }));
  expect(screen.visited.at(-1)).toBe("/calendar?day=2026-11-25");
  expect(page.getByRole("heading", { level: 2, name: /Wednesday, November 25, 2026/ })).toBeTruthy();
  expect(page.queryByRole("table", { name: "Month" })).toBeNull();
  expect(page.queryByRole("list", { name: "Agenda" })).toBeNull();
  const day = () => screen.texts(page.getByRole("list", { name: "Day" })).map((item) => item.textContent);
  // Each dose on its own line, beside its time.
  expect(day()).toHaveLength(2);
  expect(day()[0]).toMatch(/^8:00\sAM.*Methimazole given.*Miso.*1\/2 pill/);
  expect(day()[1]).toMatch(/^7:30\sPM.*Methimazole given.*Miso.*1\/2 pill/);

  // What has no time comes first; the arrows step a day at a time.
  rtl.fireEvent.click(page.getByRole("button", { name: "Next day" }));
  expect(day()).toHaveLength(2);
  expect(day()[0]).toMatch(/^Methimazole due \(1 of 2 given\).*Miso.*Today/);
  expect(day()[1]).toMatch(/^8:05\sAM.*Methimazole given/);
  rtl.fireEvent.click(page.getByRole("button", { name: "Previous day" }));
  rtl.fireEvent.click(page.getByRole("button", { name: "Previous day" }));
  expect(screen.visited.at(-1)).toBe("/calendar?day=2026-11-24");
  expect(document.body.textContent).toContain("Nothing on this day.");
  // Today is the bare address, so it is tomorrow's day once midnight passes.
  rtl.fireEvent.click(page.getByRole("button", { name: "Today" }));
  expect(screen.visited.at(-1)).toBe("/calendar");
  expect(page.getByRole("heading", { level: 2, name: /Thursday, November 26, 2026/ })).toBeTruthy();
  // Back to the month the day is in.
  rtl.fireEvent.click(page.getByRole("button", { name: "Month" }));
  expect(screen.visited.at(-1)).toBe(MONTH);
  expect(screen.agenda().length).toBeGreaterThan(0);

  // The pet filter covers them too: Zeus was given nothing.
  rtl.fireEvent.change(page.getByRole("combobox", { name: "Pet" }), { target: { value: String(screen.zeus) } });
  expect(screen.agenda().join()).not.toContain("given");
  // The Day view starts on today while its month is shown, and keeps the filter.
  rtl.fireEvent.click(page.getByRole("button", { name: "Day" }));
  expect(screen.visited.at(-1)).toBe(`/calendar?pet=${screen.zeus}`);
  expect(document.body.textContent).toContain("Nothing on this day.");
});

test("a month whose doses are still being read is not called empty", async () => {
  await open();
  await rtl.waitFor(() => expect(page.queryByRole("status")).toBeNull());
  // October's doses wait until the test lets them through.
  const answer = globalThis.fetch;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (path.includes("/calendar/doses?month=2026-10")) await held;
    return answer(path, init);
  }) as typeof fetch;

  rtl.fireEvent.click(page.getByRole("button", { name: "Previous month" }));
  rtl.fireEvent.click(page.getByRole("button", { name: "Day" }));
  expect(page.getByRole("heading", { level: 2, name: /October 1, 2026/ })).toBeTruthy();
  expect(page.getByRole("status").textContent).toBe("Loading the doses given…");
  expect(document.body.textContent).not.toContain("Nothing on this day.");

  release();
  await page.findByText("Nothing on this day.");
  expect(page.queryByRole("status")).toBeNull();
});

test("a month whose doses could not be read says so, and is not called empty", async () => {
  await open();
  await rtl.waitFor(() => expect(page.queryByRole("status")).toBeNull());
  const answer = globalThis.fetch;
  globalThis.fetch = (async (path: string, init?: RequestInit) =>
    path.includes("/calendar/doses?month=2027-01")
      ? Response.json({ error: "The doses could not be read" }, { status: 500 })
      : answer(path, init)) as typeof fetch;

  // January 2027 has no events, so only its doses could fill it.
  rtl.fireEvent.click(page.getByRole("button", { name: "Next month" }));
  rtl.fireEvent.click(page.getByRole("button", { name: "Next month" }));
  await page.findByText("The doses could not be read");
  expect(page.queryByRole("status")).toBeNull();
  expect(page.queryByText("Nothing this month.")).toBeNull();
  rtl.fireEvent.click(page.getByRole("button", { name: "Day" }));
  expect(page.getByRole("heading", { level: 2, name: /January 1, 2027/ })).toBeTruthy();
  expect(page.queryByText("Nothing on this day.")).toBeNull();
});

test("an address that names an appointment opens its form, as a reminder's does", async () => {
  // The recheck is the first appointment stored; a reminder about it opens this address.
  const screen = await open(TODAY, "/calendar?month=2026-12&appointment=1");
  expect(screen.recheck).toBe(1);
  const form = screen.dialog("Edit appointment");
  expect((form.getByLabelText("Reason") as HTMLInputElement).value).toBe("Blood pressure recheck");
  // Its day has come, so the visit can be recorded straight from the reminder.
  expect(form.getByRole("button", { name: "Record the visit" })).toBeTruthy();

  // Closing drops the appointment from the address without a new history entry, and keeps the month.
  rtl.fireEvent.click(form.getByRole("button", { name: "Cancel" }));
  expect(page.queryByRole("dialog")).toBeNull();
  expect(screen.visited).toEqual(["/calendar?month=2026-12"]);
  expect(page.getByRole("heading", { level: 2, name: /December 2026/ })).toBeTruthy();
});

test("an address that names no appointment of a living pet opens nothing", async () => {
  // 3 is Pepper's, who has passed away; 99 does not exist.
  await open(TODAY, "/calendar?appointment=3");
  expect(page.queryByRole("dialog")).toBeNull();
  rtl.cleanup();
  await open(TODAY, "/calendar?appointment=99");
  expect(page.queryByRole("dialog")).toBeNull();
});

test("an appointment can be added and deleted from the calendar", async () => {
  const screen = await open();
  rtl.fireEvent.change(page.getByRole("combobox", { name: "Pet" }), { target: { value: String(screen.zeus) } });
  rtl.fireEvent.click(page.getByRole("button", { name: "Add appointment" }));
  const form = screen.dialog("Add appointment");
  // Pre-filled with the filtered pet and the browser's date.
  expect((form.getByLabelText("Pet") as HTMLSelectElement).value).toBe(String(screen.zeus));
  expect((form.getByLabelText("Date") as HTMLInputElement).value).toBe(TODAY);

  // A date the schema refuses is marked and nothing is sent.
  rtl.fireEvent.change(form.getByLabelText("Date"), { target: { value: "" } });
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  expect(form.getByText("Use a valid date")).toBeTruthy();
  expect(form.getByText("Check the highlighted fields.")).toBeTruthy();

  rtl.fireEvent.change(form.getByLabelText("Date"), { target: { value: "2026-11-28" } });
  rtl.fireEvent.change(form.getByLabelText("Time"), { target: { value: "09:15" } });
  rtl.fireEvent.change(form.getByLabelText("Reason"), { target: { value: "Nail trim" } });
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));

  // Saved, the dialog closes and the refetched month shows it.
  const added = await screen.inAgenda().findByRole("button", { name: /Nail trim/ });
  expect(page.queryByRole("dialog", { name: "Add appointment" })).toBeNull();
  expect(screen.db.select().from(appointments).all()).toContainEqual(
    expect.objectContaining({ petId: screen.zeus, date: "2026-11-28", time: "09:15", reason: "Nail trim" }),
  );

  rtl.fireEvent.click(added);
  const edit = screen.dialog("Edit appointment");
  rtl.fireEvent.click(edit.getByRole("button", { name: "Delete" }));
  rtl.fireEvent.click(edit.getByRole("button", { name: "Confirm delete" }));
  await rtl.waitFor(() => expect(screen.db.select().from(appointments).all()).toHaveLength(3));
  await rtl.waitFor(() => expect(screen.agenda().join()).not.toContain("Nail trim"));
});

test("an appointment whose day has come is recorded as a vet visit and leaves the calendar", async () => {
  const screen = await open(TODAY, "/calendar?month=2026-12");
  // Not yet for one that is still ahead.
  rtl.fireEvent.click(screen.inAgenda().getByRole("button", { name: /Thyroid recheck/ }));
  expect(screen.dialog("Edit appointment").queryByRole("button", { name: "Record the visit" })).toBeNull();
  rtl.fireEvent.click(screen.dialog("Edit appointment").getByRole("button", { name: "Cancel" }));

  rtl.fireEvent.click(rtl.within(screen.attention()!).getByRole("button", { name: /Blood pressure recheck/ }));
  const booked = screen.dialog("Edit appointment");
  // What is typed into the appointment, saved or not, is what the visit starts from; it must be valid first.
  rtl.fireEvent.change(booked.getByLabelText("Date"), { target: { value: "" } });
  rtl.fireEvent.click(booked.getByRole("button", { name: "Record the visit" }));
  expect(booked.getByText("Use a valid date")).toBeTruthy();
  rtl.fireEvent.change(booked.getByLabelText("Date"), { target: { value: "2026-11-21" } });
  rtl.fireEvent.change(booked.getByLabelText("Reason"), { target: { value: "Blood pressure" } });
  rtl.fireEvent.click(booked.getByRole("button", { name: "Record the visit" }));
  const visit = screen.dialog("Add vet visit");
  expect((visit.getByLabelText("Date") as HTMLInputElement).value).toBe("2026-11-21");
  expect((visit.getByLabelText("Reason") as HTMLInputElement).value).toBe("Blood pressure");
  rtl.fireEvent.change(visit.getByLabelText("Notes"), { target: { value: "150 systolic" } });
  rtl.fireEvent.click(visit.getByRole("button", { name: "Save" }));

  await rtl.waitFor(() => expect(screen.texts(screen.attention()!)).toHaveLength(1));
  expect(page.queryByRole("dialog", { name: "Add vet visit" })).toBeNull();
  expect(screen.db.select().from(entries).all()).toMatchObject([
    { petId: screen.miso, kind: "vet", date: "2026-11-21", reason: "Blood pressure", notes: "150 systolic" },
  ]);
  expect(
    screen.db
      .select()
      .from(appointments)
      .all()
      .map((a) => a.id),
  ).not.toContain(screen.recheck);
});

test("a visit for an appointment someone else already dealt with says so and saves nothing", async () => {
  const screen = await open();
  rtl.fireEvent.click(rtl.within(screen.attention()!).getByRole("button", { name: /Blood pressure recheck/ }));
  rtl.fireEvent.click(screen.dialog("Edit appointment").getByRole("button", { name: "Record the visit" }));
  // Deleted from another device while the visit form is open.
  screen.db.delete(appointments).where(eq(appointments.id, screen.recheck)).run();

  const visit = screen.dialog("Add vet visit");
  rtl.fireEvent.click(visit.getByRole("button", { name: "Save" }));
  expect(await visit.findByText(/This appointment has already been recorded or deleted\./)).toBeTruthy();
  expect(visit.queryByText("Check the highlighted fields.")).toBeNull();
  expect(screen.db.select().from(entries).all()).toEqual([]);
  // Cancelling, as the message says to, brings the calendar up to date.
  rtl.fireEvent.click(visit.getByRole("button", { name: "Cancel" }));
  await rtl.waitFor(() => expect(screen.texts(screen.attention()!)).toHaveLength(1));
});

test("midnight moves today while the calendar stays open", async () => {
  // The clock, not a prop, says what day it is: the evening of the Dec 8 visit.
  setSystemTime(new Date(2026, 11, 8, 23, 59));
  const screen = await open(null, "/calendar?month=2026-12");
  expect(page.getByRole("heading", { level: 2, name: /December 2026/ })).toBeTruthy();
  expect(screen.agenda()[0]).toMatch(/Thyroid recheck.*Today$/);
  expect(screen.texts(screen.attention()!)).toHaveLength(2);

  // Two minutes later it is Dec 9, and the tab is looked at again.
  setSystemTime(new Date(2026, 11, 9, 0, 1));
  rtl.act(() => void document.dispatchEvent(new Event("visibilitychange")));
  expect(screen.agenda()[0]).toMatch(/Thyroid recheck.*Not recorded$/);
  expect(screen.texts(screen.attention()!)).toHaveLength(3);

  // The bare address is the clock's day, and moves on with it.
  rtl.fireEvent.click(page.getByRole("button", { name: "Day" }));
  expect(screen.visited.at(-1)).toBe("/calendar");
  expect(page.getByRole("heading", { level: 2, name: /Wednesday, December 9, 2026/ })).toBeTruthy();
  setSystemTime(new Date(2026, 11, 10, 0, 1));
  rtl.act(() => void document.dispatchEvent(new Event("visibilitychange")));
  expect(page.getByRole("heading", { level: 2, name: /Thursday, December 10, 2026/ })).toBeTruthy();
});

test("a pet's page lists its appointments, soonest first, and edits them in place", async () => {
  // The pet's page reads the clock: the day between Miso's two appointments.
  setSystemTime(new Date(2026, 10, 26, 12));
  const screen = await open(null, "/pets/1", "pet");
  const booked = () =>
    rtl
      .within(page.getByRole("list", { name: "Appointments" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent!.replace(/\s+/g, " "));
  expect(booked()).toHaveLength(2);
  expect(booked()[0]).toMatch(/Blood pressure recheck.*Nov.*20.*Not recorded$/);
  expect(booked()[1]).toMatch(/Thyroid recheck.*Dec.*8.*(2:30|14:30)/);
  expect(booked()[1]).not.toContain("Not recorded");
  // The vet is a link to their page, beside the row rather than inside its button.
  const vet = rtl.within(page.getByRole("list", { name: "Appointments" })).getByRole("link", { name: "Dr. Okafor" });
  expect(vet.getAttribute("href")).toBe(`/vets/${screen.vet}`);

  // Add record offers an appointment, for this pet without asking which.
  rtl.fireEvent.click(page.getByRole("button", { name: "Add record" }));
  rtl.fireEvent.click(
    rtl.within(page.getByRole("dialog", { name: "Add record" })).getByRole("button", { name: /Appointment/ }),
  );
  const form = screen.dialog("Add appointment");
  expect(form.queryByLabelText("Pet")).toBeNull();
  // Pre-filled with the clock's day; left without a reason.
  expect((form.getByLabelText("Date") as HTMLInputElement).value).toBe("2026-11-26");
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  await rtl.waitFor(() => expect(booked()).toHaveLength(3));
  expect(booked()[1]).toMatch(/^Appointment.*Nov.*26.*Today$/);
  expect(screen.db.select().from(appointments).all()).toContainEqual(
    expect.objectContaining({ petId: screen.miso, date: "2026-11-26", reason: null }),
  );

  // And deleted again from the list.
  rtl.fireEvent.click(page.getByRole("button", { name: /^Appointment/ }));
  rtl.fireEvent.click(screen.dialog("Edit appointment").getByRole("button", { name: "Delete" }));
  rtl.fireEvent.click(screen.dialog("Edit appointment").getByRole("button", { name: "Confirm delete" }));
  await rtl.waitFor(() => expect(booked()).toHaveLength(2));
  expect(screen.db.select().from(appointments).all()).toHaveLength(3);

  // One whose day has come is recorded as a visit from here too, and leaves the list.
  rtl.fireEvent.click(page.getByRole("button", { name: /Blood pressure recheck/ }));
  rtl.fireEvent.click(screen.dialog("Edit appointment").getByRole("button", { name: "Record the visit" }));
  rtl.fireEvent.click(screen.dialog("Add vet visit").getByRole("button", { name: "Save" }));
  await rtl.waitFor(() => expect(booked()).toHaveLength(1));
  expect(booked().join()).not.toContain("Blood pressure recheck");
  expect(screen.db.select().from(entries).all()).toMatchObject([
    { petId: screen.miso, kind: "vet", date: "2026-11-20", reason: "Blood pressure recheck" },
  ]);
});

test("a pet's page says so when its appointments can't be read, and reads them on a retry", async () => {
  const api = await startApi();
  const petId = ((await (await api.call("/api/pets", { method: "POST", body: pet("Miso") })).json()) as { id: number })
    .id;
  await api.call(`/api/pets/${petId}/appointments`, {
    method: "POST",
    body: booked("2026-12-08", "", "Thyroid recheck"),
  });
  let failing = true;
  globalThis.fetch = ((path: string, init?: RequestInit) =>
    failing && path === "/api/calendar"
      ? Promise.resolve(Response.json({ error: "The database is busy" }, { status: 500 }))
      : api.call(path, { method: init?.method })) as unknown as typeof fetch;

  const route = memoryLocation({ path: `/pets/${petId}` });
  page = rtl.within(document.body);
  rtl.render(
    <QueryClientProvider client={testQueryClient()}>
      <wouter.Router hook={route.hook} searchHook={route.searchHook}>
        <PetProfile id={petId} />
      </wouter.Router>
    </QueryClientProvider>,
  );
  expect(await page.findByText("Appointments couldn't be loaded: The database is busy")).toBeTruthy();
  expect(page.queryByRole("list", { name: "Appointments" })).toBeNull();

  failing = false;
  rtl.fireEvent.click(page.getByRole("button", { name: "Try again" }));
  const list = await page.findByRole("list", { name: "Appointments" });
  expect(list.textContent).toContain("Thyroid recheck");
});
