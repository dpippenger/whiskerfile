import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { appointmentInput } from "../../shared/calendar";
import { addDays, localToday } from "../../shared/dates";
import {
  conditionInput,
  medicationDoseInput,
  medicationInput,
  medicationSupplyInput,
  vaccinationInput,
} from "../../shared/health";
import { analyteInput, labReportInput, labResultInput } from "../../shared/labs";
import { chipRegistryInput, petInput } from "../../shared/pets";
import { attachmentInput, entryInput, vitalsInput } from "../../shared/records";
import { vetInput } from "../../shared/vets";
import { files, measurements, pets, users } from "../db/schema";
import { startApi } from "../test-support";
import { petTools } from "../chat";
import { isPetFile, recordTools } from "./records";
import type { View } from "./views";

const TODAY = localToday();
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

async function setup() {
  const { db, ctx, call } = await startApi();
  const person = (name: string) =>
    db
      .insert(users)
      .values({ email: `${name}@example.com`, name, createdAt: 0 })
      .returning()
      .get();
  const [riley, sam] = [person("riley"), person("sam")];
  const tools = recordTools(ctx);
  /** Runs a tool and reads its JSON. */
  const use = async <T = Record<string, View>>(name: string, args: object = {}, user = riley): Promise<T> => {
    const [content] = await tools.find((t) => t.name === name)!.run(args, user);
    return JSON.parse((content as { text: string }).text) as T;
  };
  const list = async (name: string, args: object = {}) => (await use<{ records: View[] }>(name, args)).records;
  /** Saves a record and gives it as it is then shown. */
  const save = async (kind: string, args: object, user = riley) => {
    const { record } = await use(`save_${kind}`, args, user);
    return record as View & { id: number };
  };
  const pet = await save("pet", { name: "Mochi", species: "cat" });
  const upload = async (name: string, user = riley) => {
    const content = Buffer.from([...PNG, ...Buffer.from(name)]).toString("base64");
    return (await use<{ fileId: number }>("upload_file", { name, content }, user)).fileId;
  };
  return { db, ctx, call, tools, use, list, save, petId: pet.id, upload, riley, sam };
}

test("a visit is saved in the units given, shown in both, and signed by the token's owner", async () => {
  const { save, list, petId, upload, sam, db } = await setup();
  const vet = await save("vet", { name: "Dr. Okafor", clinic: "Northside" });
  const fileId = await upload("discharge.png");
  const visit = await save(
    "visit",
    {
      petId,
      kind: "vet",
      date: "2026-03-04",
      vetId: vet.id,
      reason: "Annual exam",
      vitals: { weight: { value: 10, unit: "lb" }, temperature: { value: 101.3, unit: "f" }, heart_rate: 180 },
      fileIds: [fileId],
    },
    sam,
  );
  const shown = {
    id: visit.id,
    kind: "vet",
    date: "2026-03-04",
    vetId: vet.id,
    vet: "Dr. Okafor · Northside",
    reason: "Annual exam",
    vitals: { weight: { kg: 4.536, lb: 10 }, temperature: { c: 38.5, f: 101.3 }, heart_rate: 180 },
    files: [{ fileId, name: "discharge.png", type: "image/png" }],
    recordedBy: "sam",
  };
  expect(visit).toEqual(shown);
  expect(await list("list_visits", { petId })).toEqual([shown]);
  expect(db.select().from(measurements).all()).toContainEqual(expect.objectContaining({ kind: "weight", value: 4536 }));
});

