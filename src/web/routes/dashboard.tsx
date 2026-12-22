import { PawPrint, Plus } from "lucide-react";
import { Link } from "wouter";
import type { PetSummary } from "../../server/routes/pets";
import { formatAge, formatDate } from "../../shared/dates";
import { reproductiveLabel, SPECIES_LABEL } from "../../shared/pets";
import { fromGrams, type Units } from "../../shared/records";
import { Page } from "../components/page";
import { PetPhoto } from "../components/pet-photo";
import { Sparkline } from "../components/sparkline";
import { CourseBadges } from "../components/course-badges";
import { MarkGiven } from "../components/mark-given";
import { SupplyBadge } from "../components/supply-badge";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { petAlerts } from "../lib/alerts";
import { usePets } from "../lib/queries";
import { useLocalToday } from "../lib/today";
import { useUnits } from "../lib/units";

const ADD_PET =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-foreground px-4 text-sm font-medium text-background transition duration-200 hover:-translate-y-px hover:shadow-lg md:min-h-9";

function WeightLine({ pet, units }: { pet: PetSummary; units: Units }) {
  const values = pet.weights.map((w) => fromGrams(w.value, units.weight));
  const latest = values.at(-1);
  if (latest === undefined) return null;
  const previous = values.at(-2);
  const diff = previous === undefined ? null : latest - previous;
  return (
    <div className="flex items-center gap-3 border-t border-border pt-3">
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-mono font-semibold tabular-nums">{latest.toFixed(2)}</span>{" "}
          <span className="text-muted-foreground">{units.weight}</span>
          {diff !== null && Math.abs(diff) >= 0.005 && (
            <span className="ml-2 font-mono text-xs text-muted-foreground tabular-nums">
              {diff > 0 ? "+" : "−"}
              {Math.abs(diff).toFixed(2)}
            </span>
          )}
        </p>
        <p className="text-xs text-muted-foreground">{formatDate(pet.weights.at(-1)!.date)}</p>
      </div>
      <Sparkline values={values} color={pet.chartColor} className="h-8 w-24 shrink-0" />
    </div>
  );
}

/**
 * Vaccines overdue or due soon, medications whose supply is low or has run
 * out, then the results outside their range on the latest lab report.
 */
