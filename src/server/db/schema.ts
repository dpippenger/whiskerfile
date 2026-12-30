import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import { AI_PROVIDERS, type AiProvider } from "../../shared/ai";
import type { SavedTurn } from "../../shared/chat";
import { DOSE_UNITS } from "../../shared/dosing";
import { CONDITION_KINDS, REPEAT_UNITS, SUPPLY_KINDS } from "../../shared/health";
import { ANALYTE_CATEGORIES, COMPARATORS, LAB_SOURCES } from "../../shared/labs";
import { CHART_COLORS, REPRODUCTIVE, SEXES, SPECIES } from "../../shared/pets";
import { ENTRY_KINDS, TEMPERATURE_UNITS, VITALS, WEIGHT_UNITS } from "../../shared/records";
import { DEFAULT_LEAD_DAYS } from "../../shared/reminders";

// Timestamps are epoch milliseconds so rows serialise to JSON unchanged.
// Calendar dates are "YYYY-MM-DD" text (see src/shared/dates.ts).

export const users = sqliteTable("users", {
  id: integer().primaryKey({ autoIncrement: true }),
  email: text().notNull().unique(),
  name: text().notNull(),
  // Null means "follow the browser's locale".
  weightUnit: text({ enum: WEIGHT_UNITS }),
  temperatureUnit: text({ enum: TEMPERATURE_UNITS }),
  // Reminder preferences belong to the person, not the device (src/shared/reminders.ts).
  reminderLeadDays: integer().notNull().default(DEFAULT_LEAD_DAYS),
  // Calendar event kinds turned off; a kind added later is on for everyone.
  reminderMutedKinds: text({ mode: "json" }).$type<string[]>().notNull().default([]),
  // Whether pets that have passed away are listed and offered as choices; their own pages open either way.
  showDeceasedPets: integer({ mode: "boolean" }).notNull().default(false),
  createdAt: integer().notNull(),
});

export const backupRuns = sqliteTable("backup_runs", {
  id: integer().primaryKey({ autoIncrement: true }),
  startedAt: integer().notNull(),
  finishedAt: integer(),
  status: text({ enum: ["running", "ok", "failed"] }).notNull(),
  // Snapshot file name inside the backup directory; null once pruned.
  file: text(),
  sizeBytes: integer(),
  error: text(),
});

/**
 * The household's choice of AI provider: one row, or none while everything is
 * at its default. API keys are never here, because anyone in the household can
 * download a snapshot of the database (src/server/ai/keys.ts).
 */
export const aiSettings = sqliteTable(
  "ai_settings",
  {
    id: integer().primaryKey(),
    provider: text({ enum: AI_PROVIDERS }).notNull(),
    // Each provider keeps its own model and effort, so switching back finds them unchanged.
    models: text({ mode: "json" }).$type<Partial<Record<AiProvider, { model: string; effort: string }>>>().notNull(),
    // Null follows DEFAULT_PROMPT (src/shared/ai.ts), also when a release improves it.
    prompt: text(),
  },
  (t) => [check("ai_settings_one_row", sql`${t.id} = 1`)],
);

export const chipRegistries = sqliteTable("chip_registries", {
  id: integer().primaryKey({ autoIncrement: true }),
  name: text().notNull().unique(),
  website: text(),
  phone: text(),
});

/**
 * Uploaded files, stored on disk as uploads/<sha256> and never modified. One
 * content can have several rows (same bytes uploaded under another name or by
 * another member), all naming the same stored copy.
 */
export const files = sqliteTable(
  "files",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    sha256: text().notNull(),
    // Detected from the file's contents, never taken from the client.
    mime: text().notNull(),
    sizeBytes: integer().notNull(),
    originalName: text().notNull(),
    // A small image shown in its place in lists, so they don't load the original.
    previewId: integer().references((): AnySQLiteColumn => files.id),
    uploadedBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
  },
  (t) => [index("files_sha256").on(t.sha256)],
);

/** A vet and their practice, saved once and named by the records they were involved in. */
export const vets = sqliteTable("vets", {
  id: integer().primaryKey({ autoIncrement: true }),
  name: text().notNull(),
  clinic: text(),
  phone: text(),
  email: text(),
  address: text(),
  website: text(),
  notes: text(),
  createdAt: integer().notNull(),
  updatedAt: integer().notNull(),
});