test("an update changes only the fields it names, for every kind of record", async () => {
  const { save, petId, upload, ctx, sam } = await setup();
  const vet = await save("vet", {
    name: "Dr. Okafor",
    clinic: "Northside",
    phone: "555 010 0142",
    email: "a@northside.example",
    address: "1 Main St",
    website: "https://northside.example",
    notes: "Open late",
  });
  const registry = await save("chip_registry", { name: "PetTag", website: "https://pettag.example", phone: "555" });
  const labTest = await save("lab_test", { code: "ZZT", name: "Zed", category: "other", defaultUnit: "u" });
  const [scan, letter, photo] = [await upload("scan"), await upload("letter"), await upload("photo")];
  const profile = {
    breed: "Siamese",
    sex: "female",
    reproductive: "altered",
    dob: "2020-01-02",
    dobEstimated: true,
    coatColor: "seal",
    eyeColor: "blue",
    microchip: "985",
    chipRegistryId: registry.id,
    photoFileId: photo,
    vetId: vet.id,
    notes: "Shy",
  };
  await save("pet", { id: petId, ...profile });
  const visit = await save("visit", {
    petId,
    kind: "vet",
    date: "2026-03-04",
    vetId: vet.id,
    reason: "Exam",
    notes: "All well",
    vitals: {
      weight: { value: 4.5, unit: "kg" },
      temperature: { value: 38.5, unit: "c" },
      heart_rate: 180,
      respiratory_rate: 24,
      body_condition: 5,
    },
    fileIds: [scan, letter],
  });
  const other = await save("medication", { petId, drug: "Meloxicam", startDate: "2026-01-01" });
  const drug = await save("medication", {
    petId,
    drug: "Gabapentin",
    dose: "50 mg",
    doseUnit: "pill",
    amountPerDose: 0.5,
    frequency: "twice daily",
    startDate: "2026-01-01",
    endDate: "2026-02-01",
    reason: "Pain",
    notes: "With food",
    dosesPerDay: 2,
    refillsRemaining: 3,
    supplyWarnDays: 7,
    interactions: [{ medicationId: other.id, hoursApart: 6 }],
  });
  const weighIn = await save("weight", { petId, date: "2026-03-01", weight: { value: 9.99, unit: "lb" } });
  const filed = await save("file", { petId, fileId: letter, label: "Letter", date: "2026-01-01" });
  /** A record with every field filled, a change to one of them, and the one cell that may differ after it. */
  const cases: [kind: string, id: number, change: object, cell: string][] = [
    ["pet", petId, { notes: "Bold" }, `pets.${petId}.notes`],
    ["visit", visit.id, { reason: "Annual exam" }, `entries.${visit.id}.reason`],
    ["weight", weighIn.id, { date: "2026-03-02" }, `measurements.${weighIn.id}.date`],
    [
      "lab_report",
      (
        await save("lab_report", {
          petId,
          date: "2026-03-04",
          source: "in_house",
          lab: "Northside",
          accession: "A1",
          vetId: vet.id,
          visitId: visit.id,
          notes: "Fasted",
          results: [
            { test: "CREA", value: "1.20", unit: "mg/dL", refLow: 0.8, refHigh: 2.4 },
            { test: "ZZT", value: "<0.5" },
          ],
          fileIds: [scan],
        })
      ).id,
      { notes: "Not fasted" },
      "lab_reports.1.notes",
    ],
    [
      "vaccination",
      (
        await save("vaccination", {
          petId,
          vaccine: "Rabies",
          dateGiven: "2026-01-01",
          dueDate: "2027-01-01",
          lot: "L1",
          vetId: vet.id,
          notes: "Left leg",
        })
      ).id,
      { lot: "L2" },
      "vaccinations.1.lot",
    ],
    ["medication", drug.id, { reason: "Arthritis" }, `medications.${drug.id}.reason`],
    [
      "dose",
      (await save("dose", { medicationId: drug.id, date: "2026-01-02", time: "08:00", dose: "1 pill", notes: "Late" }))
        .id,
      { notes: "On time" },
      "medication_doses.1.notes",
    ],
    [
      "supply",
      (await save("supply", { medicationId: drug.id, kind: "count", date: "2026-01-02", quantity: 30 })).id,
      { quantity: 28 },
      "medication_supplies.1.quantity",
    ],
    [
      "condition",
      (
        await save("condition", {
          petId,
          kind: "diagnosis",
          title: "Arthritis",
          date: "2026-01-01",
          resolvedOn: "2026-02-01",
          notes: "Mild",
        })
      ).id,
      { title: "Osteoarthritis" },
      "conditions.1.title",
    ],
    [
      "appointment",
      (
        await save("appointment", {
          petId,
          date: "2027-01-01",
          time: "09:30",
          vetId: vet.id,
          reason: "Check-up",
          notes: "Bring records",
        })
      ).id,
      { time: "10:00" },
      "appointments.1.time",
    ],
    ["file", filed.id, { label: "Note" }, `attachments.${filed.id}.label`],
    ["vet", vet.id, { phone: "555 010 0199" }, `vets.${vet.id}.phone`],
    ["lab_test", labTest.id, { name: "Zeta" }, `analytes.${labTest.id}.name`],
    ["chip_registry", registry.id, { phone: "556" }, `chip_registries.${registry.id}.phone`],
  ];

  /** Every row of every table, by "table.id.column". */
  const everything = () => {
    const cells = new Map<string, unknown>();
    const tables = ctx.sqlite.query("select name from sqlite_master where type = 'table'").all() as { name: string }[];
    for (const { name } of tables) {
      for (const row of ctx.sqlite.query(`select * from "${name}"`).all() as Record<string, unknown>[]) {
        for (const [column, value] of Object.entries(row)) cells.set(`${name}.${String(row.id)}.${column}`, value);
      }
    }
    return cells;
  };

  for (const [kind, id, change, cell] of cases) {
    const before = everything();
    const saved = await save(kind, { id, ...change }, sam);
    expect(saved).toMatchObject({ id, ...change });
    const after = everything();
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
      (key) => before.get(key) !== after.get(key),
    );
    expect(changed.filter((key) => !key.endsWith(".updated_at"))).toEqual([cell]);
  }
});

