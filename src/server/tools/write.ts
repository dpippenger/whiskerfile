import { eq } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { appointmentInput } from "../../shared/calendar";
import { localToday } from "../../shared/dates";
import { DOSE_UNITS } from "../../shared/dosing";
import {
  CONDITION_KINDS,
  conditionInput,
  medicationDoseInput,
  medicationInput,
  medicationSupplyInput,
  REPEAT_UNITS,
  SUPPLY_KINDS,
  vaccinationInput,
} from "../../shared/health";
import { ANALYTE_CATEGORIES, analyteInput, LAB_SOURCES, labReportInput } from "../../shared/labs";
import { CHART_COLORS, chipRegistryInput, petInput, REPRODUCTIVE, SEXES, SPECIES } from "../../shared/pets";
import {
  attachmentInput,
  ENTRY_KINDS,
  entryInput,
  measurementInput,
  TEMPERATURE_UNITS,
  toCelsius,
  toGrams,
  WEIGHT_UNITS,
} from "../../shared/records";
import { vetInput } from "../../shared/vets";
import {
  analytes,
  appointments,
  attachments,
  chipRegistries,
  conditions,
  entries,
  labReports,
  labResults,
  measurements,
  medicationDoses,
  medications,
  medicationSupplies,
  pets,
  vaccinations,
  vets,
  type Pet,
  type StoredFile,
} from "../db/schema";
import { MAX_UPLOAD_BYTES, storeUpload } from "../files";
import type { AppContext } from "../http";
import { callRoute, type RecordRoute } from "./call";
import { defineTool, json, ToolError, type RecordTool } from "./tool";
import { recordViews, type RecordViews, type View } from "./views";

/** A stored row, with the links these tools read. `petId` is filled in for a dose or a supply entry. */
type Row = {
  id: number;
  petId?: number;
  medicationId?: number;
  entryId?: number | null;
  labReportId?: number | null;
  [column: string]: unknown;
};

/** A kind of record that tools save and delete: where it is stored, which routes change it and how it is shown. */
type Kind = {
  table: SQLiteTable & { id: SQLiteColumn };
  /** The route that adds one, and the one that changes and deletes one. */
  all: RecordRoute;
  one: RecordRoute;
  /** What a record of this kind belongs to, for the kinds that belong to something. */
  parent?: "petId" | "medicationId";
  /** The list a read tool shows it in. */
  shown: (views: RecordViews, row: Row) => View[];
  /** Why a row can't be changed or deleted on its own, if it can't. */
  blocked?: (row: Row) => string | null;
};