export const pets = sqliteTable("pets", {
  id: integer().primaryKey({ autoIncrement: true }),
  name: text().notNull(),
  species: text({ enum: SPECIES }).notNull(),
  breed: text(),
  sex: text({ enum: SEXES }).notNull(),
  reproductive: text({ enum: REPRODUCTIVE }).notNull(),
  dob: text(),
  dobEstimated: integer({ mode: "boolean" }).notNull(),
  coatColor: text(),
  eyeColor: text(),
  chartColor: text({ enum: CHART_COLORS }).notNull(),
  microchip: text(),
  chipRegistryId: integer().references(() => chipRegistries.id),
  photoFileId: integer().references(() => files.id),
  // The pet's usual vet.
  vetId: integer().references(() => vets.id, { onDelete: "set null" }),
  notes: text(),
  deceasedOn: text(),
  createdBy: integer()
    .notNull()
    .references(() => users.id),
  createdAt: integer().notNull(),
  updatedAt: integer().notNull(),
});

/** Opt-in history belonging to the member who saved it. Never part of the pet's medical records. */
export const chats = sqliteTable(
  "chats",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    userId: integer()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    petId: integer()
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    title: text().notNull(),
    turns: text({ mode: "json" }).$type<SavedTurn[]>().notNull(),
    revision: integer().notNull().default(1),
    updatedAt: integer().notNull(),
  },
  (t) => [index("chats_user_updated").on(t.userId, t.updatedAt), index("chats_pet").on(t.petId)],
);

/**
 * A vet visit or a home exam. Deleting the pet deletes these, and their vitals;
 * deleting a vet only clears the link, here and on every other record.
 */
export const entries = sqliteTable(
  "entries",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    petId: integer()
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    kind: text({ enum: ENTRY_KINDS }).notNull(),
    date: text().notNull(),
    vetId: integer().references(() => vets.id, { onDelete: "set null" }),
    reason: text(),
    notes: text(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
    updatedAt: integer().notNull(),
  },
  (t) => [index("entries_pet_date").on(t.petId, t.date)],
);

/**
 * One reading in its stored unit (grams, °C, per minute, 1-9 score). Readings
 * taken at a visit carry its entryId and always share its date.
 */
export const measurements = sqliteTable(
  "measurements",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    petId: integer()
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    entryId: integer().references(() => entries.id, { onDelete: "cascade" }),
    kind: text({ enum: VITALS }).notNull(),
    date: text().notNull(),
    value: real().notNull(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
  },
  (t) => [index("measurements_pet_kind_date").on(t.petId, t.kind, t.date), index("measurements_entry").on(t.entryId)],
);

/** A test that can appear on a lab report, such as creatinine or a white cell count. */
export const analytes = sqliteTable("analytes", {
  id: integer().primaryKey({ autoIncrement: true }),
  code: text().notNull().unique(),
  name: text().notNull(),
  category: text({ enum: ANALYTE_CATEGORIES }).notNull(),
  // Pre-filled for a new result; each result keeps the unit printed on its report.
  defaultUnit: text(),
  sortOrder: integer().notNull(),
});

/** One set of lab results from a single sample. Deleting its visit only unlinks it. */
export const labReports = sqliteTable(
  "lab_reports",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    petId: integer()
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    entryId: integer().references(() => entries.id, { onDelete: "set null" }),
    date: text().notNull(),
    // The vet who ordered the test; `lab` names the laboratory that ran it.
    vetId: integer().references(() => vets.id, { onDelete: "set null" }),
    source: text({ enum: LAB_SOURCES }).notNull(),
    lab: text(),
    accession: text(),
    notes: text(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
    updatedAt: integer().notNull(),
  },
  (t) => [index("lab_reports_pet_date").on(t.petId, t.date)],
);

/**
 * A result exactly as printed (`valueText`), with the number and comparator
 * read from it, and the reference range printed beside it on the report.
 */
export const labResults = sqliteTable(
  "lab_results",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    reportId: integer()
      .notNull()
      .references(() => labReports.id, { onDelete: "cascade" }),
    analyteId: integer()
      .notNull()
      .references(() => analytes.id),
    valueText: text().notNull(),
    value: real(),
    comparator: text({ enum: COMPARATORS }),
    unit: text(),
    refLow: real(),
    refHigh: real(),
  },
  (t) => [
    uniqueIndex("lab_results_report_analyte").on(t.reportId, t.analyteId),
    index("lab_results_analyte").on(t.analyteId),
  ],
);

/**
 * A stored file filed under a pet: on a visit (sharing its date), on a lab
 * report (its original document), or on its own. Removing an attachment
 * leaves the stored file in place.
 */
export const attachments = sqliteTable(
  "attachments",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    petId: integer()
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    entryId: integer().references(() => entries.id, { onDelete: "cascade" }),
    labReportId: integer().references(() => labReports.id, { onDelete: "cascade" }),
    fileId: integer()
      .notNull()
      .references(() => files.id),
    label: text(),
    date: text().notNull(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
  },
  (t) => [
    index("attachments_pet_date").on(t.petId, t.date),
    index("attachments_entry").on(t.entryId),
    index("attachments_lab_report").on(t.labReportId),
  ],
);

