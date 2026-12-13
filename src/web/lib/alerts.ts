import type { PetSummary } from "../../server/routes/pets";
import { doseDue, vaccineStatus } from "../../shared/health";

/**
 * What a pet's dashboard card warns about: vaccines overdue (first) or due
 * soon, repeating medications whose next dose is overdue (first) or due soon,
 * and its latest lab report when results on it are out of range. Nothing for
 * a pet that has passed away.
 */
export function petAlerts(
  pet: Pick<PetSummary, "deceasedOn" | "vaccinations" | "medications" | "latestLab">,
  today: string,
) {
  if (pet.deceasedOn) return { due: [], doses: [], lab: null };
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
  const lab = pet.latestLab?.flagged.length ? pet.latestLab : null;
  return { due, doses, lab };
}