test("vitals are added, corrected and removed one at a time", async () => {
  const { save, petId } = await setup();
  const vitals = { weight: { value: 4.5, unit: "kg" }, temperature: { value: 38.5, unit: "c" }, heart_rate: 180 };
  const { id } = await save("visit", { petId, kind: "home", date: "2026-03-04", vitals });
  const changed = await save("visit", { id, vitals: { heart_rate: 200, body_condition: 5, temperature: null } });
  expect(changed.vitals).toEqual({ weight: { kg: 4.5, lb: 9.92 }, heart_rate: 200, body_condition: 5 });
});

test("lab results are added, corrected and removed by test code, the rest staying as printed", async () => {
  const { save, use, petId } = await setup();
  const { id } = await save("lab_report", {
    petId,
    date: "2026-03-04",
    source: "reference_lab",
    results: [
      { test: "crea", value: "1.20", unit: "mg/dL", refLow: 0.8, refHigh: 2.4 },
      { test: "BUN", value: "44", unit: "mg/dL", refLow: 16, refHigh: 37 },
    ],
  });
  const report = await save("lab_report", {
    id,
    // The range and unit of a result being corrected stay.
    results: [
      { test: "CREA", value: "2.60" },
      { test: "GLU", value: "<100" },
    ],
    removeTests: ["BUN"],
  });
  const crea = { test: "CREA", value: "2.60", unit: "mg/dL", refLow: 0.8, refHigh: 2.4, flag: "high" };
  expect(report.results).toHaveLength(2);
  expect(report.results).toContainEqual(expect.objectContaining(crea));
  expect(report.results).toContainEqual({ test: "GLU", name: "Glucose", value: "<100" });

  const refused = (args: object) => use("save_lab_report", { id, ...args });
  await expect(refused({ results: [{ test: "NOPE", value: "1" }] })).rejects.toThrow("No test has the code NOPE");
  await expect(refused({ results: [{ test: "BUN" }] })).rejects.toThrow("value of BUN:");
  await expect(refused({ results: [{ test: "CREA", refHigh: 0.1 }] })).rejects.toThrow(
    "refHigh of CREA: Must be at least the low limit",
  );
  const twice = [
    { test: "BUN", value: "1" },
    { test: "bun", value: "2" },
  ];
  await expect(refused({ results: twice })).rejects.toThrow("bun is named twice");
  await expect(refused({ removeTests: ["CREA", "GLU"] })).rejects.toThrow("results: Add at least one result");
  await expect(refused({ visitId: 99 })).rejects.toThrow("visitId: Not a visit of this pet");
});

test("files named for a visit or a report join the ones already there, until they are taken off", async () => {
  const { save, list, petId, upload } = await setup();
  const [a, b, c] = [await upload("a"), await upload("b"), await upload("c")];
  const ids = (record: View) => (record.files as { fileId: number }[] | undefined)?.map((f) => f.fileId).sort();
  const visit = await save("visit", { petId, kind: "home", date: "2026-03-04", fileIds: [a] });
  expect(ids(await save("visit", { id: visit.id, fileIds: [b] }))).toEqual([a, b]);
  expect(ids(await save("visit", { id: visit.id, fileIds: [c], removeFileIds: [a] }))).toEqual([b, c]);
  expect(ids(await save("visit", { id: visit.id, removeFileIds: [b, c] }))).toBeUndefined();

  const results = [{ test: "BUN", value: "20" }];
  const report = await save("lab_report", { petId, date: "2026-03-04", source: "other", results, fileIds: [b] });
  expect(ids(await save("lab_report", { id: report.id, fileIds: [c] }))).toEqual([b, c]);

  const filed = await save("file", { petId, fileId: a, date: "2026-03-05", label: "Certificate" });
  const files = await list("list_files", { petId });
  expect(files.map((f) => [f.id, f.fileId, f.labReportId])).toEqual([
    [filed.id, a, undefined],
    [undefined, c, report.id],
    [undefined, b, report.id],
  ]);
  await expect(save("file", { id: filed.id, fileId: b })).rejects.toThrow("can't be swapped");
});