/** A vaccine dose. The due date is the one on the certificate or reminder. */
export const vaccinations = sqliteTable(
  "vaccinations",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    petId: integer()
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    vaccine: text().notNull(),
    dateGiven: text().notNull(),
    dueDate: text(),
    lot: text(),
    vetId: integer().references(() => vets.id, { onDelete: "set null" }),
    notes: text(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
  },
  (t) => [index("vaccinations_pet").on(t.petId)],
);

/**
 * A medication course, current until its end date (if any). One given on a
 * repeating interval (a monthly flea treatment) carries that interval as the
 * household entered it: every `repeatEvery` days, weeks or months.
 */
export const medications = sqliteTable(
  "medications",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    petId: integer()
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    drug: text().notNull(),
    // The strength or dose as the label words it, such as "2.5 mg".
    dose: text(),
    // What a dose is measured in; null for a medication added before units were kept.
    doseUnit: text({ enum: DOSE_UNITS }),
    // The usual dose in that unit (0.5 for half a pill), which the supply estimate counts by.
    amountPerDose: real(),
    frequency: text(),
    startDate: text().notNull(),
    endDate: text(),
    reason: text(),
    notes: text(),
    repeatEvery: integer(),
    repeatUnit: text({ enum: REPEAT_UNITS }),
    // Doses a day as entered from the vet's instructions or the label; null when a day's doses are not counted.
    dosesPerDay: integer(),
    // Given when it is needed, on no schedule; never with doses a day or a repeat interval.
    asNeeded: integer({ mode: "boolean" }).notNull().default(false),
    // Supply, as the household entered it: refills left on the prescription, how many days before
    // running out to warn or, for an as-needed medication, how many doses left to warn at.
    refillsRemaining: integer(),
    supplyWarnDays: integer(),
    supplyWarnDoses: integer(),
    // Whether its doses given are listed on the pet's timeline: for a treatment given now and then, not every day.
    dosesOnTimeline: integer({ mode: "boolean" }).notNull().default(false),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
  },
  (t) => [
    index("medications_pet").on(t.petId),
    // What an interaction's foreign keys name, so both of its medications are the same pet's.
    uniqueIndex("medications_pet_id").on(t.petId, t.id),
  ],
);

/**
 * One dose of a medication that was given, logged by the household member who
 * gave it (`createdBy`). A medication can have any number of doses on a day.
 */
export const medicationDoses = sqliteTable(
  "medication_doses",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    medicationId: integer()
      .notNull()
      .references(() => medications.id, { onDelete: "cascade" }),
    date: text().notNull(),
    // Clock time where it was given, "HH:MM"; null for a dose logged before times were kept.
    time: text(),
    // How much was given, as typed, such as "2.5 mg"; null when not noted, as before amounts were kept.
    dose: text(),
    notes: text(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
  },
  (t) => [index("medication_doses_medication_date").on(t.medicationId, t.date)],
);

/**
 * A rule between two medications of one pet, entered by the household from
 * the vet or the label: keep their doses `hoursApart` hours apart, or, with
 * no hours, do not give the two together. One row is the rule for both: the
 * lower medication id is always A, so a pair cannot be entered twice, and each
 * side is tied to the pet, so a rule cannot join two pets' medications.
 * Deleting either medication deletes the rule.
 */
export const medicationInteractions = sqliteTable(
  "medication_interactions",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    petId: integer().notNull(),
    medicationAId: integer().notNull(),
    medicationBId: integer().notNull(),
    hoursApart: integer(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.petId, t.medicationAId], foreignColumns: [medications.petId, medications.id] }).onDelete(
      "cascade",
    ),
    foreignKey({ columns: [t.petId, t.medicationBId], foreignColumns: [medications.petId, medications.id] }).onDelete(
      "cascade",
    ),
    uniqueIndex("medication_interactions_pair").on(t.medicationAId, t.medicationBId),
    index("medication_interactions_b").on(t.medicationBId),
    check("medication_interactions_order", sql`${t.medicationAId} < ${t.medicationBId}`),
    check("medication_interactions_hours", sql`${t.hoursApart} is null or ${t.hoursApart} between 1 and 720`),
  ],
);

/**
 * What was on hand of a medication on a day, after a refill or by a count.
 * The latest entry (by date, then id) is the quantity the run-out estimate
 * starts from; the rest is the history of refills and counts.
 */
export const medicationSupplies = sqliteTable(
  "medication_supplies",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    medicationId: integer()
      .notNull()
      .references(() => medications.id, { onDelete: "cascade" }),
    kind: text({ enum: SUPPLY_KINDS }).notNull(),
    date: text().notNull(),
    quantity: real().notNull(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
  },
  (t) => [index("medication_supplies_medication_date").on(t.medicationId, t.date)],
);

