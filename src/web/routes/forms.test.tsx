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
let VetPage: typeof import("./vets").VetPage;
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
  ({ VetPage } = await import("./vets"));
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
  /** While set, reading a pet or vet itself fails as it does without a connection. */
  const network = { down: false };
  /** Keeps requests that start with `request` waiting; the function it returns lets them through. */
  const hold = (request: string) => {
    const gate = Promise.withResolvers<void>();
    held = { request, open: gate.promise };
    return () => {
      held = null;
      gate.resolve();
    };
  };
  let held: { request: string; open: Promise<void> } | null = null;
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    const request = `${init?.method ?? "GET"} ${path}`;
    requests.push(request);
    if (held && request.startsWith(held.request)) await held.open;
    if (network.down && /^\/api\/(pets|vets)\/\d+$/.test(path)) return Promise.reject(new TypeError("Failed to fetch"));
    return api.call(path, {
      method: init?.method,
      ...(typeof init?.body === "string" ? { raw: init.body } : { body: init?.body ?? undefined }),
    });
  }) as unknown as typeof fetch;
  const miso = await post("/api/pets", MISO);
  /** The requests that write, or that ask for a report. */
  const sent = () => requests.filter((r) => !r.startsWith("GET") || r.includes("report.pdf"));
  return { ...api, post, miso, requests, sent, network, hold };
}