test("a dose that breaks a rule is refused with the reason, unless it is overridden", async () => {
  const { save, use, petId } = await setup();
  const meloxicam = await save("medication", { petId, drug: "Meloxicam", startDate: "2026-01-01" });
  const sucralfate = await save("medication", {
    petId,
    drug: "Sucralfate",
    startDate: "2026-01-01",
    interactions: [{ medicationId: meloxicam.id, hoursApart: 2 }],
  });
  expect(sucralfate.interactions).toEqual([
    { medicationId: meloxicam.id, rule: "Keep 2 hours apart from Meloxicam", hoursApart: 2 },
  ]);
  await save("dose", { medicationId: meloxicam.id, date: "2026-01-05", time: "08:00" });
  const dose = { medicationId: sucralfate.id, date: "2026-01-05", time: "09:00" };
  await expect(use("save_dose", dose)).rejects.toThrow(
    /Keep 2 hours apart from Meloxicam, which riley gave on .*override/,
  );
  expect(await save("dose", { ...dose, override: true })).toMatchObject({ drug: "Sucralfate", givenBy: "riley" });

  // A rule is taken away on its own, and only when named.
  await save("medication", {
    id: sucralfate.id,
    interactions: [{ medicationId: meloxicam.id, hoursApart: null, remove: true }],
  });
  expect(await save("dose", { ...dose, time: "08:30" })).toMatchObject({ time: "08:30" });
});

test("a refusal names every invalid field and saves nothing", async () => {
  const { save, use, list, petId } = await setup();
  const vitals = { weight: { value: 900, unit: "kg" } };
  const bad = use("save_visit", { petId, kind: "vet", date: "2026-02-30", vetId: 9, vitals });
  await expect(bad).rejects.toThrow("Not saved. date: Use a valid date; vitals.weight: Too high");
  await expect(use("save_visit", { petId, kind: "vet", date: "2026-02-03", vetId: 9 })).rejects.toThrow("Unknown vet");
  await expect(use("save_weight", { petId, date: "2026-02-03" })).rejects.toThrow("weight:");
  await expect(use("save_visit", { kind: "vet", date: "2026-02-03" })).rejects.toThrow("petId: needed for a new visit");
  await expect(use("save_visit", { petId: 99, kind: "vet", date: "2026-02-03" })).rejects.toThrow("Pet not found");
  await expect(use("save_visit", { petId, colour: "red" })).rejects.toThrow("Some arguments are invalid.");
  await expect(use("save_visit", { id: 99, reason: "x" })).rejects.toThrow("There is no visit 99.");
  expect(await list("list_visits", { petId })).toEqual([]);

  // An id from another pet's list is caught when the pet is named too.
  const visit = await save("visit", {
    petId,
    kind: "vet",
    date: "2026-02-03",
    vitals: { weight: { value: 4, unit: "kg" } },
  });
  const other = await save("pet", { name: "Otis", species: "dog" });
  await expect(use("save_visit", { id: visit.id, petId: other.id, reason: "x" })).rejects.toThrow(
    `belongs to pet ${petId}, not ${other.id}`,
  );
  // A visit's weight is the visit's.
  await expect(use("save_weight", { id: 1, date: "2026-02-04" })).rejects.toThrow("change it with save_visit");
  await expect(use("upload_file", { name: "a.pdf", content: "not base64!" })).rejects.toThrow("not valid base64");
  await expect(use("upload_file", { name: "a.pdf", content: "" })).rejects.toThrow("the file is empty");
});

test("changes made at the same time don't undo each other", async () => {
  const { save, petId } = await setup();
  const { id } = await save("condition", { petId, kind: "allergy", title: "Chicken", date: "2026-01-01" });
  await Promise.all([
    save("condition", { id, notes: "Itching" }),
    save("condition", { id, title: "Poultry" }),
    save("condition", { id: 99, title: "None" }).catch(() => {}),
    save("condition", { id, resolvedOn: "2026-03-01" }),
  ]);
  expect(await save("condition", { id })).toMatchObject({
    title: "Poultry",
    notes: "Itching",
    resolvedOn: "2026-03-01",
  });
});

