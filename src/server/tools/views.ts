import { and, asc, desc, eq, getTableColumns, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { describeDose } from "../../shared/dosing";
import { doseDue, medicationState, nextDailyDose } from "../../shared/health";
import { ruleLabel } from "../../shared/interactions";
import { flagResult } from "../../shared/labs";
import { fromCelsius, fromGrams, type Vital } from "../../shared/records";
import { isAsNeeded, latestCount, onHand, supplyStatus } from "../../shared/supply";
import { vetLabel } from "../../shared/vets";
import type { Db } from "../db";
import {
  analytes,
  appointments,
  attachments,
  chipRegistries,
  conditions,
  entries,
  labReports,
  measurements,
  medications,
  pets,
  users,
  vaccinations,
  vets,
  type Pet,
} from "../db/schema";
import { petHealth, type PetHealth } from "../routes/health";
import { petLabReports } from "../routes/labs";
import { attachmentsWithFiles, petRecords, type AttachmentWithFile } from "../routes/records";

// The records as a model reads them: compact, in labelled units, with the ids
// the other tools take, and with who recorded each. The write tools answer
// with the same shapes, so what was saved can be compared with what was meant.

/** The dates a record can go by. */
export type DateField = "date" | "dateGiven" | "startDate" | "endDate" | "resolvedOn";
/** A record as a tool shows it. */
export type View = { [K in DateField | "time"]?: string } & { [field: string]: unknown };

/** Leaves out what is empty: null, "" and lists and objects with nothing in them. */
const compact = (record: Record<string, unknown>): View =>
  Object.fromEntries(
    Object.entries(record).filter(
      ([, v]) => v != null && v !== "" && !(typeof v === "object" && Object.keys(v).length === 0),
    ),
  );

const weight = (grams: number) => ({ kg: grams / 1000, lb: fromGrams(grams, "lb") });

/** Vitals under their stored names, the ones with a choice of unit in both. */
const vitalsView = (vitals: Partial<Record<Vital, number>>): View =>
  compact({
    ...vitals,
    weight: vitals.weight && weight(vitals.weight),
    temperature: vitals.temperature && { c: vitals.temperature, f: fromCelsius(vitals.temperature, "f") },
  });

const filesView = (list: AttachmentWithFile[]) =>
  list.map((a) => ({ fileId: a.fileId, name: a.file.originalName, type: a.file.mime }));

/** Reads every kind of record; `today` decides which medications are current and what is due next. */
export function recordViews(db: Db, today: string) {
  const vetNames = () =>
    new Map<number | null, string>(
      db
        .select()
        .from(vets)
        .all()
        .map((v) => [v.id, vetLabel(v)]),
    );

  const count = (table: SQLiteTable & { petId: SQLiteColumn }, petId: number) =>
    db.select({ id: table.petId }).from(table).where(eq(table.petId, petId)).all().length;

  function summary(pet: Pet): View {
    const latest = vitals(pet.id, "weight")[0];
    return compact({
      id: pet.id,
      name: pet.name,
      species: pet.species,
      breed: pet.breed,
      sex: pet.sex,
      reproductive: pet.reproductive,
      dob: pet.dob,
      dobEstimated: pet.dobEstimated || null,
      deceasedOn: pet.deceasedOn,
      latestWeight: latest && { date: latest.date, ...(latest.weight as object) },
    });
  }

  function pet(pet: Pet): View {
    const registry = pet.chipRegistryId
      ? db.select().from(chipRegistries).where(eq(chipRegistries.id, pet.chipRegistryId)).get()
      : undefined;
    return compact({
      ...summary(pet),
      coatColor: pet.coatColor,
      eyeColor: pet.eyeColor,
      chartColor: pet.chartColor,
      microchip: pet.microchip,
      chipRegistryId: pet.chipRegistryId,
      chipRegistry: registry?.name,
      photoFileId: pet.photoFileId,
      vetId: pet.vetId,
      vet: vetNames().get(pet.vetId),
      notes: pet.notes,
      recordCounts: {
        visits: count(entries, pet.id),
        labReports: count(labReports, pet.id),
        medications: count(medications, pet.id),
        vaccinations: count(vaccinations, pet.id),
        conditions: count(conditions, pet.id),
        appointments: count(appointments, pet.id),
        files: count(attachments, pet.id),
      },
    });
  }

  function visits(petId: number): View[] {
    const names = vetNames();
    return petRecords(db, petId).entries.map((e) =>
      compact({
        id: e.id,
        kind: e.kind,
        date: e.date,
        vetId: e.vetId,
        vet: names.get(e.vetId),
        reason: e.reason,
        notes: e.notes,
        vitals: vitalsView(e.vitals),
        files: filesView(e.attachments),
        recordedBy: e.author,
      }),
    );
  }

  /**
   * Every set of readings, a visit's or a weigh-in on its own, or those with a
   * reading of `kind`. The latest day comes first and, within a day, the last
   * reading recorded, as the app decides which weight is the latest.
   */
  function vitals(petId: number, kind?: Vital): View[] {
    const records = petRecords(db, petId);
    const visits = new Map(records.entries.map((e) => [e.id, e]));
    const alone = new Map(records.measurements.map((m) => [m.id, m]));
    const readings = db
      .select({ id: measurements.id, visitId: measurements.entryId })
      .from(measurements)
      .where(and(eq(measurements.petId, petId), kind && eq(measurements.kind, kind)))
      .orderBy(desc(measurements.date), desc(measurements.id))
      .all();
    return readings.flatMap(({ id, visitId }): View[] => {
      if (visitId === null) {
        const m = alone.get(id)!;
        return [{ date: m.date, weightId: id, ...vitalsView({ [m.kind]: m.value }), recordedBy: m.author }];
      }
      // A visit has a row for each vital but is shown once, where the latest of them is.
      const e = visits.get(visitId);
      if (!e) return [];
      visits.delete(visitId);
      return [{ date: e.date, visitId, ...vitalsView(e.vitals), recordedBy: e.author }];
    });
  }

  function labs(petId: number): (View & { results: (View & { test: string })[] })[] {
    const names = vetNames();
    return petLabReports(db, petId).map((report) => ({
      ...compact({
        id: report.id,
        date: report.date,
        source: report.source,
        lab: report.lab,
        accession: report.accession,
        vetId: report.vetId,
        vet: names.get(report.vetId),
        visitId: report.entryId,
        notes: report.notes,
        files: filesView(report.attachments),
        recordedBy: report.author,
      }),
      results: report.results.map((r) => ({
        ...compact({ name: r.name, value: r.valueText, unit: r.unit, refLow: r.refLow, refHigh: r.refHigh }),
        ...compact({ flag: flagResult(r) }),
        test: r.code,
      })),
    }));
  }

  function medication(m: PetHealth["medications"][number], deceasedOn: string | null): View {
    const last = m.doses[0];
    const state = medicationState(m, today, deceasedOn);
    const count = latestCount(m.supplies, m.doses);
    // A medication has an interval or doses per day, never both.
    const next =
      state === "past"
        ? null
        : (doseDue(m, last?.date ?? null, today, deceasedOn)?.dueDate ??
          nextDailyDose(
            m,
            m.doses.map((d) => d.date),
          ));
    return compact({
      id: m.id,
      drug: m.drug,
      state,
      usualDose: describeDose(m),
      dose: m.dose,
      doseUnit: m.doseUnit,
      amountPerDose: m.amountPerDose,
      frequency: m.frequency,
      dosesPerDay: m.dosesPerDay,
      asNeeded: isAsNeeded(m) || undefined,
      repeatEvery: m.repeatEvery,
      repeatUnit: m.repeatUnit,
      startDate: m.startDate,
      endDate: m.endDate,
      reason: m.reason,
      notes: m.notes,
      dosesLogged: m.doses.length,
      lastDose: last && compact({ date: last.date, time: last.time, dose: last.dose }),
      nextDoseDue: next,
      refillsRemaining: m.refillsRemaining,
      supplyWarnDays: m.supplyWarnDays,
      supplyWarnDoses: m.supplyWarnDoses,
      dosesOnTimeline: m.dosesOnTimeline,
      supplies: m.supplies.map((s) => ({ id: s.id, kind: s.kind, date: s.date, quantity: s.quantity })),
      // What the latest entry leaves today: by the schedule, or by the doses logged for one given as needed.
      expectedOnHand: state === "past" ? undefined : onHand(m, count, today),
      runsOutOn: supplyStatus(m, count, today, deceasedOn)?.runsOutOn,
      interactions: m.interactions.map((rule) =>
        compact({ medicationId: rule.medicationId, rule: ruleLabel(rule), hoursApart: rule.hoursApart }),
      ),
      recordedBy: m.author,
    });
  }

  /** Every dose of every medication, in the order a medication's own log has: by day, time and when it was logged. */
  function doses(petId: number): View[] {
    return petHealth(db, petId)
      .medications.flatMap((m) => m.doses.map((d) => ({ ...d, drug: m.drug })))
      .sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? "").localeCompare(a.time ?? "") || b.id - a.id)
      .map((d) =>
        compact({
          id: d.id,
          medicationId: d.medicationId,
          drug: d.drug,
          date: d.date,
          time: d.time,
          dose: d.dose,
          notes: d.notes,
          givenBy: d.author,
        }),
      );
  }

  return {
    pets: () =>
      db
        .select()
        .from(pets)
        .orderBy(asc(sql`${pets.name} collate nocase`))
        .all()
        .map(summary),
    pet,
    visits,
    vitals,
    /** Weigh-ins on their own, as save_weight keeps them. */
    weighIns: (petId: number) =>
      vitals(petId).flatMap(({ weightId, ...row }) => (weightId ? [{ id: weightId, ...row }] : [])),
    labs,
    vaccinations: (petId: number) => {
      const names = vetNames();
      return petHealth(db, petId).vaccinations.map((v) =>
        compact({
          id: v.id,
          vaccine: v.vaccine,
          dateGiven: v.dateGiven,
          dueDate: v.dueDate,
          lot: v.lot,
          vetId: v.vetId,
          vet: names.get(v.vetId),
          notes: v.notes,
          recordedBy: v.author,
        }),
      );
    },
    medications: (petId: number) => {
      const row = db.select().from(pets).where(eq(pets.id, petId)).get();
      return petHealth(db, petId).medications.map((m) => medication(m, row?.deceasedOn ?? null));
    },
    doses,
    supplies: (petId: number) =>
      petHealth(db, petId).medications.flatMap((m) =>
        m.supplies.map((s) => ({
          id: s.id,
          medicationId: m.id,
          drug: m.drug,
          kind: s.kind,
          date: s.date,
          quantity: s.quantity,
          recordedBy: s.author,
        })),
      ),
    conditions: (petId: number) =>
      petHealth(db, petId).conditions.map((c) =>
        compact({
          id: c.id,
          kind: c.kind,
          title: c.title,
          date: c.date,
          resolvedOn: c.resolvedOn,
          notes: c.notes,
          recordedBy: c.author,
        }),
      ),
    appointments: (petId: number) => {
      const names = vetNames();
      return db
        .select({ ...getTableColumns(appointments), author: users.name })
        .from(appointments)
        .innerJoin(users, eq(users.id, appointments.createdBy))
        .where(eq(appointments.petId, petId))
        .orderBy(desc(appointments.date), desc(appointments.time), desc(appointments.id))
        .all()
        .map((a) =>
          compact({
            id: a.id,
            date: a.date,
            time: a.time,
            vetId: a.vetId,
            vet: names.get(a.vetId),
            reason: a.reason,
            notes: a.notes,
            recordedBy: a.author,
          }),
        );
    },
    /** Every file filed under a pet. Only one filed on its own has an `id`: the others change with their record. */
    files: (petId: number) =>
      attachmentsWithFiles(db, petId, undefined, desc(attachments.date), desc(attachments.id)).map((a) =>
        compact({
          id: a.entryId == null && a.labReportId == null ? a.id : null,
          fileId: a.fileId,
          name: a.file.originalName,
          type: a.file.mime,
          sizeBytes: a.file.sizeBytes,
          date: a.date,
          label: a.label,
          visitId: a.entryId,
          labReportId: a.labReportId,
          addedBy: a.author,
        }),
      ),
    vets: () =>
      db
        .select()
        .from(vets)
        .orderBy(asc(sql`${vets.name} collate nocase`), asc(vets.id))
        .all()
        .map(({ createdAt: _, updatedAt: __, ...vet }) => compact(vet)),
    labTests: () =>
      db
        .select()
        .from(analytes)
        .orderBy(asc(analytes.sortOrder), asc(analytes.id))
        .all()
        .map(({ sortOrder: _, ...test }) => compact(test)),
    chipRegistries: () => db.select().from(chipRegistries).orderBy(asc(chipRegistries.name)).all().map(compact),
  };
}

export type RecordViews = ReturnType<typeof recordViews>;
