import {
  Bell,
  ChevronRight,
  FlaskConical,
  Heart,
  type LucideIcon,
  PawPrint,
  Pill,
  Plus,
  Scale,
  Search,
  Stethoscope,
  Syringe,
} from "lucide-react";
import { useState, type ReactNode } from "react";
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
import { Button, primaryAction } from "../components/ui/button";
import { Input } from "../components/ui/field";
import { Card } from "../components/ui/card";
import { hasAlerts, petAlerts, type PetAlerts } from "../lib/alerts";
import { useListedPets, usePets } from "../lib/queries";
import { useLocalToday } from "../lib/today";
import { useUnits } from "../lib/units";
import { cn } from "../lib/utils";

const addPet = (
  <Link
    href="/pets/new"
    className={cn(
      "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition md:min-h-10",
      primaryAction,
    )}
  >
    <Plus className="size-4" aria-hidden />
    Add pet
  </Link>
);

function RecordLink({
  href,
  label,
  icon: Icon,
  children,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <Link href={href} className="flex min-h-11 items-center gap-3 px-4 py-3 transition hover:bg-card-hover">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="sr-only">{label}</span>
      {children}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

function WeightLine({ pet, units }: { pet: PetSummary; units: Units }) {
  const values = pet.weights.map((w) => fromGrams(w.value, units.weight));
  const latest = values.at(-1);
  if (latest === undefined) return null;
  const previous = values.at(-2);
  const diff = previous === undefined ? null : latest - previous;
  return (
    <RecordLink href={`/pets/${pet.id}/weight`} label={`${pet.name}’s weight`} icon={Scale}>
      <div className="min-w-0 flex-1">
        <p>
          <span className="text-base font-semibold tabular-nums">{latest.toFixed(2)}</span>{" "}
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
      <Sparkline values={values} color={pet.chartColor} className="h-8 w-1/3 max-w-32" />
    </RecordLink>
  );
}

function Alerts({ pet, alerts }: { pet: PetSummary; alerts: PetAlerts }) {
  const { due, supplies, lab } = alerts;
  return (
    <>
      {due.length > 0 && (
        <RecordLink href={`/pets/${pet.id}/health`} label={`${pet.name}’s vaccinations`} icon={Syringe}>
          <ul aria-label="Vaccines due" className="flex flex-1 flex-wrap gap-1.5">
            {due.map(({ dose, status }) => (
              <li key={dose.id}>
                <Badge tone={status === "overdue" ? "danger" : "warning"}>
                  {dose.vaccine} {status === "overdue" ? "overdue" : `due ${formatDate(dose.dueDate!)}`}
                </Badge>
              </li>
            ))}
          </ul>
        </RecordLink>
      )}
      {supplies.length > 0 && (
        <RecordLink href={`/pets/${pet.id}/health`} label={`${pet.name}’s medication supply`} icon={Pill}>
          <ul aria-label="Medications running low" className="flex flex-1 flex-wrap gap-1.5">
            {supplies.map(({ medication, ...status }) => (
              <li key={medication.id}>
                <SupplyBadge {...status} drug={medication.drug} />
              </li>
            ))}
          </ul>
        </RecordLink>
      )}
      {lab && (
        <RecordLink href={`/pets/${pet.id}/labs/${lab.id}`} label={`${pet.name}’s lab report`} icon={FlaskConical}>
          <div className="flex-1">
            <p className="mb-2 text-xs text-foreground-secondary">Out of range on the labs of {formatDate(lab.date)}</p>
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
        </RecordLink>
      )}
    </>
  );
}

/**
 * Repeating medications whose next dose is overdue or due soon, each with
 * "Mark as given". Outside the card's link, so the button is not inside it.
 */
function DosesDue({ petId, doses }: { petId: number; doses: PetAlerts["doses"] }) {
  if (doses.length === 0) return null;
  return (
    <ul aria-label="Medications due" className="space-y-2 px-4 py-3">
      {doses.map(({ medication, dueDate, status }) => (
        <li key={medication.id} className="flex flex-wrap items-center justify-between gap-2">
          <Link href={`/pets/${petId}/health`} className="inline-flex min-h-9 items-center rounded-lg hover:bg-white/5">
            <Badge tone={status === "overdue" ? "danger" : "warning"}>
              {medication.drug} {status === "overdue" ? "overdue" : `due ${formatDate(dueDate)}`}
            </Badge>
          </Link>
          <MarkGiven petId={petId} medicationId={medication.id} drug={medication.drug} />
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
function Courses({ petId, courses }: { petId: number; courses: PetAlerts["courses"] }) {
  if (courses.length === 0) return null;
  return (
    <ul aria-label="Medications in progress" className="space-y-2 px-4 py-3">
      {courses.map(({ medication, ...status }) => (
        <li key={medication.id} className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href={`/pets/${petId}/health`}
            className="flex min-h-9 min-w-0 flex-wrap items-center gap-1.5 rounded-lg hover:bg-white/5"
          >
            <span className="font-medium">{medication.drug}</span>
            <CourseBadges {...status} />
          </Link>
          {status.doses && status.doses.given < status.doses.perDay && (
            <MarkGiven petId={petId} medicationId={medication.id} drug={medication.drug} />
          )}
        </li>
      ))}
    </ul>
  );
}

function PetCard({ pet, alerts, today, units }: { pet: PetSummary; alerts: PetAlerts; today: string; units: Units }) {
  const age = pet.dob ? formatAge(pet.dob, pet.deceasedOn ?? today, pet.dobEstimated) : null;
  const kind = [SPECIES_LABEL[pet.species], pet.breed].filter(Boolean).join(" · ");
  return (
    <article
      aria-label={pet.name}
      className="@container/pet mb-5 break-inside-avoid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card wrap-anywhere shadow-sm [&_a:focus-visible]:-outline-offset-2"
    >
      <Link
        href={`/pets/${pet.id}`}
        className="flex items-center gap-3 p-4 @sm/pet:gap-4 transition hover:bg-card-hover"
        style={{ backgroundImage: `linear-gradient(110deg, ${pet.chartColor}24, transparent 75%)` }}
      >
        <PetPhoto pet={pet} className="size-16 @sm/pet:size-20 rounded-full border-2 border-white/15" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="size-2 shrink-0 rounded-full" style={{ background: pet.chartColor }} aria-hidden />
            <h2 className="text-lg leading-tight font-semibold">{pet.name}</h2>
          </div>
          <p className="text-foreground-secondary">{kind}</p>
          <div className="flex flex-wrap gap-1.5">
            {age && <Badge className="tabular-nums">{age}</Badge>}
            {pet.sex !== "unknown" && <Badge>{pet.sex === "female" ? "Female" : "Male"}</Badge>}
            {pet.reproductive !== "unknown" && <Badge>{reproductiveLabel(pet.reproductive, pet.sex)}</Badge>}
            {pet.deceasedOn && <Badge tone="info">In memory · {formatDate(pet.deceasedOn)}</Badge>}
          </div>
          {pet.lastVetVisit && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Stethoscope className="size-3.5 shrink-0" aria-hidden /> Last vet visit {formatDate(pet.lastVetVisit)}
            </p>
          )}
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
      <WeightLine pet={pet} units={units} />
      <Alerts pet={pet} alerts={alerts} />
      <DosesDue petId={pet.id} doses={alerts.doses} />
      <Courses petId={pet.id} courses={alerts.courses} />
    </article>
  );
}

const filters = [
  { key: "all", label: "All pets", icon: PawPrint },
  { key: "alerts", label: "With alerts", icon: Bell },
  { key: "memory", label: "In memory", icon: Heart },
] as const;

function PetList({ pets }: { pets: PetSummary[] }) {
  const today = useLocalToday();
  const units = useUnits();
  const [filter, setFilter] = useState<(typeof filters)[number]["key"]>("all");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  // Living pets first; each group stays in name order from the API.
  const matches = pets
    .filter((pet) =>
      [pet.name, pet.breed, SPECIES_LABEL[pet.species]].some((value) => value?.toLowerCase().includes(query)),
    )
    .sort((a, b) => Number(!!a.deceasedOn) - Number(!!b.deceasedOn))
    .map((pet) => ({ pet, alerts: petAlerts(pet, today) }));
  const groups = {
    all: matches,
    alerts: matches.filter(({ alerts }) => hasAlerts(alerts)),
    memory: matches.filter(({ pet }) => pet.deceasedOn),
  };
  const shown = groups[filter];
  // "In memory" is offered only when a pet that has passed away is listed.
  const offered = filters.filter(({ key }) => key !== "memory" || pets.some((pet) => pet.deceasedOn));
  return (
    <>
      <div className="flex flex-col-reverse gap-3 @2xl/main:flex-row @2xl/main:items-center @2xl/main:justify-between">
        <div
          role="group"
          aria-label="Filter pets"
          className="flex items-center gap-1 rounded-xl border border-border bg-background-secondary p-1"
        >
          {offered.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className={cn(
                "flex min-h-11 flex-auto flex-wrap items-center justify-center gap-1 @max-[21rem]/main:flex-col rounded-lg px-1 text-xs font-medium text-muted-foreground transition hover:bg-white/5 hover:text-foreground @lg/main:gap-2 @lg/main:px-3 @lg/main:text-sm md:min-h-9",
                filter === key && "bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary",
              )}
            >
              <Icon className="hidden size-4 @lg/main:block" aria-hidden />
              {label}
              <span className="rounded-md bg-white/10 px-1.5 text-xs tabular-nums">{groups[key].length}</span>
            </button>
          ))}
        </div>
        <div className="relative @2xl/main:w-60">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search pets by name, species or breed"
            placeholder="Search pets"
            className="pl-9 text-base placeholder:text-muted-foreground md:min-h-10 md:text-sm"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>
      <p className="sr-only" role="status">
        {shown.length} {shown.length === 1 ? "pet" : "pets"} shown
      </p>
      {shown.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-base font-semibold">{query ? "No matching pets" : "No current alerts"}</p>
          <Button
            onClick={() => {
              setSearch("");
              setFilter("all");
            }}
          >
            Show all pets
          </Button>
        </Card>
      ) : (
        <div className="gap-5 @2xl/main:columns-2 @6xl/main:columns-3">
          {shown.map(({ pet, alerts }) => (
            <PetCard key={pet.id} pet={pet} alerts={alerts} today={today} units={units} />
          ))}
        </div>
      )}
    </>
  );
}

export function Dashboard() {
  const pets = usePets();
  const listed = useListedPets();
  return (
    <Page title="Pets" actions={!!pets.data?.length && addPet}>
      {pets.error && (
        <p role="alert" className="text-danger">
          {pets.error.message}
        </p>
      )}
      {pets.isPending && (
        <p role="status" className="text-muted-foreground">
          Loading pets…
        </p>
      )}
      {pets.data?.length === 0 && (
        <Card className="flex flex-col items-center gap-3 py-16 text-center">
          <PawPrint className="size-10 text-primary" aria-hidden />
          <p className="text-base font-semibold">No pets yet</p>
          <p className="max-w-sm text-muted-foreground">Add your first pet to start keeping their records.</p>
          {addPet}
        </Card>
      )}
      {!!pets.data?.length && listed?.length === 0 && (
        <Card className="flex flex-col items-center gap-3 py-16 text-center">
          <PawPrint className="size-10 text-primary" aria-hidden />
          <p className="text-base font-semibold">No pets to show</p>
          <p className="max-w-sm text-muted-foreground">
            Pets that have passed away are hidden. You can show them in{" "}
            <Link href="/settings" className="text-primary hover:underline">
              Settings
            </Link>
            .
          </p>
        </Card>
      )}
      {!!listed?.length && <PetList pets={listed} />}
    </Page>
  );
}
