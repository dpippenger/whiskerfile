import { formatDate } from "../../shared/dates";
import { medicationState } from "../../shared/health";
import type { PetHealth } from "../../server/routes/health";
import type { LabReportWithResults } from "../../server/routes/labs";
import type {
  AttachmentWithFile,
  EntryWithVitals,
  MeasurementWithAuthor,
  PetRecords,
} from "../../server/routes/records";

type Dated = { date: string; createdAt: number };
export type TimelineItem = Dated &
  (
    | { type: "entry"; entry: EntryWithVitals }
    | { type: "measurement"; measurement: MeasurementWithAuthor }
    | { type: "file"; attachment: AttachmentWithFile }
    | { type: "lab"; report: LabReportWithResults }
    | { type: "vaccination"; record: PetHealth["vaccinations"][number] }
    | { type: "medication"; record: PetHealth["medications"][number] }
    | { type: "condition"; record: PetHealth["conditions"][number] }
    /** Every dose of any medication given on one day, earliest first (one with no time before the timed ones). */
    | { type: "doses"; doses: TimelineDose[] }
  );
type Course = PetHealth["medications"][number];
export type TimelineDose = { drug: string; dose: Course["doses"][number] };

/**
 * One item for each day that has doses logged for the medications set to show
 * them (a daily one would fill the timeline), placed among the day's records
 * by its newest dose.
 */
function doseDays(courses: Course[]): TimelineItem[] {
  const given = courses
    .filter((course) => course.dosesOnTimeline)
    .flatMap((course) => course.doses.map((dose) => ({ drug: course.drug, dose })));
  return [...Map.groupBy(given, ({ dose }) => dose.date)].map(([date, doses]) => ({
    type: "doses" as const,
    date,
    createdAt: Math.max(...doses.map(({ dose }) => dose.createdAt)),
    doses: doses.sort(
      (a, b) =>
        (a.dose.time ?? "").localeCompare(b.dose.time ?? "") || a.drug.localeCompare(b.drug) || a.dose.id - b.dose.id,
    ),
  }));
}

/**
 * Visits, standalone readings and files, lab reports, vaccine doses, the start
 * of each medication, each day's doses given (of the medications that show
 * them) and each condition in one list, newest day first, newest entry first
 * within a day.
 */
export function timelineItems(records: PetRecords, labs: LabReportWithResults[], health: PetHealth): TimelineItem[] {
  const items: TimelineItem[] = [
    ...records.entries.map((entry) => ({
      type: "entry" as const,
      date: entry.date,
      createdAt: entry.createdAt,
      entry,
    })),
    ...records.measurements.map((measurement) => ({
      type: "measurement" as const,
      date: measurement.date,
      createdAt: measurement.createdAt,
      measurement,
    })),
    ...records.attachments.map((attachment) => ({
      type: "file" as const,
      date: attachment.date,
      createdAt: attachment.createdAt,
      attachment,
    })),
    ...labs.map((report) => ({ type: "lab" as const, date: report.date, createdAt: report.createdAt, report })),
    ...health.vaccinations.map((record) => ({
      type: "vaccination" as const,
      date: record.dateGiven,
      createdAt: record.createdAt,
      record,
    })),
    ...health.medications.map((record) => ({
      type: "medication" as const,
      date: record.startDate,
      createdAt: record.createdAt,
      record,
    })),
    ...doseDays(health.medications),
    ...health.conditions.map((record) => ({
      type: "condition" as const,
      date: record.date,
      createdAt: record.createdAt,
      record,
    })),
  ];
  return items.sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
}

/**
 * "Started Nov 6, 2026, until Dec 6, 2026", worded for the course's state: a
 * past course (ended, or the pet has passed away) reads "Started … stopped",
 * never "Starts" or "until".
 */
export function medicationDates(
  m: { startDate: string; endDate: string | null },
  today: string,
  deceasedOn: string | null = null,
): string {
  const state = medicationState(m, today, deceasedOn);
  const start = `${state === "upcoming" ? "Starts" : "Started"} ${formatDate(m.startDate)}`;
  if (!m.endDate) return start;
  return `${start}, ${state === "past" ? "stopped" : "until"} ${formatDate(m.endDate)}`;
}