test("recording a visit removes the appointment it was booked as", async () => {
  const { save, list, petId } = await setup();
  const { id } = await save("appointment", { petId, date: TODAY, time: "09:30", reason: "Check-up" });
  expect(await list("list_appointments", { petId })).toMatchObject([{ id, time: "09:30", recordedBy: "riley" }]);
  await save("visit", { petId, kind: "vet", date: TODAY, appointmentId: id });
  expect(await list("list_appointments", { petId })).toEqual([]);
});

test("every kind of record but a pet can be deleted, and the answer shows what it was", async () => {
  const { save, use, tools, petId, upload, list } = await setup();
  const drug = await save("medication", { petId, drug: "Gabapentin", startDate: "2026-01-01" });
  const made: Record<string, View & { id: number }> = {
    dose: await save("dose", { medicationId: drug.id, date: "2026-01-02" }),
    supply: await save("supply", { medicationId: drug.id, kind: "count", date: "2026-01-02", quantity: 3 }),
    medication: drug,
    visit: await save("visit", { petId, kind: "vet", date: "2026-01-02", reason: "Exam" }),
    weight: await save("weight", { petId, date: "2026-01-02", weight: { value: 4, unit: "kg" } }),
    file: await save("file", { petId, fileId: await upload("a"), date: "2026-01-02" }),
    lab_report: await save("lab_report", {
      petId,
      date: "2026-01-02",
      source: "other",
      results: [{ test: "BUN", value: "20" }],
    }),
    vaccination: await save("vaccination", { petId, vaccine: "Rabies", dateGiven: "2026-01-02" }),
    condition: await save("condition", { petId, kind: "other", title: "Lump", date: "2026-01-02" }),
    appointment: await save("appointment", { petId, date: "2027-01-02" }),
    vet: await save("vet", { name: "Dr. Lee" }),
    lab_test: await save("lab_test", { code: "ZZT", name: "Zed", category: "other" }),
    chip_registry: await save("chip_registry", { name: "PetTag" }),
  };
  const deleting = tools.find((t) => t.name === "delete_record")!.input.shape.type as z.ZodEnum;
  expect(Object.keys(made).sort()).toEqual([...deleting.options].map(String).sort());
  for (const [type, { id }] of Object.entries(made)) {
    const { record } = await use("delete_record", { type, id });
    expect(record).toMatchObject({ id });
    await expect(use("delete_record", { type, id })).rejects.toThrow(/There is no .* \d+\./);
  }
  expect((await use<View>("get_pet", { petId })).recordCounts).toEqual({
    visits: 0,
    labReports: 0,
    medications: 0,
    vaccinations: 0,
    conditions: 0,
    appointments: 0,
    files: 0,
  });

  await expect(use("delete_record", { type: "pet", id: petId })).rejects.toThrow("type:");
  // What something else still needs stays.
  await save("lab_report", { petId, date: "2026-01-02", source: "other", results: [{ test: "BUN", value: "20" }] });
  const bun = (await list("list_lab_tests")).find((t) => t.code === "BUN")!.id;
  await expect(use("delete_record", { type: "lab_test", id: bun })).rejects.toThrow("Lab results use this test");
});

test("lists go by date, newest first, and labs by test", async () => {
  const { save, list, use, petId } = await setup();
  const report = (date: string, ...codes: string[]) =>
    save("lab_report", { petId, date, source: "other", results: codes.map((test) => ({ test, value: "1.0" })) });
  await report("2026-01-01", "BUN", "CREA");
  await report("2026-03-01", "BUN");
  await report("2026-02-01", "CREA");
  const dates = async (args: object) => (await list("list_lab_reports", { petId, ...args })).map((r) => r.date);
  expect(await dates({})).toEqual(["2026-03-01", "2026-02-01", "2026-01-01"]);
  expect(await dates({ from: "2026-02-01" })).toEqual(["2026-03-01", "2026-02-01"]);
  expect(await dates({ from: "2026-01-02", to: "2026-02-01" })).toEqual(["2026-02-01"]);
  const crea = await list("list_lab_reports", { petId, tests: ["crea"] });
  expect(crea.map((r) => [r.date, (r.results as View[]).map((x) => x.test)])).toEqual([
    ["2026-02-01", ["CREA"]],
    ["2026-01-01", ["CREA"]],
  ]);
  await expect(use("list_lab_reports", { petId, tests: ["XX"] })).rejects.toThrow("No test has the code XX");
  await expect(use("list_lab_reports", { petId, from: "March" })).rejects.toThrow("from: Use a valid date");

  // Something that lasts is in a period that any of it falls in.
  await save("condition", { petId, kind: "diagnosis", title: "Old", date: "2024-01-01", resolvedOn: "2024-06-01" });
  await save("condition", { petId, kind: "diagnosis", title: "Lasting", date: "2024-01-01" });
  const titles = async (args: object) => (await list("list_conditions", { petId, ...args })).map((c) => c.title);
  expect(await titles({ from: "2026-01-01" })).toEqual(["Lasting"]);
  expect(await titles({ to: "2024-05-01" })).toEqual(["Lasting", "Old"]);

  await save("weight", { petId, date: "2026-01-05", weight: { value: 45, unit: "kg" } });
  await save("visit", { petId, kind: "home", date: "2026-01-06", vitals: { heart_rate: 100 } });
  expect(await list("list_vitals", { petId })).toMatchObject([{ heart_rate: 100, visitId: 1 }, { weight: { kg: 45 } }]);
  expect(await list("list_vitals", { petId, kind: "weight" })).toEqual([
    { date: "2026-01-05", weightId: 1, weight: { kg: 45, lb: 99.21 }, recordedBy: "riley" },
  ]);
});