/** A diagnosis, allergy, surgery or dental procedure, active until resolved. */
export const conditions = sqliteTable(
  "conditions",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    petId: integer()
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    kind: text({ enum: CONDITION_KINDS }).notNull(),
    title: text().notNull(),
    date: text().notNull(),
    resolvedOn: text(),
    notes: text(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
  },
  (t) => [index("conditions_pet").on(t.petId)],
);

/**
 * A visit that is booked but has not happened. Recording the visit deletes
 * the appointment; the visit (an entry) is its record from then on.
 */
export const appointments = sqliteTable(
  "appointments",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    petId: integer()
      .notNull()
      .references(() => pets.id, { onDelete: "cascade" }),
    date: text().notNull(),
    // Clock time at the clinic, "HH:MM"; null when only the day is known.
    time: text(),
    vetId: integer().references(() => vets.id, { onDelete: "set null" }),
    reason: text(),
    notes: text(),
    createdBy: integer()
      .notNull()
      .references(() => users.id),
    createdAt: integer().notNull(),
    updatedAt: integer().notNull(),
  },
  (t) => [index("appointments_pet").on(t.petId)],
);

/**
 * The server's VAPID key pair, generated at first start (src/server/push.ts).
 * Browsers subscribe with the public key, so replacing the row would strand
 * every device.
 */
export const pushKeys = sqliteTable("push_keys", {
  // Always 1: there is one pair.
  id: integer().primaryKey(),
  // The uncompressed P-256 point, base64url, as browsers take it.
  publicKey: text().notNull(),
  // A JWK, as JSON.
  privateKey: text().notNull(),
});

/** A browser that switched reminders on: its push subscription. */
export const pushDevices = sqliteTable(
  "push_devices",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    userId: integer()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text().notNull().unique(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    // "Chrome on Android", from the User-Agent that subscribed.
    label: text().notNull(),
    createdAt: integer().notNull(),
  },
  (t) => [index("push_devices_user").on(t.userId)],
);

/**
 * Every reminder sent: one row per person, event and stage, written before
 * the notification goes out. The unique index is what makes sending
 * idempotent across restarts and re-runs.
 */
export const reminderLog = sqliteTable(
  "reminder_log",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    userId: integer()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // A calendar event's key ("vaccine-12") and the date it had when reminded.
    eventKey: text().notNull(),
    eventDate: text().notNull(),
    stage: text({ enum: ["ahead", "day"] }).notNull(),
    // The server's date when it was sent; one digest per person per day.
    sentOn: text().notNull(),
  },
  (t) => [uniqueIndex("reminder_log_once").on(t.userId, t.eventKey, t.eventDate, t.stage)],
);

/**
 * An access token for the MCP server (src/server/mcp.ts), made in Settings.
 * It decides whose name goes on what is added with it. Only its hash is kept:
 * the token itself is shown once, and a database snapshot can't be used to
 * sign in.
 */
export const mcpTokens = sqliteTable(
  "mcp_tokens",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    userId: integer()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // What it is for, as its owner named it: "Claude Code on the laptop".
    name: text().notNull(),
    // SHA-256 of the token, hex.
    hash: text().notNull().unique(),
    // The token's last 4 characters, to tell tokens apart.
    last4: text().notNull(),
    createdAt: integer().notNull(),
    // Accurate to a minute; null until it is first used.
    lastUsedAt: integer(),
  },
  (t) => [index("mcp_tokens_user").on(t.userId)],
);

export type User = typeof users.$inferSelect;
export type PushDevice = typeof pushDevices.$inferSelect;
export type McpToken = typeof mcpTokens.$inferSelect;
export type ChipRegistry = typeof chipRegistries.$inferSelect;
export type StoredFile = typeof files.$inferSelect;
export type Vet = typeof vets.$inferSelect;
export type Pet = typeof pets.$inferSelect;
export type Entry = typeof entries.$inferSelect;
export type Measurement = typeof measurements.$inferSelect;
export type Attachment = typeof attachments.$inferSelect;
export type Analyte = typeof analytes.$inferSelect;
export type LabReport = typeof labReports.$inferSelect;
export type LabResult = typeof labResults.$inferSelect;
export type Vaccination = typeof vaccinations.$inferSelect;
export type Medication = typeof medications.$inferSelect;
export type MedicationDose = typeof medicationDoses.$inferSelect;
export type MedicationSupply = typeof medicationSupplies.$inferSelect;
export type Condition = typeof conditions.$inferSelect;
export type BackupRun = typeof backupRuns.$inferSelect;
