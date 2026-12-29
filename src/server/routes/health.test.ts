import { afterEach, expect, setSystemTime, test } from "bun:test";
import {
  conditions,
  medicationDoses,
  medicationInteractions,
  medications,
  medicationSupplies,
  vaccinations,
} from "../db/schema";
import { startApi } from "../test-support";
import type { PetHealth } from "./health";
import type { PetSummary } from "./pets";

const PET = {
  name: "Miso",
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

const vaccine = (fields: object = {}) => ({
  vaccine: "Rabies",
  dateGiven: "2025-12-01",
  dueDate: "2028-12-01",
  lot: "R123",
  vetId: null,
  notes: "",
  ...fields,
});
const medication = (fields: object = {}) => ({
  drug: "Methimazole",
  dose: "2.5 mg",
  frequency: "Twice daily",
  startDate: "2026-11-06",
  endDate: null,
  reason: "Hyperthyroidism",
  notes: "",
  ...fields,
});
const condition = (fields: object = {}) => ({
  kind: "diagnosis",
  title: "Hyperthyroidism",
  date: "2023-04-01",
  resolvedOn: null,
  notes: "",
  ...fields,
});

afterEach(() => {
  setSystemTime();
});

async function setup() {
  const api = await startApi();
  const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;
  const petId = (await json<{ id: number }>(api.call("/api/pets", { method: "POST", body: PET }))).id;
  const health = () => json<PetHealth>(api.call(`/api/pets/${petId}/health`));
  return { ...api, json, petId, health };
}

test("vaccinations, medications and conditions can be added, edited and removed", async () => {
  const { call, json, petId, health } = await setup();
  const kinds = [
    ["vaccinations", vaccine(), { vaccine: "Rabies (3 year)" }],
    ["medications", medication(), { dose: "5 mg" }],
    ["conditions", condition(), { title: "Hyperthyroid" }],
  ] as const;
  for (const [path, body, change] of kinds) {
    const created = await call(`/api/pets/${petId}/${path}`, { method: "POST", body });
    expect(created.status).toBe(201);
    const { id } = await json<{ id: number }>(created);
    const edited = await call(`/api/${path}/${id}`, { method: "PUT", body: { ...body, ...change } });
    expect(await json(edited)).toMatchObject(change);
    expect((await health())[path]).toMatchObject([{ id, author: "a", ...change }]);
    expect((await call(`/api/${path}/${id}`, { method: "DELETE" })).status).toBe(204);
    expect((await health())[path]).toEqual([]);
    expect((await call(`/api/${path}/${id}`, { method: "DELETE" })).status).toBe(404);
    expect((await call(`/api/${path}/${id}`, { method: "PUT", body })).status).toBe(404);
  }
});

test("records come back newest first, and invalid ones are refused", async () => {
  const { call, json, petId, health } = await setup();
  await call(`/api/pets/${petId}/vaccinations`, { method: "POST", body: vaccine({ dateGiven: "2023-01-10" }) });
  await call(`/api/pets/${petId}/vaccinations`, { method: "POST", body: vaccine() });
  expect((await health()).vaccinations.map((v) => v.dateGiven)).toEqual(["2025-12-01", "2023-01-10"]);

  const bad = await call(`/api/pets/${petId}/vaccinations`, {
    method: "POST",
    body: vaccine({ dueDate: "2020-01-01" }),
  });
  expect(bad.status).toBe(400);
  expect((await json<{ fields: object }>(bad)).fields).toHaveProperty("dueDate");
  expect((await call("/api/pets/999/medications", { method: "POST", body: medication() })).status).toBe(404);
  expect((await call("/api/pets/999/health")).status).toBe(404);
  expect(
    (await call(`/api/pets/${petId}/conditions`, { method: "POST", body: condition({ kind: "rash" }) })).status,
  ).toBe(400);

  // Doses and conditions have already happened; a course may be entered ahead of time.
  const futureDose = await call(`/api/pets/${petId}/vaccinations`, {
    method: "POST",
    body: vaccine({ dateGiven: "2999-01-01", dueDate: null }),
  });
  expect(futureDose.status).toBe(400);
  expect((await json<{ fields: object }>(futureDose)).fields).toEqual({ dateGiven: "Can't be in the future" });
  expect(
    (await call(`/api/pets/${petId}/conditions`, { method: "POST", body: condition({ date: "2999-01-01" }) })).status,
  ).toBe(400);
  expect(
    (await call(`/api/pets/${petId}/medications`, { method: "POST", body: medication({ startDate: "2999-01-01" }) }))
      .status,
  ).toBe(201);
});

test("deleting a pet removes its vaccinations, medications and conditions", async () => {
  const { call, db, petId } = await setup();
  await call(`/api/pets/${petId}/vaccinations`, { method: "POST", body: vaccine() });
  const { id } = (await (
    await call(`/api/pets/${petId}/medications`, { method: "POST", body: medication() })
  ).json()) as { id: number };
  await call(`/api/medications/${id}/doses`, { method: "POST", body: { date: "2026-11-06", notes: "" } });
  await call(`/api/pets/${petId}/conditions`, { method: "POST", body: condition() });
  expect((await call(`/api/pets/${petId}`, { method: "DELETE" })).status).toBe(204);
  expect(db.select().from(vaccinations).all()).toEqual([]);
  expect(db.select().from(medications).all()).toEqual([]);
  expect(db.select().from(medicationDoses).all()).toEqual([]);
  expect(db.select().from(conditions).all()).toEqual([]);
});

test("the pet list carries every vaccine dose, newest first, for the browser to judge what's due", async () => {
  const { call, json, petId } = await setup();
  const old = await json<{ id: number }>(
    call(`/api/pets/${petId}/vaccinations`, { method: "POST", body: vaccine({ dateGiven: "2024-12-01" }) }),
  );
  const recent = await json<{ id: number }>(
    call(`/api/pets/${petId}/vaccinations`, {
      method: "POST",
      body: vaccine({ vaccine: "FVRCP", dateGiven: "2025-12-01", dueDate: null }),
    }),
  );
  await call("/api/pets", { method: "POST", body: { ...PET, name: "Tofu" } });

  const [miso, tofu] = await json<PetSummary[]>(call("/api/pets"));
  expect(miso!.vaccinations).toEqual([
    { id: recent.id, vaccine: "FVRCP", dateGiven: "2025-12-01", dueDate: null },
    { id: old.id, vaccine: "Rabies", dateGiven: "2024-12-01", dueDate: "2028-12-01" },
  ]);
  expect(tofu!.vaccinations).toEqual([]);
});

const flea = (fields: object = {}) =>
  medication({ drug: "Bravecto", dose: "", frequency: "", startDate: "2026-01-31", reason: "", ...fields });

test("a medication keeps the repeat interval it is given, and one sent without an interval doesn't repeat", async () => {
  const { call, json, petId, health } = await setup();
  // The body every medication had before intervals existed.
  const plain = await json<{ id: number }>(
    call(`/api/pets/${petId}/medications`, { method: "POST", body: medication() }),
  );
  expect(plain).toMatchObject({ drug: "Methimazole", repeatEvery: null, repeatUnit: null });

  const created = await call(`/api/pets/${petId}/medications`, {
    method: "POST",
    body: flea({ repeatEvery: 3, repeatUnit: "month" }),
  });
  expect(created.status).toBe(201);
  const { id } = await json<{ id: number }>(created);
  expect((await health()).medications.find((m) => m.id === id)).toMatchObject({
    repeatEvery: 3,
    repeatUnit: "month",
    doses: [],
  });

  // An edit replaces the interval, and removes it when none is sent.
  const weekly = await call(`/api/medications/${id}`, {
    method: "PUT",
    body: flea({ repeatEvery: 2, repeatUnit: "week" }),
  });
  expect(await json(weekly)).toMatchObject({ repeatEvery: 2, repeatUnit: "week" });
  expect(await json(call(`/api/medications/${id}`, { method: "PUT", body: flea() }))).toMatchObject({
    repeatEvery: null,
    repeatUnit: null,
  });

  const bad = await call(`/api/pets/${petId}/medications`, {
    method: "POST",
    body: flea({ repeatEvery: 0, repeatUnit: "month" }),
  });
  expect(bad.status).toBe(400);
  expect((await json<{ fields: object }>(bad)).fields).toEqual({ repeatEvery: "Use a whole number from 1 to 999" });
});

test("doses given are logged with their date and author, and can be corrected or removed", async () => {
  const { call, json, petId, health } = await setup();
  const { id } = await json<{ id: number }>(
    call(`/api/pets/${petId}/medications`, { method: "POST", body: flea({ repeatEvery: 1, repeatUnit: "month" }) }),
  );
  const log = (body: object) => call(`/api/medications/${id}/doses`, { method: "POST", body });
  const doses = async () => (await health()).medications.find((m) => m.id === id)!.doses;

  const created = await log({ date: "2026-01-31", notes: " Half the pipette went on the sofa " });
  expect(created.status).toBe(201);
  const first = await json<{ id: number; createdBy: number }>(created);
  expect(first).toMatchObject({ medicationId: id, date: "2026-01-31", notes: "Half the pipette went on the sofa" });
  expect(first.createdBy).toBeGreaterThan(0);

  // Several doses on one day are each kept; the log reads newest first, then last added first.
  const second = await json<{ id: number }>(log({ date: "2026-02-28", notes: "" }));
  const third = await json<{ id: number }>(log({ date: "2026-02-28", notes: null }));
  expect(await doses()).toMatchObject([
    { id: third.id, date: "2026-02-28", notes: null, author: "a" },
    { id: second.id, date: "2026-02-28", notes: null, author: "a" },
    { id: first.id, date: "2026-01-31", author: "a" },
  ]);

  // Corrected: the day and the notes are replaced, the dose stays on its medication.
  const fixed = await call(`/api/medication-doses/${third.id}`, {
    method: "PUT",
    body: { date: "2026-03-30", notes: "Late" },
  });
  expect(await json(fixed)).toMatchObject({ id: third.id, medicationId: id, date: "2026-03-30", notes: "Late" });
  expect((await doses()).map((d) => d.date)).toEqual(["2026-03-30", "2026-02-28", "2026-01-31"]);

  // Removed.
  expect((await call(`/api/medication-doses/${third.id}`, { method: "DELETE" })).status).toBe(204);
  expect((await doses()).map((d) => d.id)).toEqual([second.id, first.id]);
  expect((await call(`/api/medication-doses/${third.id}`, { method: "DELETE" })).status).toBe(404);
  const gone = await call(`/api/medication-doses/${third.id}`, {
    method: "PUT",
    body: { date: "2026-03-30", notes: "" },
  });
  expect(gone.status).toBe(404);
  expect(await json(gone)).toEqual({ error: "Dose not found" });

  // A dose is a day that has come, on a medication that exists.
  const future = await log({ date: "2999-01-01", notes: "" });
  expect(future.status).toBe(400);
  expect((await json<{ fields: object }>(future)).fields).toEqual({ date: "Can't be in the future" });
  const wrongDay = await call(`/api/medication-doses/${first.id}`, {
    method: "PUT",
    body: { date: "2026-02-30", notes: "" },
  });
  expect((await json<{ fields: object }>(wrongDay)).fields).toEqual({ date: "Use a valid date" });
  for (const path of ["/api/medications/999/doses", "/api/medications/abc/doses"]) {
    const missing = await call(path, { method: "POST", body: { date: "2026-01-31", notes: "" } });
    expect(missing.status).toBe(404);
    expect(await json(missing)).toEqual({ error: "Medication not found" });
  }
  expect((await doses()).map((d) => d.date)).toEqual(["2026-02-28", "2026-01-31"]);
});

test("a dose keeps how much was given: the label's dose unless told otherwise", async () => {
  const { call, json, petId, health } = await setup();
  const { id } = await json<{ id: number }>(
    call(`/api/pets/${petId}/medications`, { method: "POST", body: medication({ dose: "2.5 mg" }) }),
  );
  const log = (body: object) =>
    json<{ id: number }>(
      call(`/api/medications/${id}/doses`, { method: "POST", body: { date: "2026-11-06", notes: null, ...body } }),
    );
  const label = await log({ time: "08:00" });
  const half = await log({ time: "09:00", dose: " 1.25 mg " });
  await log({ time: "10:00", dose: null });
  const amounts = async () => (await health()).medications[0]!.doses.map((d) => d.dose);
  expect(await amounts()).toEqual([null, "1.25 mg", "2.5 mg"]);

  // A new label dose doesn't rewrite what was given before it.
  await call(`/api/medications/${id}`, { method: "PUT", body: medication({ dose: "5 mg" }) });
  expect(await amounts()).toEqual([null, "1.25 mg", "2.5 mg"]);

  // Corrected, or left as it was by a body that doesn't mention it.
  const fix = (dose: number, body: object) => call(`/api/medication-doses/${dose}`, { method: "PUT", body });
  await fix(half.id, { date: "2026-11-06", time: "09:00", dose: "2 mg", notes: null });
  await fix(label.id, { date: "2026-11-06", time: "08:00", notes: "With food" });
  expect(await amounts()).toEqual([null, "2 mg", "2.5 mg"]);
  expect((await fix(half.id, { date: "2026-11-06", dose: "x".repeat(61), notes: null })).status).toBe(400);
});

test("a medication keeps what its doses are measured in, and a dose is its usual amount unless told otherwise", async () => {
  const { call, json, petId, health } = await setup();
  const add = (body: object) => call(`/api/pets/${petId}/medications`, { method: "POST", body: medication(body) });
  // A usual dose needs no doses per day, so one given as needed, or on an interval, can have one.
  const pills = await json<{ id: number }>(add({ dose: "2.5 mg", doseUnit: "pill", amountPerDose: 0.5 }));
  expect(pills).toMatchObject({ doseUnit: "pill", amountPerDose: 0.5, dose: "2.5 mg" });
  const log = async (id: number) => {
    await call(`/api/medications/${id}/doses`, { method: "POST", body: { date: "2026-11-06", notes: null } });
    return (await health()).medications.find((m) => m.id === id)!.doses[0]!.dose;
  };
  expect(await log(pills.id)).toBe("1/2 pill");
  // With no usual dose the strength is not taken for one.
  const liquid = await json<{ id: number }>(add({ dose: "50 mg/ml", doseUnit: "ml" }));
  expect(await log(liquid.id)).toBeNull();

  const bad = await add({ doseUnit: "spoon" });
  expect(bad.status).toBe(400);
  expect(Object.keys((await json<{ fields: object }>(bad)).fields)).toEqual(["doseUnit"]);
  // A body without one, as every body was before, has none.
  expect(await json(add({}))).toMatchObject({ doseUnit: null });
});

test("a medication that doesn't repeat can have doses logged too, and deleting it removes them", async () => {
  const { call, json, petId, health, db } = await setup();
  const { id } = await json<{ id: number }>(
    call(`/api/pets/${petId}/medications`, { method: "POST", body: medication() }),
  );
  for (const notes of ["Morning", "Evening"]) {
    expect(
      (await call(`/api/medications/${id}/doses`, { method: "POST", body: { date: "2026-11-06", notes } })).status,
    ).toBe(201);
  }
  expect((await health()).medications[0]!.doses.map((d) => d.notes)).toEqual(["Evening", "Morning"]);
  expect((await call(`/api/medications/${id}`, { method: "DELETE" })).status).toBe(204);
  expect(db.select().from(medicationDoses).all()).toEqual([]);
});

test("a medication keeps the doses per day it is given, and never with a repeat interval", async () => {
  const { call, json, petId, health } = await setup();
  const created = await call(`/api/pets/${petId}/medications`, {
    method: "POST",
    body: medication({ endDate: "2026-11-15", dosesPerDay: 2 }),
  });
  expect(created.status).toBe(201);
  const { id } = await json<{ id: number }>(created);
  expect((await health()).medications[0]).toMatchObject({ id, endDate: "2026-11-15", dosesPerDay: 2 });
  // A body without it, as every body was before, clears it.
  expect(await json(call(`/api/medications/${id}`, { method: "PUT", body: medication() }))).toMatchObject({
    dosesPerDay: null,
  });
  for (const [body, message] of [
    [medication({ dosesPerDay: 25 }), "Use a whole number from 1 to 24"],
    [
      medication({ dosesPerDay: 2, repeatEvery: 1, repeatUnit: "month" }),
      "Leave empty for a medication that repeats on an interval",
    ],
  ] as const) {
    const bad = await call(`/api/medications/${id}`, { method: "PUT", body });
    expect(bad.status).toBe(400);
    expect((await json<{ fields: object }>(bad)).fields).toEqual({ dosesPerDay: message });
  }
});

const NO_SUPPLY = {
  amountPerDose: null,
  refillsRemaining: null,
  supplyWarnDays: null,
  supplyWarnAmount: null,
  asNeeded: false,
  supply: null,
};

test("the pet list carries each repeating medication and each course, with the doses logged", async () => {
  const { call, json, petId } = await setup();
  const post = (path: string, body: object) => json<{ id: number }>(call(path, { method: "POST", body }));
  await post(`/api/pets/${petId}/medications`, medication());
  const course = await post(
    `/api/pets/${petId}/medications`,
    medication({ drug: "Amoxicillin", endDate: "2026-11-15", dosesPerDay: 2, amountPerDose: 1.5, supplyWarnDays: 3 }),
  );
  await post(`/api/medications/${course.id}/supplies`, { kind: "count", date: "2026-11-06", quantity: 30 });
  for (const date of ["2026-11-07", "2026-11-06", "2026-11-07"]) {
    await post(`/api/medications/${course.id}/doses`, { date, notes: "" });
  }
  const ending = await post(
    `/api/pets/${petId}/medications`,
    medication({ drug: "Gabapentin", endDate: "2026-12-06" }),
  );
  const worming = await post(
    `/api/pets/${petId}/medications`,
    flea({ drug: "milbemax", repeatEvery: 3, repeatUnit: "month" }),
  );
  const fleas = await post(
    `/api/pets/${petId}/medications`,
    flea({ endDate: "2027-01-31", repeatEvery: 1, repeatUnit: "month" }),
  );
  for (const date of ["2026-02-28", "2026-03-28", "2026-01-31"]) {
    await post(`/api/medications/${fleas.id}/doses`, { date, notes: "" });
  }
  await call("/api/pets", { method: "POST", body: { ...PET, name: "Tofu" } });

  const [miso, tofu] = await json<PetSummary[]>(call("/api/pets"));
  // By name; one with no interval, end date or doses per day is left out, and nothing here says what is due.
  expect(miso!.medications).toEqual([
    {
      id: course.id,
      drug: "Amoxicillin",
      startDate: "2026-11-06",
      endDate: "2026-11-15",
      repeatEvery: null,
      repeatUnit: null,
      dosesPerDay: 2,
      asNeeded: false,
      amountPerDose: 1.5,
      refillsRemaining: null,
      supplyWarnDays: 3,
      supplyWarnAmount: null,
      lastDose: "2026-11-07",
      doseDates: ["2026-11-06", "2026-11-07", "2026-11-07"],
      supply: { date: "2026-11-06", quantity: 30, dosesSince: 0 },
    },
    {
      id: fleas.id,
      drug: "Bravecto",
      startDate: "2026-01-31",
      endDate: "2027-01-31",
      repeatEvery: 1,
      repeatUnit: "month",
      dosesPerDay: null,
      ...NO_SUPPLY,
      lastDose: "2026-03-28",
      // The dates are sent only for a medication with doses per day.
      doseDates: [],
    },
    {
      id: ending.id,
      drug: "Gabapentin",
      startDate: "2026-11-06",
      endDate: "2026-12-06",
      repeatEvery: null,
      repeatUnit: null,
      dosesPerDay: null,
      ...NO_SUPPLY,
      lastDose: null,
      doseDates: [],
    },
    {
      id: worming.id,
      drug: "milbemax",
      startDate: "2026-01-31",
      endDate: null,
      repeatEvery: 3,
      repeatUnit: "month",
      dosesPerDay: null,
      ...NO_SUPPLY,
      lastDose: null,
      doseDates: [],
    },
  ]);
  expect(tofu!.medications).toEqual([]);
});

const daily = (fields: object = {}) =>
  medication({ dosesPerDay: 2, amountPerDose: 0.5, refillsRemaining: 2, supplyWarnDays: 7, ...fields });

test("a medication keeps the supply figures it is given", async () => {
  const { call, json, petId, health } = await setup();
  const created = await call(`/api/pets/${petId}/medications`, { method: "POST", body: daily() });
  expect(created.status).toBe(201);
  const { id } = await json<{ id: number }>(created);
  expect((await health()).medications[0]).toMatchObject({
    id,
    amountPerDose: 0.5,
    refillsRemaining: 2,
    supplyWarnDays: 7,
    supplies: [],
  });
  const put = (body: object) => call(`/api/medications/${id}`, { method: "PUT", body });
  for (const [body, fields] of [
    [daily({ amountPerDose: 0 }), { amountPerDose: "Use a number above 0, with up to 3 decimals" }],
    [daily({ amountPerDose: 1e-10 }), { amountPerDose: "Use a number above 0, with up to 3 decimals" }],
    [daily({ amountPerDose: 0.0005 }), { amountPerDose: "Use a number above 0, with up to 3 decimals" }],
    [daily({ refillsRemaining: -1 }), { refillsRemaining: "Use a whole number from 0 to 99" }],
    [daily({ supplyWarnDays: 0 }), { supplyWarnDays: "Use a whole number of days from 1 to 365" }],
  ] as const) {
    const bad = await put(body);
    expect(bad.status).toBe(400);
    expect((await json<{ fields: object }>(bad)).fields).toEqual(fields);
  }
  // A body without them, as every body was before, clears them.
  expect(await json(put(medication()))).toMatchObject({
    amountPerDose: null,
    refillsRemaining: null,
    supplyWarnDays: null,
    supplyWarnAmount: null,
    asNeeded: false,
  });
});

test("a new medication's quantity on hand is its first supply entry, a count that uses no refill", async () => {
  const { call, json, petId, health } = await setup();
  const supply = { date: "2026-11-06", quantity: 28 };
  const created = await call(`/api/pets/${petId}/medications`, { method: "POST", body: daily({ supply }) });
  expect(created.status).toBe(201);
  const { id } = await json<{ id: number }>(created);
  expect((await health()).medications[0]).toMatchObject({
    id,
    refillsRemaining: 2,
    supplies: [{ kind: "count", date: "2026-11-06", quantity: 28, author: "a" }],
  });
  // A bad quantity adds neither the medication nor an entry.
  const bad = await call(`/api/pets/${petId}/medications`, {
    method: "POST",
    body: daily({ supply: { date: "2026-11-06", quantity: -1 } }),
  });
  expect(bad.status).toBe(400);
  expect((await json<{ fields: object }>(bad)).fields).toEqual({
    "supply.quantity": "Use a number from 0, with up to 3 decimals",
  });
  expect((await health()).medications).toHaveLength(1);
  // A change takes no quantity: what is on hand afterwards is a refill or a count of its own.
  const changed = await call(`/api/medications/${id}`, {
    method: "PUT",
    body: daily({ supply: { date: "2026-11-07", quantity: 99 } }),
  });
  expect(changed.status).toBe(200);
  expect((await health()).medications[0]!.supplies).toHaveLength(1);
});

test("a medication given as needed keeps that and its amount to warn under, never with a schedule", async () => {
  // The clock is set, so that a dose is logged after the count and not in the same instant.
  setSystemTime(new Date(2026, 10, 12, 10));
  const { call, json, petId, health } = await setup();
  const asNeeded = (fields: object = {}) =>
    medication({ drug: "Trazodone", asNeeded: true, amountPerDose: 1, supplyWarnAmount: 3, ...fields });
  const created = await call(`/api/pets/${petId}/medications`, {
    method: "POST",
    body: asNeeded({ supply: { date: "2026-11-06", quantity: 10 } }),
  });
  expect(created.status).toBe(201);
  const { id } = await json<{ id: number }>(created);
  expect((await health()).medications[0]).toMatchObject({ id, asNeeded: true, supplyWarnAmount: 3, dosesPerDay: null });
  for (const schedule of [{ dosesPerDay: 2 }, { repeatEvery: 1, repeatUnit: "month" }]) {
    const bad = await call(`/api/medications/${id}`, { method: "PUT", body: asNeeded(schedule) });
    expect(bad.status).toBe(400);
    expect((await json<{ fields: object }>(bad)).fields).toEqual({
      asNeeded: "A medication given as needed has no doses per day and no interval",
    });
  }

  // The pet list carries it with its count and how many doses were logged since, for the browser to work out what is left.
  const dose = (date: string) => call(`/api/medications/${id}/doses`, { method: "POST", body: { date, notes: "" } });
  const listed = async () => (await json<PetSummary[]>(call("/api/pets")))[0]!.medications.find((m) => m.id === id);
  expect(await listed()).toMatchObject({
    asNeeded: true,
    supplyWarnAmount: 3,
    supply: { date: "2026-11-06", quantity: 10, dosesSince: 0 },
  });
  // One the day before the count, which was gone when it was counted; then one the same day and one later.
  setSystemTime(new Date(2026, 10, 12, 10, 1));
  for (const date of ["2026-11-05", "2026-11-06", "2026-11-09"]) expect((await dose(date)).status).toBe(201);
  expect((await listed())!.supply).toEqual({ date: "2026-11-06", quantity: 10, dosesSince: 2 });
  // A new count starts again from what was counted.
  setSystemTime(new Date(2026, 10, 12, 10, 2));
  await call(`/api/medications/${id}/supplies`, {
    method: "POST",
    body: { kind: "count", date: "2026-11-10", quantity: 7 },
  });
  expect((await listed())!.supply).toEqual({ date: "2026-11-10", quantity: 7, dosesSince: 0 });
});

test("refills and counts are kept as a history, and a refill uses one of the refills left", async () => {
  const { call, json, petId, health, db } = await setup();
  const { id } = await json<{ id: number }>(call(`/api/pets/${petId}/medications`, { method: "POST", body: daily() }));
  const record = (body: object) => call(`/api/medications/${id}/supplies`, { method: "POST", body });
  const entry = async () => (await health()).medications.find((m) => m.id === id)!;

  const added = await record({ kind: "refill", date: "2026-11-06", quantity: 30 });
  expect(added.status).toBe(201);
  const refill = await json<{ id: number }>(added);
  expect(refill).toMatchObject({ medicationId: id, kind: "refill", date: "2026-11-06", quantity: 30 });
  const count = await json<{ id: number }>(record({ kind: "count", date: "2026-11-20", quantity: 14.5 }));
  await record({ kind: "refill", date: "2026-11-10", quantity: 60 });
  await record({ kind: "refill", date: "2026-11-11", quantity: 60 });
  // Newest first by date, each with who recorded it; a count leaves the refills alone, and they stop at none.
  expect((await entry()).supplies.map((s) => [s.kind, s.date, s.quantity, s.author])).toEqual([
    ["count", "2026-11-20", 14.5, "a"],
    ["refill", "2026-11-11", 60, "a"],
    ["refill", "2026-11-10", 60, "a"],
    ["refill", "2026-11-06", 30, "a"],
  ]);
  expect((await entry()).refillsRemaining).toBe(0);

  // Corrected and removed; neither changes the refills left.
  const fixed = await call(`/api/medication-supplies/${count.id}`, {
    method: "PUT",
    body: { kind: "count", date: "2026-11-21", quantity: 13 },
  });
  expect(await json(fixed)).toMatchObject({ id: count.id, medicationId: id, date: "2026-11-21", quantity: 13 });
  expect((await call(`/api/medication-supplies/${refill.id}`, { method: "DELETE" })).status).toBe(204);
  expect((await entry()).supplies).toHaveLength(3);
  expect((await entry()).refillsRemaining).toBe(0);
  expect((await call(`/api/medication-supplies/${refill.id}`, { method: "DELETE" })).status).toBe(404);
  const gone = await call(`/api/medication-supplies/${refill.id}`, {
    method: "PUT",
    body: { kind: "count", date: "2026-11-21", quantity: 13 },
  });
  expect(gone.status).toBe(404);
  expect(await json(gone)).toEqual({ error: "Supply entry not found" });

  // An entry is a quantity on a day that has come, on a medication that exists.
  for (const [body, fields] of [
    [{ kind: "refill", date: "2999-01-01", quantity: 30 }, { date: "Can't be in the future" }],
    [{ kind: "count", date: "2026-11-06", quantity: -1 }, { quantity: "Use a number from 0, with up to 3 decimals" }],
    [
      { kind: "count", date: "2026-11-06", quantity: 1.0001 },
      { quantity: "Use a number from 0, with up to 3 decimals" },
    ],
  ] as const) {
    const bad = await record(body);
    expect(bad.status).toBe(400);
    expect((await json<{ fields: object }>(bad)).fields).toEqual(fields);
  }
  expect((await record({ kind: "gift", date: "2026-11-06", quantity: 1 })).status).toBe(400);
  for (const path of ["/api/medications/999/supplies", "/api/medications/abc/supplies"]) {
    const missing = await call(path, { method: "POST", body: { kind: "count", date: "2026-11-06", quantity: 1 } });
    expect(missing.status).toBe(404);
    expect(await json(missing)).toEqual({ error: "Medication not found" });
  }
  expect(db.select().from(medicationSupplies).all()).toHaveLength(3);

  // Refills that are not tracked stay untracked, and deleting the medication removes its history.
  await call(`/api/medications/${id}`, { method: "PUT", body: daily({ refillsRemaining: null }) });
  await record({ kind: "refill", date: "2026-11-22", quantity: 30 });
  expect((await entry()).refillsRemaining).toBeNull();
  expect((await call(`/api/medications/${id}`, { method: "DELETE" })).status).toBe(204);
  expect(db.select().from(medicationSupplies).all()).toEqual([]);
});

test("a dose keeps the time it was given, and the log reads latest first", async () => {
  const { call, json, petId, health } = await setup();
  const { id } = await json<{ id: number }>(
    call(`/api/pets/${petId}/medications`, { method: "POST", body: medication() }),
  );
  const log = (body: object) => call(`/api/medications/${id}/doses`, { method: "POST", body });
  const morning = await json<{ id: number }>(log({ date: "2026-11-26", time: "08:10", notes: "" }));
  expect(morning).toMatchObject({ date: "2026-11-26", time: "08:10" });
  expect(morning).not.toHaveProperty("override");
  await log({ date: "2026-11-26", time: "20:05", notes: "" });
  // Logged before times were kept, or by a caller that sends none.
  await log({ date: "2026-11-25", notes: "" });
  const doses = async () => (await health()).medications[0]!.doses.map((d) => [d.date, d.time, d.author]);
  expect(await doses()).toEqual([
    ["2026-11-26", "20:05", "a"],
    ["2026-11-26", "08:10", "a"],
    ["2026-11-25", null, "a"],
  ]);

  const fixed = await call(`/api/medication-doses/${morning.id}`, {
    method: "PUT",
    body: { date: "2026-11-26", time: "21:30", notes: "" },
  });
  expect(await json(fixed)).toMatchObject({ id: morning.id, time: "21:30" });
  expect((await doses())[0]).toEqual(["2026-11-26", "21:30", "a"]);

  const bad = await log({ date: "2026-11-26", time: "25:00", notes: "" });
  expect(bad.status).toBe(400);
  expect((await json<{ fields: object }>(bad)).fields).toEqual({ time: "Use a valid time" });
});

test("an interaction rule is one row for both medications, entered from either and removed with either", async () => {
  const { call, json, db, petId, health } = await setup();
  const add = async (body: object, pet = petId) =>
    (await json<{ id: number }>(call(`/api/pets/${pet}/medications`, { method: "POST", body }))).id;
  const put = (id: number, body: object) => call(`/api/medications/${id}`, { method: "PUT", body });
  const rules = async () => Object.fromEntries((await health()).medications.map((m) => [m.drug, m.interactions]));
  const methimazole = await add(medication());
  // Registered with the medication: six hours from Methimazole.
  const gabapentin = await add(
    medication({ drug: "Gabapentin", interactions: [{ medicationId: methimazole, hoursApart: 6 }] }),
  );
  expect(await rules()).toEqual({
    Methimazole: [{ medicationId: gabapentin, drug: "Gabapentin", hoursApart: 6 }],
    Gabapentin: [{ medicationId: methimazole, drug: "Methimazole", hoursApart: 6 }],
  });
  expect(db.select().from(medicationInteractions).all()).toMatchObject([
    { petId, medicationAId: methimazole, medicationBId: gabapentin, hoursApart: 6 },
  ]);

  // Entered again from the other side, the pair is still one row; a body without rules leaves them alone.
  const { id: ruleId, createdAt } = db.select().from(medicationInteractions).get()!;
  const meloxicam = await add(medication({ drug: "Meloxicam" }));
  const replaced = await put(
    methimazole,
    medication({
      interactions: [
        { medicationId: gabapentin, hoursApart: null },
        { medicationId: meloxicam, hoursApart: 12 },
      ],
    }),
  );
  expect(replaced.status).toBe(200);
  expect((await put(gabapentin, medication({ drug: "Gabapentin" }))).status).toBe(200);
  expect(await rules()).toEqual({
    Methimazole: [
      { medicationId: gabapentin, drug: "Gabapentin", hoursApart: null },
      { medicationId: meloxicam, drug: "Meloxicam", hoursApart: 12 },
    ],
    Gabapentin: [{ medicationId: methimazole, drug: "Methimazole", hoursApart: null }],
    Meloxicam: [{ medicationId: methimazole, drug: "Methimazole", hoursApart: 12 }],
  });
  expect(db.select().from(medicationInteractions).all()).toHaveLength(2);
  // The pair's row was changed in place, keeping who entered it and when.
  expect(db.select().from(medicationInteractions).all()[0]).toMatchObject({ id: ruleId, createdAt, hoursApart: null });

  // Only the rules a body names are touched: one set from Gabapentin's side leaves Methimazole's
  // other rule alone, and one removed leaves the rest.
  expect(
    (
      await put(
        gabapentin,
        medication({ drug: "Gabapentin", interactions: [{ medicationId: meloxicam, hoursApart: 2 }] }),
      )
    ).status,
  ).toBe(200);
  expect((await rules()).Methimazole).toHaveLength(2);
  expect((await rules()).Gabapentin).toEqual([
    { medicationId: meloxicam, drug: "Meloxicam", hoursApart: 2 },
    { medicationId: methimazole, drug: "Methimazole", hoursApart: null },
  ]);
  const removal = { medicationId: gabapentin, hoursApart: null, remove: true };
  expect((await put(meloxicam, medication({ drug: "Meloxicam", interactions: [removal] }))).status).toBe(200);
  // Removing a rule that is not there changes nothing.
  expect((await put(meloxicam, medication({ drug: "Meloxicam", interactions: [removal] }))).status).toBe(200);
  expect((await rules()).Gabapentin).toEqual([{ medicationId: methimazole, drug: "Methimazole", hoursApart: null }]);
  expect(db.select().from(medicationInteractions).all()).toHaveLength(2);

  // A rule names another medication of the same pet, once, with whole hours.
  const otherPet = (await json<{ id: number }>(call("/api/pets", { method: "POST", body: PET }))).id;
  const elsewhere = await add(medication({ drug: "Advocate" }), otherPet);
  const refused = async (id: number, interactions: object[]) => {
    const res = await put(id, medication({ interactions }));
    expect(res.status).toBe(400);
    return (await json<{ fields: Record<string, string> }>(res)).fields;
  };
  const wrong = { interactions: "Choose from this pet's other medications" };
  expect(await refused(methimazole, [{ medicationId: elsewhere, hoursApart: 6 }])).toEqual(wrong);
  expect(await refused(methimazole, [{ medicationId: methimazole, hoursApart: 6 }])).toEqual(wrong);
  expect(await refused(methimazole, [{ medicationId: 999, hoursApart: 6 }])).toEqual(wrong);
  const twice = [
    { medicationId: gabapentin, hoursApart: 6 },
    { medicationId: gabapentin, hoursApart: null },
  ];
  expect(await refused(methimazole, twice)).toEqual({ interactions: "One rule for each medication" });
  for (const hoursApart of [0, 1.5, 721]) {
    expect(await refused(methimazole, [{ medicationId: gabapentin, hoursApart }])).toEqual({
      "interactions.0.hoursApart": "Use a whole number of hours from 1 to 720",
    });
  }
  const added = await call(`/api/pets/${petId}/medications`, {
    method: "POST",
    body: medication({ drug: "Stray", interactions: [{ medicationId: elsewhere, hoursApart: 6 }] }),
  });
  expect(added.status).toBe(400);
  // Nothing refused was stored, not even the medication.
  expect(Object.keys(await rules())).toHaveLength(3);
  expect(db.select().from(medicationInteractions).all()).toHaveLength(2);

  // The database itself refuses a pair out of order, a pair twice, and a pair across two pets.
  const row = { petId, hoursApart: null, createdBy: 1, createdAt: 0 };
  const insert = (values: { medicationAId: number; medicationBId: number; petId?: number }) => () =>
    db
      .insert(medicationInteractions)
      .values({ ...row, ...values })
      .run();
  expect(insert({ medicationAId: gabapentin, medicationBId: methimazole })).toThrow();
  expect(insert({ medicationAId: methimazole, medicationBId: gabapentin })).toThrow();
  expect(insert({ medicationAId: gabapentin, medicationBId: elsewhere })).toThrow();
  expect(insert({ medicationAId: gabapentin, medicationBId: elsewhere, petId: otherPet })).toThrow();
  expect(insert({ medicationAId: gabapentin, medicationBId: 999 })).toThrow();

  // Deleting either medication removes its rules, from both sides.
  expect((await call(`/api/medications/${gabapentin}`, { method: "DELETE" })).status).toBe(204);
  expect(await rules()).toEqual({
    Methimazole: [{ medicationId: meloxicam, drug: "Meloxicam", hoursApart: 12 }],
    Meloxicam: [{ medicationId: methimazole, drug: "Methimazole", hoursApart: 12 }],
  });
  expect((await call(`/api/pets/${petId}`, { method: "DELETE" })).status).toBe(204);
  expect(db.select().from(medicationInteractions).all()).toEqual([]);
});

test("a dose that breaks a rule is refused with the reason until it is overruled", async () => {
  const { call, json, token, petId, health } = await setup();
  const add = async (body: object) =>
    (await json<{ id: number }>(call(`/api/pets/${petId}/medications`, { method: "POST", body }))).id;
  const methimazole = await add(medication());
  const gabapentin = await add(
    medication({ drug: "Gabapentin", interactions: [{ medicationId: methimazole, hoursApart: 6 }] }),
  );
  const meloxicam = await add(
    medication({ drug: "Meloxicam", interactions: [{ medicationId: gabapentin, hoursApart: null }] }),
  );
  const sam = await token({ email: "sam@example.com" });
  const log = (id: number, body: object, jwt?: string) =>
    call(`/api/medications/${id}/doses`, { method: "POST", jwt, body: { notes: "", ...body } });
  const count = async () => (await health()).medications.reduce((n, m) => n + m.doses.length, 0);

  // Sam gave the Methimazole at 08:10; a moment later a tries the Gabapentin.
  expect((await log(methimazole, { date: "2026-11-26", time: "08:10" }, sam)).status).toBe(201);
  const refused = await log(gabapentin, { date: "2026-11-26", time: "09:00" });
  expect(refused.status).toBe(409);
  expect(await json(refused)).toEqual({
    error: "This dose breaks a rule with another medication",
    conflicts: [
      {
        medicationId: methimazole,
        drug: "Methimazole",
        hoursApart: 6,
        dose: { date: "2026-11-26", time: "08:10", author: "sam" },
      },
    ],
  });
  expect(await count()).toBe(1);
  // The rule holds from the other side, and across midnight.
  expect((await log(methimazole, { date: "2026-11-26", time: "23:00" })).status).toBe(201);
  expect((await log(gabapentin, { date: "2026-11-27", time: "04:59" })).status).toBe(409);
  // Six hours on, it is fine; overruled, it is logged whatever the rule says.
  const later = await json<{ id: number }>(log(gabapentin, { date: "2026-11-27", time: "05:00" }));
  expect(later).toMatchObject({ time: "05:00" });
  expect((await log(methimazole, { date: "2026-11-27", time: "06:00" })).status).toBe(409);
  expect((await log(methimazole, { date: "2026-11-27", time: "06:00", override: true })).status).toBe(201);

  // Never together: refused the day the other was given, with no time needed.
  const never = await log(meloxicam, { date: "2026-11-27" });
  expect(never.status).toBe(409);
  expect((await json<{ conflicts: object[] }>(never)).conflicts).toMatchObject([
    { drug: "Gabapentin", hoursApart: null, dose: { date: "2026-11-27", time: "05:00", author: "a" } },
  ]);
  expect((await log(meloxicam, { date: "2026-11-28" })).status).toBe(201);

  // A dose moved onto a broken rule is refused the same way; its notes can always be corrected.
  const edit = (body: object) => call(`/api/medication-doses/${later.id}`, { method: "PUT", body });
  const moved = await edit({ date: "2026-11-27", time: "02:00", notes: "" });
  expect(moved.status).toBe(409);
  expect((await json<{ conflicts: { drug: string }[] }>(moved)).conflicts.map((c) => c.drug)).toEqual(["Methimazole"]);
  expect((await edit({ date: "2026-11-27", time: "05:00", notes: "With food" })).status).toBe(200);
  expect((await edit({ date: "2026-11-27", time: "02:00", notes: "", override: true })).status).toBe(200);
  expect(await count()).toBe(5);
});