test("on one day the last reading recorded comes first, and the latest weight is the app's", async () => {
  const { save, list, use, call, petId } = await setup();
  const date = "2026-03-04";
  const kg = (value: number) => ({ weight: { value, unit: "kg" } });
  const latest = async () => {
    const { latestWeight } = await use<{ latestWeight: { kg: number } }>("get_pet", { petId });
    const [pet] = (await (await call("/api/pets")).json()) as { weights: { value: number }[] }[];
    // As the dashboard has it: the last of the weights, in grams.
    expect(pet!.weights.at(-1)!.value).toBe(latestWeight.kg * 1000);
    return latestWeight.kg;
  };
  await save("weight", { petId, date, ...kg(4) });
  const visit = await save("visit", { petId, kind: "vet", date, vitals: { ...kg(5), heart_rate: 180 } });
  expect(await latest()).toBe(5);
  await save("weight", { petId, date, ...kg(6) });
  expect(await latest()).toBe(6);
  // A vital added later counts for its own kind and for the visit as a whole, not for the visit's weight.
  await save("visit", { id: visit.id, vitals: { temperature: { value: 38.5, unit: "c" } } });
  expect(await latest()).toBe(6);
  const kgs = async (args: object) =>
    (await list("list_vitals", { petId, ...args })).map((v) => (v.weight as { kg: number }).kg);
  expect(await kgs({ kind: "weight" })).toEqual([6, 5, 4]);
  expect(await kgs({})).toEqual([5, 6, 4]);
});

test("doses on one day go by time and then by when they were logged, whichever medication they are of", async () => {
  const { save, list, petId } = await setup();
  const [a, b] = [
    await save("medication", { petId, drug: "A", startDate: "2026-01-01" }),
    await save("medication", { petId, drug: "B", startDate: "2026-01-02" }),
  ];
  const give = (medication: { id: number }, time: string | null, notes: string) =>
    save("dose", { medicationId: medication.id, date: "2026-03-04", time, notes });
  await give(b, "08:00", "first");
  await give(a, "08:00", "second");
  await give(b, "08:00", "third");
  await give(a, null, "no time");
  await give(b, "07:00", "early");
  expect((await list("list_doses", { petId })).map((d) => d.notes)).toEqual([
    "third",
    "second",
    "first",
    "early",
    "no time",
  ]);
});

type Page = { records: View[]; notShown?: string };

/** Follows a list to its end as its notes say to, and gives each answer's records. */
async function pages(ask: (args: object) => Promise<Page>, args: object): Promise<View[][]> {
  const found: View[][] = [];
  let skip: number | undefined;
  do {
    const page = await ask({ ...args, ...(skip && { skip }) });
    found.push(page.records);
    skip = page.notShown
      ? Number(/ask again with the same arguments and skip: (\d+)\.$/.exec(page.notShown)![1])
      : undefined;
  } while (skip);
  return found;
}