function Alerts({ pet, today }: { pet: PetSummary; today: string }) {
  const { due, supplies, lab } = petAlerts(pet, today);
  if (due.length === 0 && supplies.length === 0 && !lab) return null;
  return (
    <div className="space-y-2 border-t border-border pt-3">
      {due.length > 0 && (
        <ul aria-label="Vaccines due" className="flex flex-wrap gap-1.5">
          {due.map(({ dose, status }) => (
            <li key={dose.id}>
              <Badge tone={status === "overdue" ? "danger" : "warning"}>
                {dose.vaccine} {status === "overdue" ? "overdue" : `due ${formatDate(dose.dueDate!)}`}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {supplies.length > 0 && (
        <ul aria-label="Medications running low" className="flex flex-wrap gap-1.5">
          {supplies.map(({ medication, ...status }) => (
            <li key={medication.id}>
              <SupplyBadge {...status} drug={medication.drug} />
            </li>
          ))}
        </ul>
      )}
      {lab && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Out of range on the labs of {formatDate(lab.date)}</p>
          <ul className="flex flex-wrap gap-1.5">
            {lab.flagged.map((r) => (
              <li key={r.code}>
                <Badge tone={r.flag === "high" ? "danger" : "warning"} title={r.name} className="gap-1.5">
                  <span className="font-mono tabular-nums">
                    {r.code} {r.valueText}
                  </span>
                  {r.flag === "high" ? "High" : "Low"}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Repeating medications whose next dose is overdue or due soon, each with
 * "Mark as given". Outside the card's link, so the button is not inside it.
 */
function DosesDue({ pet, today }: { pet: PetSummary; today: string }) {
  const { doses } = petAlerts(pet, today);
  if (doses.length === 0) return null;
  return (
    <ul aria-label="Medications due" className="space-y-2 border-t border-border px-4 py-3">
      {doses.map(({ medication, dueDate, status }) => (
        <li key={medication.id} className="flex flex-wrap items-center justify-between gap-2">
          <Badge tone={status === "overdue" ? "danger" : "warning"}>
            {medication.drug} {status === "overdue" ? "overdue" : `due ${formatDate(dueDate)}`}
          </Badge>
          <MarkGiven petId={pet.id} medicationId={medication.id} drug={medication.drug} />
        </li>
      ))}
    </ul>
  );
}

/**
 * Medications being given today that have an end date or doses per day: how
 * far the course is, today's doses with "Mark as given" until they are all
 * given, and doses missed. Outside the card's link, as the doses due are.
 */
function Courses({ pet, today }: { pet: PetSummary; today: string }) {
  const { courses } = petAlerts(pet, today);
  if (courses.length === 0) return null;
  return (
    <ul aria-label="Medications in progress" className="space-y-2 border-t border-border px-4 py-3">
      {courses.map(({ medication, ...status }) => (
        <li key={medication.id} className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="font-medium">{medication.drug}</span>
            <CourseBadges {...status} />
          </span>
          {status.doses && status.doses.given < status.doses.perDay && (
            <MarkGiven petId={pet.id} medicationId={medication.id} drug={medication.drug} />
          )}
        </li>
      ))}
    </ul>
  );
}

function PetCard({ pet, today, units }: { pet: PetSummary; today: string; units: Units }) {
  const age = pet.dob ? formatAge(pet.dob, pet.deceasedOn ?? today, pet.dobEstimated) : null;
  const kind = [SPECIES_LABEL[pet.species], pet.breed].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col rounded-xl border border-border bg-card transition duration-200 hover:border-border-strong hover:bg-card-hover">
      <Link href={`/pets/${pet.id}`} className="flex grow flex-col gap-3 rounded-xl p-4">
        <div className="flex gap-4">
          <PetPhoto pet={pet} className="size-20 md:size-24" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <span className="size-2 shrink-0 rounded-full" style={{ background: pet.chartColor }} aria-hidden />
              <h2 className="truncate text-base font-semibold">{pet.name}</h2>
            </div>
            <p className="truncate text-muted-foreground">{kind}</p>
            <div className="flex flex-wrap gap-1.5">
              {age && <Badge className="tabular-nums">{age}</Badge>}
              {pet.sex !== "unknown" && <Badge>{pet.sex === "female" ? "Female" : "Male"}</Badge>}
              {pet.reproductive !== "unknown" && <Badge>{reproductiveLabel(pet.reproductive, pet.sex)}</Badge>}
              {pet.deceasedOn && <Badge tone="info">In memory · {formatDate(pet.deceasedOn)}</Badge>}
            </div>
            {pet.lastVetVisit && (
              <p className="text-xs text-muted-foreground">Last vet visit {formatDate(pet.lastVetVisit)}</p>
            )}
          </div>
        </div>
        <Alerts pet={pet} today={today} />
        <WeightLine pet={pet} units={units} />
      </Link>
      <DosesDue pet={pet} today={today} />
      <Courses pet={pet} today={today} />
    </div>
  );
}

export function Dashboard() {
  const pets = usePets();
  const today = useLocalToday();
  const units = useUnits();
  // Living pets first; each group stays in name order from the API.
  const sorted = [...(pets.data ?? [])].sort((a, b) => Number(!!a.deceasedOn) - Number(!!b.deceasedOn));

  return (
    <Page
      title="Pets"
      actions={
        !!pets.data?.length && (
          <Link href="/pets/new" className={ADD_PET}>
            <Plus className="size-4" aria-hidden />
            Add pet
          </Link>
        )
      }
    >
      {pets.error && <p className="text-danger">{pets.error.message}</p>}
      {pets.data?.length === 0 && (
        <Card className="flex flex-col items-center gap-3 py-16 text-center">
          <PawPrint className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-base font-semibold">No pets yet</p>
          <p className="max-w-sm text-muted-foreground">Add your first pet to start keeping their records.</p>
          <Link href="/pets/new" className={ADD_PET}>
            <Plus className="size-4" aria-hidden />
            Add pet
          </Link>
        </Card>
      )}
      {/* Columns follow the content width, not the viewport, so the sidebar can't squeeze them. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @2xl/main:grid-cols-2 @6xl/main:grid-cols-3">
        {sorted.map((pet) => (
          <PetCard key={pet.id} pet={pet} today={today} units={units} />
        ))}
      </div>
    </Page>
  );
}