const KINDS = {
  pet: {
    table: pets,
    all: "/api/pets",
    one: "/api/pets/:id",
    shown: (views, row) => [views.pet(row as unknown as Pet)],
  },
  visit: {
    table: entries,
    all: "/api/pets/:id/entries",
    one: "/api/entries/:id",
    parent: "petId",
    shown: (views, row) => views.visits(row.petId!),
  },
  weight: {
    table: measurements,
    all: "/api/pets/:id/measurements",
    one: "/api/measurements/:id",
    parent: "petId",
    shown: (views, row) => views.weighIns(row.petId!),
    blocked: (row) => (row.entryId ? `It was taken at visit ${row.entryId}: change it with save_visit.` : null),
  },
  file: {
    table: attachments,
    all: "/api/pets/:id/attachments",
    one: "/api/attachments/:id",
    parent: "petId",
    shown: (views, row) => views.files(row.petId!),
    blocked: (row) => {
      if (row.entryId) return `It is part of visit ${row.entryId}: change it with save_visit.`;
      return row.labReportId ? `It is part of lab report ${row.labReportId}: change it with save_lab_report.` : null;
    },
  },
  lab_report: {
    table: labReports,
    all: "/api/pets/:id/labs",
    one: "/api/labs/:id",
    parent: "petId",
    shown: (views, row) => views.labs(row.petId!),
  },
  vaccination: {
    table: vaccinations,
    all: "/api/pets/:id/vaccinations",
    one: "/api/vaccinations/:id",
    parent: "petId",
    shown: (views, row) => views.vaccinations(row.petId!),
  },
  medication: {
    table: medications,
    all: "/api/pets/:id/medications",
    one: "/api/medications/:id",
    parent: "petId",
    shown: (views, row) => views.medications(row.petId!),
  },
  dose: {
    table: medicationDoses,
    all: "/api/medications/:id/doses",
    one: "/api/medication-doses/:id",
    parent: "medicationId",
    shown: (views, row) => views.doses(row.petId!),
  },
  supply: {
    table: medicationSupplies,
    all: "/api/medications/:id/supplies",
    one: "/api/medication-supplies/:id",
    parent: "medicationId",
    shown: (views, row) => views.supplies(row.petId!),
  },
  condition: {
    table: conditions,
    all: "/api/pets/:id/conditions",
    one: "/api/conditions/:id",
    parent: "petId",
    shown: (views, row) => views.conditions(row.petId!),
  },
  appointment: {
    table: appointments,
    all: "/api/pets/:id/appointments",
    one: "/api/appointments/:id",
    parent: "petId",
    shown: (views, row) => views.appointments(row.petId!),
  },
  vet: { table: vets, all: "/api/vets", one: "/api/vets/:id", shown: (views) => views.vets() },
  lab_test: { table: analytes, all: "/api/analytes", one: "/api/analytes/:id", shown: (views) => views.labTests() },
  chip_registry: {
    table: chipRegistries,
    all: "/api/chip-registries",
    one: "/api/chip-registries/:id",
    shown: (views) => views.chipRegistries(),
  },
} satisfies Record<string, Kind>;

type KindName = keyof typeof KINDS;
/** Everything but a pet, whose whole history would go with it: that is done in the app, by a person. */
const DELETABLE = Object.keys(KINDS).filter((kind) => kind !== "pet") as [KindName, ...KindName[]];
const words = (kind: string) => kind.replace("_", " ");

/**
 * Runs changes one after another. A change reads the record and then sends all
 * of it to the route, so two at once (a model often calls tools in parallel)
 * could each put back what the other had just changed.
 */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const result = last.then(change);
  last = result.catch(() => {});
  return result;
}

/** Null for every field a route wants named but accepts empty, so a new record only needs what is known. */
const empty = (schema: z.ZodObject) =>
  Object.fromEntries(
    Object.entries(schema.shape)
      .filter(([, field]) => !field.safeParse(undefined).success && field.safeParse(null).success)
      .map(([name]) => [name, null]),
  );

const id = z.number().int().positive();
const text = (about: string) => z.string().nullable().optional().describe(about);
const count = (about: string) => z.number().nullable().optional().describe(about);
const day = (about: string) => z.string().optional().describe(`${about}, YYYY-MM-DD`);
const optionalDay = (about: string) => z.string().nullable().optional().describe(`${about}, YYYY-MM-DD`);
const vetId = id.nullable().optional().describe("The vet's id, from list_vets");
const reading = z.number().describe("The number as measured, in the unit named");
const weight = z.strictObject({ value: reading, unit: z.enum(WEIGHT_UNITS).describe("Kilograms or pounds") });
const temperature = z.strictObject({
  value: reading,
  unit: z.enum(TEMPERATURE_UNITS).describe("Celsius or Fahrenheit"),
});
const fileFields = {
  fileIds: z
    .array(id)
    .optional()
    .describe("Files to attach, by the fileId upload_file gave. Files already attached stay"),
  removeFileIds: z.array(id).optional().describe("Attached files to take off, by fileId"),
};

const CHANGING =
  "Leave out id to add one. With id, only the fields you name change, and null empties one: read the record first.";

