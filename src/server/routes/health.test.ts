import { expect, test } from "bun:test";
import { conditions, medicationDoses, medications, vaccinations } from "../db/schema";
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

test("the pet list carries each repeating medication and each course, with the doses logged", async () => {
  const { call, json, petId } = await setup();
  const post = (path: string, body: object) => json<{ id: number }>(call(path, { method: "POST", body }));
  await post(`/api/pets/${petId}/medications`, medication());
  const course = await post(
    `/api/pets/${petId}/medications`,
    medication({ drug: "Amoxicillin", endDate: "2026-11-15", dosesPerDay: 2 }),
  );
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
      lastDose: "2026-11-07",
      doseDates: ["2026-11-06", "2026-11-07", "2026-11-07"],
    },
    {
      id: fleas.id,
      drug: "Bravecto",
      startDate: "2026-01-31",
      endDate: "2027-01-31",
      repeatEvery: 1,
      repeatUnit: "month",
      dosesPerDay: null,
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
      lastDose: null,
      doseDates: [],
    },
  ]);
  expect(tofu!.medications).toEqual([]);
});