test("a list too long for one answer is read to its end, each record once, even all on one day", async () => {
  const { save, use, petId } = await setup();
  for (let i = 1; i <= 14; i++) {
    await save("visit", { petId, kind: "home", date: "2026-01-01", reason: `Visit ${i}`, notes: "x".repeat(7900) });
  }
  const first = await use<Page>("list_visits", { petId });
  expect(first.notShown).toBe("8 more did not fit. For the next ones, ask again with the same arguments and skip: 6.");
  const read = await pages((args) => use<Page>("list_visits", args), { petId, from: "2026-01-01" });
  expect(read.map((page) => page.length)).toEqual([6, 6, 2]);
  expect(read.flat().map((v) => v.id)).toEqual(Array.from({ length: 14 }, (_, i) => 14 - i));
});

test("a list without dates goes on the same way", async () => {
  const { save, use } = await setup();
  for (let i = 0; i < 30; i++)
    await save("vet", { name: `Vet ${String(i).padStart(2, "0")}`, notes: "x".repeat(2000) });
  const read = await pages((args) => use<Page>("list_vets", args), {});
  expect(read.length).toBe(2);
  expect(read.flat().map((v) => v.name)).toEqual(
    Array.from({ length: 30 }, (_, i) => `Vet ${String(i).padStart(2, "0")}`),
  );
});

test("a chat follows a long list as well, and every list can be followed", async () => {
  const { ctx, db, save, petId, riley, tools } = await setup();
  for (let i = 0; i < 8; i++) {
    await save("visit", { petId, kind: "home", date: "2026-01-01", notes: "x".repeat(7900) });
  }
  const pet = db.select().from(pets).where(eq(pets.id, petId)).get()!;
  const visits = petTools(recordTools(ctx), { pet, user: riley, isPetFile: () => false }).find(
    (t) => t.name === "list_visits",
  )!;
  const ask = async (args: object) => {
    const [content] = await visits.run(args, new AbortController().signal);
    return JSON.parse((content as { text: string }).text) as Page;
  };
  expect((await pages(ask, {})).flat().map((v) => v.id)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);

  const lists = tools.filter((t) => t.name.startsWith("list_"));
  expect(lists.filter((t) => !("skip" in t.input.shape))).toEqual([]);
});

test("a medication shows where it stands: the next dose, the supply and what was given", async () => {
  const { save, list, petId } = await setup();
  const start = addDays(TODAY, -3);
  const { id } = await save("medication", {
    petId,
    drug: "Gabapentin",
    dose: "50 mg",
    doseUnit: "pill",
    amountPerDose: 0.5,
    dosesPerDay: 1,
    startDate: start,
  });
  await save("supply", { medicationId: id, kind: "refill", date: TODAY, quantity: 5 });
  // Without a dose of its own it is the usual one.
  await save("dose", { medicationId: id, date: TODAY, time: "08:00" });
  await save("dose", { medicationId: id, date: start });
  expect(await list("list_medications", { petId })).toMatchObject([
    {
      id,
      state: "current",
      usualDose: "1/2 pill (50 mg)",
      dosesLogged: 2,
      lastDose: { date: TODAY, time: "08:00", dose: "1/2 pill" },
      nextDoseDue: addDays(TODAY, 1),
      runsOutOn: addDays(TODAY, 10),
    },
  ]);
  expect((await list("list_doses", { petId, medicationId: id, from: TODAY })).map((d) => d.dose)).toEqual(["1/2 pill"]);
  expect(await list("list_doses", { petId, medicationId: 99 })).toEqual([]);

  await save("medication", { id, endDate: addDays(TODAY, -1) });
  const [ended] = await list("list_medications", { petId });
  expect(ended!.state).toBe("past");
  expect(ended).not.toHaveProperty("nextDoseDue");
  expect(ended).not.toHaveProperty("runsOutOn");
});

test("a medication given as needed is saved with what is on hand and shows what is left", async () => {
  const { save, list, petId } = await setup();
  const { id } = await save("medication", {
    petId,
    drug: "Trazodone",
    doseUnit: "pill",
    amountPerDose: 0.5,
    asNeeded: true,
    supplyWarnAmount: 2,
    startDate: addDays(TODAY, -3),
    supply: { date: addDays(TODAY, -3), quantity: 10 },
  });
  await save("dose", { medicationId: id, date: addDays(TODAY, -1) });
  await save("dose", { medicationId: id, date: TODAY });
  const [listed] = await list("list_medications", { petId });
  expect(listed).toMatchObject({
    id,
    asNeeded: true,
    supplyWarnAmount: 2,
    supplies: [{ kind: "count", date: addDays(TODAY, -3), quantity: 10 }],
    expectedOnHand: 9,
  });
  // No dose is ever due, and there is no day it runs out.
  expect(listed).not.toHaveProperty("nextDoseDue");
  expect(listed).not.toHaveProperty("runsOutOn");
});