/** The tools that add, change and delete records, and take uploads. */
export function writeTools(ctx: AppContext): RecordTool[] {
  const { db, dataDir } = ctx;

  /** The stored row, with the pet it is about; a ToolError when there is none or it can't be changed by itself. */
  function find(kind: KindName, rowId: number): Row {
    const { table, blocked }: Kind = KINDS[kind];
    const row = db.select().from(table).where(eq(table.id, rowId)).get() as Row | undefined;
    if (!row) throw new ToolError(`There is no ${words(kind)} ${rowId}.`);
    const reason = blocked?.(row);
    if (reason) throw new ToolError(`That ${words(kind)} can't be changed on its own. ${reason}`);
    if (!row.medicationId) return row;
    const course = db.select().from(medications).where(eq(medications.id, row.medicationId)).get();
    return { ...row, petId: course!.petId };
  }

  const show = (kind: KindName, row: Row) =>
    (KINDS[kind] as Kind).shown(recordViews(db, localToday()), row).find((view) => view.id === row.id);

  /**
   * A tool that adds a record or, given its `id`, changes it. `body` turns the
   * arguments into the route's fields where the two differ; whatever it leaves
   * out keeps its stored value.
   */
  function saveTool<F extends z.ZodRawShape>(
    kind: KindName,
    tool: {
      description: string;
      fields: F;
      /** The route's own schema, for the fields a new record may leave empty. */
      schema: z.ZodObject;
      defaults?: object;
      body?: (args: z.output<z.ZodObject<F>>, row: Row | null) => object;
      /** An argument's name for a path in the route's body. */
      field?: (path: string, body: object) => string;
    },
  ): RecordTool {
    const { all, one, parent }: Kind = KINDS[kind];
    const parentField = parent && {
      [parent]: id
        .optional()
        .describe(`The ${parent === "petId" ? "pet" : "medication"} it is for. Needed for a new one`),
    };
    return defineTool({
      name: `save_${kind}`,
      title: `Add or change a ${words(kind)}`,
      description: `${tool.description} ${CHANGING}`,
      input: z.strictObject({
        id: id.optional().describe(`The ${words(kind)} to change; leave out for a new one`),
        ...parentField,
        ...tool.fields,
      }),
      effect: "write",
      run: (args, user) =>
        inTurn(async () => {
          const { id: rowId, ...rest } = args as { id?: number } & Record<string, unknown>;
          const owner = parent && (rest[parent] as number | undefined);
          if (parent) delete rest[parent];
          const row = rowId === undefined ? null : find(kind, rowId);
          if (row && owner !== undefined && row[parent!] !== owner) {
            throw new ToolError(
              `That ${words(kind)} belongs to ${parent!.replace("Id", "")} ${row[parent!]}, not ${owner}.`,
            );
          }
          if (!row && parent && owner === undefined) throw new ToolError(`${parent}: needed for a new ${words(kind)}`);
          const changes = tool.body ? tool.body(rest as z.output<z.ZodObject<F>>, row) : rest;
          const body = { ...(row ?? { ...empty(tool.schema), ...tool.defaults }), ...changes };
          const field = (path: string) => tool.field?.(path, body) ?? path;
          const saved = row
            ? await callRoute(ctx, user, "PUT", one, row.id, body, field)
            : await callRoute(ctx, user, "POST", all, owner, body, field);
          const now = find(kind, (saved as Row).id);
          return json({ [row ? "changed" : "added"]: words(kind), record: show(kind, now) });
        }),
    });
  }

  /** The catalog's id for a test's code, in any case. */
  function testId(code: string): number {
    const test = db.select().from(analytes).where(eq(analytes.code, code.trim().toUpperCase())).get();
    if (!test) throw new ToolError(`No test has the code ${code}. See list_lab_tests, or add it with save_lab_test.`);
    return test.id;
  }

  /** What a visit's or a lab report's attached files become. */
  function attachedFiles(
    { fileIds = [], removeFileIds = [] }: { fileIds?: number[]; removeFileIds?: number[] },
    column: SQLiteColumn,
    row: Row | null,
  ) {
    if (!fileIds.length && !removeFileIds.length) return {};
    const attached = row ? db.select().from(attachments).where(eq(column, row.id)).all() : [];
    const all = new Set([...attached.map((a) => a.fileId), ...fileIds]);
    return { fileIds: [...all].filter((fileId) => !removeFileIds.includes(fileId)) };
  }

  return [
    saveTool("pet", {
      description: "Adds a pet, or changes a pet's profile. A new one needs at least a name and a species.",
      fields: {
        name: z.string().optional().describe("The pet's name"),
        species: z.enum(SPECIES).optional().describe("The species"),
        breed: text("The breed"),
        sex: z.enum(SEXES).optional().describe("The sex; unknown for a new pet when left out"),
        reproductive: z.enum(REPRODUCTIVE).optional().describe("altered means spayed or neutered"),
        dob: optionalDay("The birth date"),
        dobEstimated: z.boolean().optional().describe("Whether the birth date is a guess"),
        coatColor: text("The coat's colour"),
        eyeColor: text("The eyes' colour"),
        chartColor: z.enum(CHART_COLORS).optional().describe("The colour of the pet's lines in charts"),
        microchip: text("The microchip number"),
        chipRegistryId: id.nullable().optional().describe("Where the chip is registered, from list_chip_registries"),
        photoFileId: id.nullable().optional().describe("The pet's photo: the fileId of an uploaded image"),
        vetId: vetId.describe("The pet's usual vet, from list_vets"),
        notes: text("Anything else worth knowing"),
        deceasedOn: optionalDay("The day the pet died, if it has"),
      },
      schema: petInput,
      defaults: { sex: "unknown", reproductive: "unknown", dobEstimated: false },
    }),
    saveTool("visit", {
      description:
        "Adds or changes a vet visit or a home exam, with its vitals and files. A new one needs a pet, a kind and a date.",
      fields: {
        kind: z.enum(ENTRY_KINDS).optional().describe("vet for a vet visit, home for an exam at home"),
        date: day("The day it took place"),
        vetId: vetId.describe("The vet seen, from list_vets. A home exam has none"),
        reason: text("Why, in a few words"),
        notes: text("What was found, said and done"),
        vitals: z
          .strictObject({
            weight: weight.nullable().optional().describe("The weight and its unit"),
            temperature: temperature.nullable().optional().describe("The temperature and its unit"),
            heart_rate: count("Beats per minute"),
            respiratory_rate: count("Breaths per minute"),
            body_condition: count("Body condition score, 1 to 9"),
          })
          .optional()
          .describe("Only what was measured. On a change, only the vitals named change; null removes one"),
        ...fileFields,
        appointmentId: id.optional().describe("The appointment this visit was booked as: saving the visit removes it"),
      },
      schema: entryInput,
      defaults: { vitals: {} },
      body: ({ vitals = {}, fileIds, removeFileIds, ...rest }, row) => {
        const stored = row ? db.select().from(measurements).where(eq(measurements.entryId, row.id)).all() : [];
        return {
          ...rest,
          vitals: {
            ...Object.fromEntries(stored.map((m) => [m.kind, m.value])),
            ...vitals,
            ...(vitals.weight && { weight: toGrams(vitals.weight.value, vitals.weight.unit) }),
            ...(vitals.temperature && {
              temperature: toCelsius(vitals.temperature.value, vitals.temperature.unit),
            }),
          },
          ...attachedFiles({ fileIds, removeFileIds }, attachments.entryId, row),
        };
      },
    }),
    saveTool("weight", {
      description:
        "Adds or changes a weigh-in on its own, such as one at home. A weight taken at a visit goes with save_visit. A new one needs a pet, a date and a weight.",
      fields: { date: day("The day of the weigh-in"), weight: weight.optional().describe("The weight and its unit") },
      schema: measurementInput,
      defaults: { kind: "weight" },
      body: ({ weight, ...rest }) => ({ ...rest, ...(weight && { value: toGrams(weight.value, weight.unit) }) }),
      field: (path) => (path === "value" ? "weight" : path),
    }),
    saveTool("lab_report", {
      description:
        "Adds or changes a lab report. A new one needs a pet, a date, a source and at least one result. Copy every value, unit and range exactly as printed; never fill in one the report doesn't print. On a change, results are matched by test: name only those to add or correct.",
      fields: {
        date: day("The day the sample was taken"),
        source: z
          .enum(LAB_SOURCES)
          .optional()
          .describe("reference_lab for an outside laboratory, in_house for the clinic's own analyzer"),
        lab: text("The laboratory's name"),
        accession: text("The laboratory's number for the sample"),
        vetId: vetId.describe("The vet who ordered it, from list_vets"),
        visitId: id.nullable().optional().describe("The vet visit the sample was taken at, from list_visits"),
        notes: text("Comments on the report"),
        results: z
          .array(
            z.strictObject({
              test: z.string().describe("The test's code, such as CREA, from list_lab_tests"),
              value: z
                .string()
                .optional()
                .describe('The result exactly as printed, such as "1.20", "<0.5" or "Negative"'),
              unit: text("The unit as printed"),
              refLow: count("The low end of the printed reference range"),
              refHigh: count("The high end of the printed reference range"),
            }),
          )
          .optional()
          .describe("Results to add or correct"),
        removeTests: z.array(z.string()).optional().describe("Codes of the tests whose results to take off the report"),
        ...fileFields,
      },
      schema: labReportInput,
      body: ({ results = [], removeTests = [], visitId, fileIds, removeFileIds, ...rest }, row) => {
        const stored = row ? db.select().from(labResults).where(eq(labResults.reportId, row.id)).all() : [];
        const merged = new Map<number, object>(stored.map((result) => [result.analyteId, result]));
        for (const code of removeTests) merged.delete(testId(code));
        const named = new Set<number>();
        for (const { test, value, ...result } of results) {
          const analyteId = testId(test);
          if (named.has(analyteId)) throw new ToolError(`results: ${test} is named twice.`);
          named.add(analyteId);
          const before = merged.get(analyteId) ?? { unit: null, refLow: null, refHigh: null };
          merged.set(analyteId, { ...before, ...result, ...(value !== undefined && { valueText: value }), analyteId });
        }
        return {
          ...rest,
          ...(visitId !== undefined && { entryId: visitId }),
          results: [...merged.values()],
          ...attachedFiles({ fileIds, removeFileIds }, attachments.labReportId, row),
        };
      },
      field: (path, body) => {
        if (path === "entryId") return "visitId";
        const [, index, name] = /^results\.(\d+)\.(\w+)$/.exec(path) ?? [];
        if (!index) return path;
        const { analyteId } = (body as { results: { analyteId: number }[] }).results[Number(index)]!;
        const test = db.select().from(analytes).where(eq(analytes.id, analyteId)).get();
        return `${name === "valueText" ? "value" : name} of ${test?.code}`;
      },
    }),
    saveTool("vaccination", {
      description: "Adds or changes a vaccine dose. A new one needs a pet, the vaccine and the date given.",
      fields: {
        vaccine: z.string().optional().describe("The vaccine, named as on the pet's earlier doses of it"),
        dateGiven: day("The day it was given"),
        dueDate: optionalDay("When the next one is due, as printed on the certificate. Never work one out"),
        lot: text("The lot number"),
        vetId: vetId.describe("The vet who gave it, from list_vets"),
        notes: text("Anything worth noting"),
      },
      schema: vaccinationInput,
    }),
    saveTool("medication", {
      description:
        "Adds or changes a medication, as the vet or the label gives it, with its schedule and the rules between it and the pet's other medications. A new one needs a pet, the drug and a start date. To stop one, set its endDate rather than deleting it. Doses given go with save_dose, and refills and counts with save_supply.",
      fields: {
        drug: z.string().optional().describe("The medication's name"),
        dose: text('The strength or dose as the label words it, such as "2.5 mg"'),
        doseUnit: z.enum(DOSE_UNITS).nullable().optional().describe("What a dose is measured in"),
        amountPerDose: count("The usual dose in that unit, such as 0.5 for half a pill"),
        frequency: text('How often, in the label\'s words, such as "twice daily with food"'),
        startDate: day("The first day"),
        endDate: optionalDay("The last day; none while it goes on"),
        reason: text("What it is for"),
        notes: text("Anything worth noting"),
        dosesPerDay: count("Doses a day, for one given every day. Not with repeatEvery"),
        asNeeded: z
          .boolean()
          .optional()
          .describe(
            "Given when needed, on no schedule: no dose is due and its supply counts down by the doses logged. Not with dosesPerDay or repeatEvery",
          ),
        repeatEvery: count("For one given on an interval: every this many repeatUnits"),
        repeatUnit: z.enum(REPEAT_UNITS).nullable().optional().describe("The unit of repeatEvery"),
        refillsRemaining: count("Refills left on the prescription"),
        supplyWarnDays: count("How many days before it runs out to warn, for one with dosesPerDay"),
        supplyWarnDoses: count(
          "For one given as needed: warns once this many usual doses are left. Needs amountPerDose",
        ),
        supply: z
          .strictObject({
            date: z.string().describe("The day the quantity was counted, YYYY-MM-DD"),
            quantity: z.number().describe("All that was on hand that day, in the medication's dose unit"),
          })
          .optional()
          .describe(
            "What is on hand, for a new medication only; needs amountPerDose. Later refills and counts go with save_supply",
          ),
        dosesOnTimeline: z
          .boolean()
          .optional()
          .describe("Lists each dose given on the pet's timeline; for a treatment given now and then, not daily"),
        interactions: z
          .array(
            z.strictObject({
              medicationId: id.describe("The pet's other medication"),
              hoursApart: z.number().nullable().describe("Hours to keep between their doses; null for never together"),
              remove: z.boolean().optional().describe("Takes the rule with that medication away"),
            }),
          )
          .optional()
          .describe("Rules from the vet or the label to set or remove. Rules not named stay"),
      },
      schema: medicationInput,
    }),
    saveTool("dose", {
      description:
        "Logs a dose that was given, or corrects one. A new one needs the medication and the date; give the time whenever it is known. A dose that breaks one of the household's rules between medications is refused with the reason.",
      fields: {
        date: day("The day it was given"),
        time: text("The clock time it was given, HH:MM in 24 hours"),
        dose: text("How much was given; the medication's usual dose when left out of a new one"),
        notes: text("Anything worth noting"),
        override: z
          .boolean()
          .optional()
          .describe("Saves a dose that breaks a rule. Only when the household confirms it was given"),
      },
      schema: medicationDoseInput,
    }),
    saveTool("supply", {
      description:
        "Records a refill or a count of a medication, or corrects one. A new one needs the medication, a kind, a date and a quantity. Adding a refill takes one off the refills remaining.",
      fields: {
        kind: z.enum(SUPPLY_KINDS).optional().describe("refill when it was dispensed, count for what is left"),
        date: day("The day the quantity was true"),
        quantity: z.number().optional().describe("All that was on hand that day, in the medication's dose unit"),
      },
      schema: medicationSupplyInput,
    }),
    saveTool("condition", {
      description:
        "Adds or changes a diagnosis, allergy, surgery or dental procedure. A new one needs a pet, a kind, a title and a date.",
      fields: {
        kind: z.enum(CONDITION_KINDS).optional().describe("What it is"),
        title: z.string().optional().describe("Its name"),
        date: day("When it was found or done"),
        resolvedOn: optionalDay("When it was over; none while it is active"),
        notes: text("Anything worth noting"),
      },
      schema: conditionInput,
    }),
    saveTool("appointment", {
      description:
        "Books or changes an appointment. A new one needs a pet and a date. Once it has happened, record it with save_visit and its appointmentId.",
      fields: {
        date: day("The day"),
        time: text("The clock time, HH:MM in 24 hours"),
        vetId,
        reason: text("What it is for"),
        notes: text("Anything worth noting"),
      },
      schema: appointmentInput,
    }),
    saveTool("file", {
      description:
        "Files an uploaded document or photo under a pet on its own, or changes its label or date. A new one needs a pet, a fileId and a date. A file that belongs to a visit or a lab report goes in that record's fileIds instead.",
      fields: {
        fileId: id.optional().describe("The fileId upload_file gave; it can't be changed later"),
        label: text("What it is, in a few words"),
        date: day("The document's own date"),
      },
      schema: attachmentInput,
      body: (args, row) => {
        if (row && args.fileId)
          throw new ToolError("fileId: a filed document can't be swapped. Delete it and file another.");
        return args;
      },
    }),
    saveTool("vet", {
      description: "Adds or changes a vet or clinic. A new one needs a name.",
      fields: {
        name: z.string().optional().describe("The vet's name, or the clinic's when no vet is named"),
        clinic: text("The clinic"),
        phone: text("The phone number"),
        email: text("The email address"),
        address: text("The street address"),
        website: text("The website, with https://"),
        notes: text("Anything worth noting, such as opening hours"),
      },
      schema: vetInput,
    }),
    saveTool("lab_test", {
      description:
        "Adds a test to the catalog, for a result whose test isn't in list_lab_tests, or changes one. A new one needs a code, a name and a category.",
      fields: {
        code: z.string().optional().describe("A short code of letters and digits, as labs abbreviate it"),
        name: z.string().optional().describe("The test's full name"),
        category: z.enum(ANALYTE_CATEGORIES).optional().describe("Where it is listed"),
        defaultUnit: text("The unit it usually has"),
      },
      schema: analyteInput,
    }),
    saveTool("chip_registry", {
      description: "Adds or changes a microchip registry. A new one needs a name.",
      fields: {
        name: z.string().optional().describe("The registry's name"),
        website: text("The website, with https://"),
        phone: text("The phone number"),
      },
      schema: chipRegistryInput,
    }),

    defineTool({
      name: "upload_file",
      title: "Upload a file",
      description:
        'Stores a PDF, photo or other file of up to 25 MB and gives its fileId. Then put the fileId in fileIds of save_lab_report or save_visit, or file it with save_file: until then it is under no pet. If you can run curl, don\'t copy a file into content: POST it to /mcp/files on this server as the multipart field "file", with the same headers as this connection, and use the fileId in the reply.',
      input: z.strictObject({
        name: z.string().min(1).describe('The file\'s name, such as "bloodwork 2026-03-04.pdf"'),
        content: z.string().describe("The file's bytes in base64"),
      }),
      effect: "write",
      run: async ({ name, content }, user) => {
        let bytes: Uint8Array<ArrayBuffer>;
        try {
          bytes = Uint8Array.fromBase64(content);
        } catch {
          throw new ToolError("content: not valid base64");
        }
        if (bytes.length === 0) throw new ToolError("content: the file is empty");
        if (bytes.length > MAX_UPLOAD_BYTES) throw new ToolError("content: files can be at most 25 MB");
        return json(uploaded(await storeUpload(db, dataDir, new File([bytes], name), user.id)));
      },
    }),

    defineTool({
      name: "delete_record",
      title: "Delete a record",
      description:
        "Deletes one record for good and shows what it held. Deleting a medication also deletes its doses, supplies and rules. A visit or a lab report takes its results or vitals with it and unfiles its documents. A test that results use, or a registry a pet uses, can't be deleted. A pet can't be deleted here, since its whole history would go with it: that is done in the app.",
      input: z.strictObject({
        type: z.enum(DELETABLE).describe("What kind of record it is"),
        id: id.describe("The record's id, from the list it is in. For a file filed on its own that is id, not fileId"),
      }),
      effect: "delete",
      run: ({ type, id }, user) =>
        inTurn(async () => {
          const row = find(type, id);
          const record = show(type, row);
          await callRoute(ctx, user, "DELETE", KINDS[type].one, id);
          return json({ deleted: words(type), record });
        }),
    }),
  ];
}

/** What a client is told about a file it uploaded. */
export const uploaded = (file: StoredFile) => ({
  fileId: file.id,
  name: file.originalName,
  type: file.mime,
  sizeBytes: file.sizeBytes,
});