function show(path: string, screen: ReactNode) {
  const route = memoryLocation({ path });
  const client = testQueryClient();
  page = rtl.within(document.body);
  rtl.render(
    <QueryClientProvider client={client}>
      <wouter.Router hook={route.hook} searchHook={route.searchHook}>
        {screen}
      </wouter.Router>
    </QueryClientProvider>,
  );
  /** Reads everything on screen again, as coming back to the tab does. */
  return { refetch: () => rtl.act(() => client.refetchQueries({ type: "active" })) };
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
  const amount = form.getByLabelText("Usual dose");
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

test("a new medication's half-typed quantity on hand is marked and nothing is saved", async () => {
  const { miso, sent } = await start();
  show(`/pets/${miso}`, <PetProfile id={miso} />);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Add record" }));
  rtl.fireEvent.click(dialog("Add record").getByRole("button", { name: /^Medication/ }));
  const form = dialog("Add medication");
  rtl.fireEvent.change(form.getByLabelText("How it is given"), { target: { value: "asNeeded" } });
  // A minus sign typed alone: the browser reports no value, under the field's own name and not the body's.
  const quantity = form.getByLabelText("Quantity on hand");
  setBadInput(quantity, true);
  rtl.fireEvent.click(form.getByRole("button", { name: "Save" }));
  expect(errorOf(quantity)).toBe(NUMBER);
  expect(quantity.getAttribute("aria-invalid")).toBe("true");
  expect(sent()).toEqual([]);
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

/** Types into Notes, loses the connection while the page reads itself again, and gets it back. */
async function typeThroughAnOutage(
  { network }: { network: { down: boolean } },
  { refetch }: { refetch: () => Promise<void> },
  notes: () => HTMLElement,
) {
  rtl.fireEvent.change(notes(), { target: { value: "Drinking more since Monday" } });
  network.down = true;
  await refetch();
  // What failed is said above the page, which stays as it was.
  expect(await page.findByText("Failed to fetch")).toBeTruthy();
  expect(notes()).toHaveProperty("value", "Drinking more since Monday");
  network.down = false;
  await refetch();
  await rtl.waitFor(() => expect(page.queryByText("Failed to fetch")).toBeNull());
  expect(notes()).toHaveProperty("value", "Drinking more since Monday");
}

test("a visit being written survives a failed refetch of the pet's page", async () => {
  const api = await start();
  const screen = show(`/pets/${api.miso}`, <PetProfile id={api.miso} />);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Add record" }));
  rtl.fireEvent.click(dialog("Add record").getByRole("button", { name: /Vet visit/ }));
  await typeThroughAnOutage(api, screen, () => dialog("Add vet visit").getByLabelText("Notes"));
});

test("a pet being edited survives a failed refetch", async () => {
  const api = await start();
  const screen = show(`/pets/${api.miso}/edit`, <EditPet id={api.miso} />);
  await page.findByLabelText("Notes");
  await typeThroughAnOutage(api, screen, () => page.getByLabelText("Notes"));
});

test("a vet being edited survives a failed refetch", async () => {
  const api = await start();
  const contact = { clinic: "", phone: "", email: "", address: "", website: "", notes: "" };
  const vet = await api.post("/api/vets", { name: "Dr. Okafor", ...contact });
  const screen = show(`/vets/${vet}`, <VetPage id={vet} />);
  rtl.fireEvent.click(await page.findByRole("button", { name: "Edit" }));
  await typeThroughAnOutage(api, screen, () => dialog("Edit vet").getByLabelText("Notes"));
});

test("a vet's page leaves out a pet that has passed away, and its records, until it is shown in Settings", async () => {
  const api = await start();
  const contact = { clinic: "", phone: "", email: "", address: "", website: "", notes: "" };
  const vet = await api.post("/api/vets", { name: "Dr. Okafor", ...contact });
  await api.call(`/api/pets/${api.miso}`, { method: "PUT", body: { ...MISO, vetId: vet } });
  const pepper = await api.post("/api/pets", { ...MISO, name: "Pepper", vetId: vet, deceasedOn: "2026-06-01" });
  await api.post(`/api/pets/${pepper}/vaccinations`, {
    vaccine: "Rabies",
    dateGiven: "2025-05-01",
    dueDate: "",
    vetId: vet,
    lot: "",
    notes: "",
  });
  const rows = async () => {
    show(`/vets/${vet}`, <VetPage id={vet} />);
    await page.findByText("Miso");
    return page.getAllByRole("link").map((a) => a.textContent);
  };
  expect(await rows()).toEqual(["Miso"]);
  rtl.cleanup();
  await api.call("/api/me", { method: "PATCH", body: { showDeceasedPets: true } });
  expect(await rows()).toEqual(["Miso", "Pepper", expect.stringContaining("Rabies")]);
});

test("a saved visit stays open until the page has it, so opening it again starts from what was saved", async () => {
  const { post, miso, requests, hold } = await start();
  const visit = { kind: "vet", date: "2026-11-20", vetId: null, reason: "Recheck", notes: "", vitals: {}, fileIds: [] };
  await post(`/api/pets/${miso}/entries`, visit);
  show(`/pets/${miso}`, <PetProfile id={miso} />);
  const edit = await page.findByRole("button", { name: /^Edit vet visit of/ });
  rtl.fireEvent.click(edit);
  rtl.fireEvent.change(dialog("Edit vet visit").getByLabelText("Notes"), { target: { value: "Heart murmur" } });
  const read = `GET /api/pets/${miso}/records`;
  const before = requests.filter((r) => r === read).length;
  const release = hold(read);
  rtl.fireEvent.click(dialog("Edit vet visit").getByRole("button", { name: "Save" }));
  await rtl.waitFor(() => expect(requests.filter((r) => r === read)).toHaveLength(before + 1));
  expect(dialog("Edit vet visit").getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  release();
  await rtl.waitFor(() => expect(page.queryByRole("dialog", { name: "Edit vet visit" })).toBeNull());
  rtl.fireEvent.click(page.getByRole("button", { name: /^Edit vet visit of/ }));
  expect(dialog("Edit vet visit").getByLabelText("Notes")).toHaveProperty("value", "Heart murmur");
});

test("a save that finishes after its form was cancelled leaves the next form open", async () => {
  const { miso, requests, hold } = await start();
  show(`/pets/${miso}`, <PetProfile id={miso} />);
  const add = async (choice: RegExp) => {
    rtl.fireEvent.click(await page.findByRole("button", { name: "Add record" }));
    rtl.fireEvent.click(dialog("Add record").getByRole("button", { name: choice }));
  };
  const read = `GET /api/pets/${miso}/records`;
  for (const [choice, title, label, value, path] of [
    [/^Weight/, "Add weight", /^Weight/, "9", "measurements"],
    [/^Vaccination/, "Add vaccination", "Vaccine", "Rabies", "vaccinations"],
  ] as const) {
    await add(choice);
    rtl.fireEvent.change(dialog(title).getByLabelText(label), { target: { value } });
    const before = requests.filter((r) => r === read).length;
    const release = hold(`POST /api/pets/${miso}/${path}`);
    rtl.fireEvent.click(dialog(title).getByRole("button", { name: "Save" }));
    await rtl.waitFor(() => expect(requests).toContain(`POST /api/pets/${miso}/${path}`));
    rtl.fireEvent.click(dialog(title).getByRole("button", { name: "Cancel" }));
    await add(/^Home exam/);
    rtl.fireEvent.change(dialog("Add home exam").getByLabelText("Notes"), { target: { value: "Limping" } });
    release();
    // Saved, and the page has read itself again.
    await rtl.waitFor(() => expect(requests.filter((r) => r === read)).toHaveLength(before + 1));
    await rtl.act(async () => {});
    expect(dialog("Add home exam").getByLabelText("Notes")).toHaveProperty("value", "Limping");
    rtl.fireEvent.click(dialog("Add home exam").getByRole("button", { name: "Cancel" }));
  }
});

test("a visit saved after its form was cancelled still takes its appointment off the calendar", async () => {
  const { post, miso, requests, hold } = await start();
  const booked = { date: "2026-11-26", time: "", vetId: null, reason: "Recheck", notes: "" };
  const id = await post(`/api/pets/${miso}/appointments`, booked);
  const { refetch } = show(`/calendar?appointment=${id}`, <Calendar />);
  await page.findByRole("dialog", { name: "Edit appointment" });
  rtl.fireEvent.click(dialog("Edit appointment").getByRole("button", { name: "Record the visit" }));
  const release = hold(`POST /api/pets/${miso}/entries`);
  rtl.fireEvent.click(dialog("Add vet visit").getByRole("button", { name: "Save" }));
  await rtl.waitFor(() => expect(requests).toContain(`POST /api/pets/${miso}/entries`));
  rtl.fireEvent.click(dialog("Add vet visit").getByRole("button", { name: "Cancel" }));
  // What the cancel reads again still has the appointment.
  await refetch();
  expect(page.getAllByText(/Recheck/).length).toBeGreaterThan(0);
  release();
  await rtl.waitFor(() => expect(page.queryAllByText(/Recheck/)).toEqual([]));
});

test("a pet or vet deleted meanwhile is not shown from what was read before", async () => {
  const { post, miso } = await start();
  const contact = { clinic: "", phone: "", email: "", address: "", website: "", notes: "" };
  const vet = await post("/api/vets", { name: "Dr. Okafor", ...contact });
  for (const [path, screen, gone] of [
    [`/vets/${vet}`, <VetPage key="vet" id={vet} />, "Vet not found"],
    [`/pets/${miso}/edit`, <EditPet key="edit" id={miso} />, "Pet not found"],
    [`/pets/${miso}`, <PetProfile key="pet" id={miso} />, "Pet not found"],
  ] as const) {
    const { refetch } = show(path, screen);
    await page.findAllByRole("button");
    // Read as deleted from here on, whichever screen is open.
    const read = globalThis.fetch;
    globalThis.fetch = ((url: string, init?: RequestInit) =>
      read(url.replace(/^(\/api\/(?:pets|vets)\/)\d+$/, "$199"), init)) as unknown as typeof fetch;
    await refetch();
    expect(await page.findByText(gone)).toBeTruthy();
    expect(page.queryByRole("button")).toBeNull();
    globalThis.fetch = read;
    await settled(rtl.cleanup);
  }
});

test("a pet or vet that can't be read at all shows only why", async () => {
  await start();
  show("/pets/99", <PetProfile id={99} />);
  expect(await page.findByText("Pet not found")).toBeTruthy();
  await settled(rtl.cleanup);
  show("/pets/99/edit", <EditPet id={99} />);
  expect(await page.findByText("Pet not found")).toBeTruthy();
  await settled(rtl.cleanup);
  show("/vets/99", <VetPage id={99} />);
  expect(await page.findByText("Vet not found")).toBeTruthy();
  expect(page.queryByRole("button")).toBeNull();
});