test("a read tool about one pet shows nothing of another", async () => {
  const { save, use, tools, petId, upload } = await setup();
  const other = await save("pet", { name: "Otis", species: "dog", notes: "SECRET" });
  const about = { petId: other.id };
  const drug = await save("medication", { ...about, drug: "SECRET", startDate: "2026-01-01" });
  await save("dose", { medicationId: drug.id, date: "2026-01-02", notes: "SECRET" });
  await save("visit", { ...about, kind: "vet", date: "2026-01-02", reason: "SECRET", vitals: { heart_rate: 77 } });
  await save("weight", { ...about, date: "2026-01-02", weight: { value: 7, unit: "kg" } });
  await save("vaccination", { ...about, vaccine: "SECRET", dateGiven: "2026-01-02" });
  await save("condition", { ...about, kind: "other", title: "SECRET", date: "2026-01-02" });
  await save("appointment", { ...about, date: "2027-01-02", reason: "SECRET" });
  await save("file", { ...about, fileId: await upload("SECRET"), date: "2026-01-02" });
  const results = [{ test: "BUN", value: "SECRET" }];
  await save("lab_report", { ...about, date: "2026-01-02", source: "other", results });

  const perPet = tools.filter((t) => t.effect === "read" && "petId" in t.input.shape);
  expect(perPet).toHaveLength(10);
  for (const { name } of perPet) {
    expect(JSON.stringify(await use(name, { petId }))).not.toContain("SECRET");
    if (name === "get_pet") continue;
    expect((await use<{ records: View[] }>(name, { petId })).records).toEqual([]);
    expect((await use<{ records: View[] }>(name, about)).records).not.toEqual([]);
    await expect(use(name, { petId: 99 })).rejects.toThrow("There is no pet 99");
  }
});

test("a file is a pet's when it is filed under it, is its photo, or is the preview of one of those", async () => {
  const { save, petId, upload, db } = await setup();
  const other = await save("pet", { name: "Otis", species: "dog" });
  const [scan, photo, preview, loose] = [await upload("a"), await upload("b"), await upload("c"), await upload("d")];
  await save("visit", { petId, kind: "home", date: "2026-01-02", fileIds: [scan] });
  await save("pet", { id: petId, photoFileId: photo });
  db.update(files).set({ previewId: preview }).where(eq(files.id, scan)).run();
  expect([scan, photo, preview, loose].map((id) => isPetFile(db, petId, id))).toEqual([true, true, true, false]);
  expect([scan, photo, preview, loose].some((id) => isPetFile(db, other.id, id))).toBe(false);
});

test("the tools can set every field the forms can", async () => {
  const { tools } = await setup();
  // What a tool calls something else, or sets by itself.
  const renamed: Record<string, string> = { entryId: "visitId", analyteId: "test", valueText: "value" };
  const fields = (tool: string) => Object.keys(tools.find((t) => t.name === tool)!.input.shape);
  const shapes: [string, z.ZodObject][] = [
    ["save_pet", petInput],
    ["save_visit", entryInput],
    ["save_lab_report", labReportInput],
    ["save_lab_test", analyteInput],
    ["save_vaccination", vaccinationInput],
    ["save_medication", medicationInput],
    ["save_dose", medicationDoseInput],
    ["save_supply", medicationSupplyInput],
    ["save_condition", conditionInput],
    ["save_appointment", appointmentInput],
    ["save_file", attachmentInput],
    ["save_vet", vetInput],
    ["save_chip_registry", chipRegistryInput],
  ];
  for (const [tool, schema] of shapes) {
    const has = fields(tool);
    const missing = Object.keys(schema.shape).filter((name) => !has.includes(renamed[name] ?? name));
    expect([tool, missing]).toEqual([tool, []]);
  }
  const inner = (tool: string, field: string) => {
    const schema = tools.find((t) => t.name === tool)!.input.shape[field] as z.ZodOptional<z.ZodObject | z.ZodArray>;
    const unwrapped = schema.unwrap();
    return Object.keys(("element" in unwrapped ? (unwrapped.element as z.ZodObject) : unwrapped).shape);
  };
  expect(inner("save_visit", "vitals").sort()).toEqual(Object.keys(vitalsInput.shape).sort());
  expect(inner("save_lab_report", "results").sort()).toEqual(
    Object.keys(labResultInput.shape)
      .map((name) => renamed[name] ?? name)
      .sort(),
  );
});
