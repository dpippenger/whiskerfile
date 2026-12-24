import type { PetSummary } from "../../server/routes/pets";
import { courseStatus, doseDue, vaccineStatus } from "../../shared/health";
import { supplyStatus } from "../../shared/supply";

/**
 * What a pet's dashboard card warns about: vaccines overdue (first) or due
 * soon, repeating medications whose next dose is overdue (first) or due soon,
 * the medications being given today that have an end date or doses per day
 * (how far through, today's doses, doses missed), the medications whose supply
 * is low or has run out (run out first), and its latest lab report when
 * results on it are out of range. Nothing for a pet that has passed away.
 */
export function petAlerts(
  pet: Pick<PetSummary, "deceasedOn" | "vaccinations" | "medications" | "latestLab">,
  today: string,
) {
  if (pet.deceasedOn) return { due: [], doses: [], courses: [], supplies: [], lab: null };
  const overdueFirst = (a: { status: unknown }, b: { status: unknown }) =>
    Number(b.status === "overdue") - Number(a.status === "overdue");
  const due = vaccineStatus(pet.vaccinations, today)
    .filter((v) => v.status)
    .sort(overdueFirst);
  const doses = pet.medications
    .flatMap((medication) => {
      const next = doseDue(medication, medication.lastDose, today);
      return next?.status ? [{ medication, dueDate: next.dueDate, status: next.status }] : [];
    })
    .sort(overdueFirst);
  const courses = pet.medications.flatMap((medication) => {
    // A repeating medication is listed by its next dose, not as a course, even when it has an end date.
    const status = medication.repeatEvery ? null : courseStatus(medication, medication.doseDates, today);
    return status ? [{ medication, ...status }] : [];
  });
  const supplies = pet.medications
    .flatMap((medication) => {
      const status = supplyStatus(medication, medication.supply, today);
      return status?.low ? [{ medication, ...status }] : [];
    })
    .sort((a, b) => Number(b.out) - Number(a.out));
  const lab = pet.latestLab?.flagged.length ? pet.latestLab : null;
  return { due, doses, courses, supplies, lab };
}

export type PetAlerts = ReturnType<typeof petAlerts>;

/**
 * Whether a pet belongs under the dashboard's "With alerts": anything due, low
 * or flagged, or a course with a dose missed or still to give today. A course
 * that only counts its days is not an alert.
 */
export function hasAlerts({ due, doses, courses, supplies, lab }: PetAlerts) {
  return (
    due.length > 0 ||
    doses.length > 0 ||
    supplies.length > 0 ||
    !!lab ||
    courses.some(({ missed, doses }) => missed > 0 || (doses && doses.given < doses.perDay))
  );
}
