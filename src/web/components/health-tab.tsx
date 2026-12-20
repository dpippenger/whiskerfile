import { PackagePlus, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import type { Condition, Medication, MedicationDose, MedicationSupply, Vaccination } from "../../server/db/schema";
import type { PetHealth } from "../../server/routes/health";
import { formatDate, formatTime, localToday } from "../../shared/dates";
import {
  CONDITION_KIND_LABEL,
  courseDoses,
  courseStatus,
  doseDue,
  isActiveCondition,
  medicationState,
  repeatLabel,
  vaccineKey,
  vaccineStatus,
  type DueStatus,
} from "../../shared/health";
import { doseWhen, ruleLabel } from "../../shared/interactions";
import { supplyStatus } from "../../shared/supply";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { CourseBadges } from "./course-badges";
import { MarkGiven } from "./mark-given";
import { SupplyBadge } from "./supply-badge";
import { VetLink } from "./vets";

export type HealthEditing =
  | { type: "vaccination"; record: Vaccination }
  | { type: "medication"; record: Medication }
  | { type: "dose"; record: MedicationDose }
  /** A new refill or count for the medication, or one of its entries to correct. */
  | { type: "supply"; medication: Medication; record?: MedicationSupply }
  | { type: "condition"; record: Condition };

function DueBadge({ status, dueDate }: { status: DueStatus | null; dueDate: string | null }) {
  if (status === "overdue") return <Badge tone="danger">Overdue since {formatDate(dueDate!)}</Badge>;
  if (status === "due-soon") return <Badge tone="warning">Due {formatDate(dueDate!)}</Badge>;
  if (dueDate) return <span className="text-xs text-muted-foreground">Next due {formatDate(dueDate)}</span>;
  return null;
}

function Row({
  children,
  label,
  onEdit,
  muted = false,
}: {
  children: ReactNode;
  label: string;
  onEdit: () => void;
  muted?: boolean;
}) {
  return (
    <li className={muted ? "flex items-center gap-3 py-2 text-muted-foreground" : "flex items-center gap-3 py-2"}>
      <div className="min-w-0 flex-1">{children}</div>
      <button
        type="button"
        onClick={onEdit}
        aria-label={`Edit ${label}`}
        className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/5 hover:text-foreground md:size-9"
      >
        <Pencil className="size-4" aria-hidden />
      </button>
    </li>
  );
}

function Section({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
  return (
    <Card className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground-secondary">{title}</h2>
      {children.length === 0 ? (
        <p className="py-2 text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border">{children}</ul>
      )}
    </Card>
  );
}

const sub = "text-xs text-muted-foreground";

/** A record's notes, kept as typed, and who added it. */
function Footnote({ notes, author }: { notes: string | null; author: string }) {
  return (
    <>
      {notes && <p className="mt-1 whitespace-pre-wrap text-sm text-foreground-secondary">{notes}</p>}
      <p className={sub}>Added by {author}</p>
    </>
  );
}

type Course = PetHealth["medications"][number];

/** Every dose logged for a medication, newest first, each open to correction; closed until asked for. */
function DoseLog({ course, onEdit }: { course: Course; onEdit: (editing: HealthEditing) => void }) {
  if (course.doses.length === 0) return null;
  return (
    <details className="mt-1">
      <summary className="flex min-h-11 cursor-pointer items-center text-xs text-muted-foreground hover:text-foreground md:min-h-9">
        Doses given ({course.doses.length})
      </summary>
      <ul>
        {course.doses.map((dose) => (
          <li key={dose.id} className="flex items-center gap-3">
            <div className="min-w-0 flex-1 text-xs">
              <p>
                {doseWhen(dose)} <span className="text-muted-foreground">· {dose.author}</span>
              </p>
              {dose.notes && <p className="whitespace-pre-wrap text-foreground-secondary">{dose.notes}</p>}
            </div>
            <button
              type="button"
              onClick={() => onEdit({ type: "dose", record: dose })}
              aria-label={`Edit ${course.drug} dose of ${formatDate(dose.date)}`}
              className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/5 hover:text-foreground md:size-9"
            >
              <Pencil className="size-3.5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Every refill and count of a medication's supply, newest first, each open to correction; closed until asked for. */
function SupplyLog({ course, onEdit }: { course: Course; onEdit: (editing: HealthEditing) => void }) {
  if (course.supplies.length === 0) return null;
  return (
    <details className="mt-1">
      <summary className="flex min-h-11 cursor-pointer items-center text-xs text-muted-foreground hover:text-foreground md:min-h-9">
        Refills and counts ({course.supplies.length})
      </summary>
      <ul>
        {course.supplies.map((supply) => (
          <li key={supply.id} className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-xs">
              {supply.kind === "refill" ? "Refill" : "Count"} · {supply.quantity} on hand · {formatDate(supply.date)}{" "}
              <span className="text-muted-foreground">· {supply.author}</span>
            </p>
            <button
              type="button"
              onClick={() => onEdit({ type: "supply", medication: course, record: supply })}
              aria-label={`Edit ${course.drug} ${supply.kind} of ${formatDate(supply.date)}`}
              className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/5 hover:text-foreground md:size-9"
            >
              <Pencil className="size-3.5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * Today's doses of a medication, earliest first, each with its time and who
 * gave it, so everyone in the household sees what has been given already.
 */
function GivenToday({ course, today }: { course: Course; today: string }) {
  const given = course.doses.filter((d) => d.date === today).reverse();
  if (given.length === 0) return null;
  return (
    <p className="text-xs text-foreground-secondary">
      Given today {given.map((d) => (d.time ? `at ${formatTime(d.time)} by ${d.author}` : `by ${d.author}`)).join(", ")}
    </p>
  );
}

const refillsLabel = (refills: number) =>
  refills === 0 ? "no refills left" : refills === 1 ? "1 refill left" : `${refills} refills left`;

/** A pet's vaccinations (latest dose of each first), medications and conditions. */
export function HealthTab({
  petId,
  health,
  deceasedOn,
  onEdit,
}: {
  petId: number;
  health: PetHealth;
  deceasedOn: string | null;
  onEdit: (editing: HealthEditing) => void;
}) {
  const today = localToday();
  const latest = vaccineStatus(health.vaccinations, today, deceasedOn);
  const latestIds = new Set(latest.map((l) => l.dose.id));
  const stateOf = (m: Medication) => medicationState(m, today, deceasedOn);
  // Courses not yet started are listed with the current ones, marked with their start date.
  const current = health.medications.filter((m) => stateOf(m) !== "past");
  const past = health.medications.filter((m) => stateOf(m) === "past");
  const active = health.conditions.filter((c) => isActiveCondition(c, today));
  const resolved = health.conditions.filter((c) => !isActiveCondition(c, today));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @5xl/main:grid-cols-2 @5xl/main:items-start">
      <Section title="Vaccinations" empty="No vaccinations recorded.">
        {latest.flatMap(({ dose, status }) => [
          <Row
            key={dose.id}
            label={`${dose.vaccine} of ${formatDate(dose.dateGiven)}`}
            onEdit={() => onEdit({ type: "vaccination", record: dose })}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium">{dose.vaccine}</span>
              {/* Nothing is due for a pet that has passed away, not even as plain text. */}
              <DueBadge status={status} dueDate={deceasedOn ? null : dose.dueDate} />
            </div>
            <p className={sub}>
              Given {formatDate(dose.dateGiven)}
              <VetLink vetId={dose.vetId} prefix=" · " />
              {dose.lot && ` · lot ${dose.lot}`}
            </p>
            <Footnote notes={dose.notes} author={dose.author} />
          </Row>,
          // Earlier doses of the same vaccine, quietly beneath it.
          ...health.vaccinations
            .filter((v) => !latestIds.has(v.id) && vaccineKey(v.vaccine) === vaccineKey(dose.vaccine))
            .map((v) => (
              <Row
                key={v.id}
                muted
                label={`${v.vaccine} of ${formatDate(v.dateGiven)}`}
                onEdit={() => onEdit({ type: "vaccination", record: v })}
              >
                <p className="text-xs">
                  Earlier dose · {formatDate(v.dateGiven)}
                  <VetLink vetId={v.vetId} prefix=" · " />
                </p>
              </Row>
            )),
        ])}
      </Section>

      <div className="space-y-4">
        <Section title="Medications" empty="None current.">
          {current.map((m) => {
            const lastDose = m.doses[0]?.date ?? null;
            const next = doseDue(m, lastDose, today, deceasedOn);
            const status = courseStatus(
              m,
              m.doses.map((d) => d.date),
              today,
              deceasedOn,
            );
            // A dose can be logged for any medication being given; one counted by the day until the day's are given.
            const doseWanted =
              next ||
              (stateOf(m) === "current" &&
                !m.repeatEvery &&
                (!status?.doses || status.doses.given < status.doses.perDay));
            // A never-together rule is a warning for as long as both medications are being given.
            const clash = (rule: Course["interactions"][number]) =>
              rule.hoursApart == null &&
              stateOf(m) === "current" &&
              current.some((other) => other.id === rule.medicationId && stateOf(other) === "current");
            // The latest refill or count is what is on hand; the estimate needs an amount per dose too.
            const counted = m.supplies[0];
            const supply = supplyStatus(m, counted ?? null, today, deceasedOn);
            const supplyTracked = m.amountPerDose != null;
            return (
              <Row key={m.id} label={m.drug} onEdit={() => onEdit({ type: "medication", record: m })}>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium">{m.drug}</span>
                  {stateOf(m) === "upcoming" && <Badge tone="info">Starts {formatDate(m.startDate)}</Badge>}
                  {next && <DueBadge status={next.status} dueDate={next.dueDate} />}
                  {status && <CourseBadges {...status} />}
                  {supply && <SupplyBadge {...supply} />}
                  {m.interactions.filter(clash).map((rule) => (
                    <Badge key={rule.medicationId} tone="warning">
                      {ruleLabel(rule)}
                    </Badge>
                  ))}
                  {(m.dose || m.frequency) && (
                    <span className="text-foreground-secondary">
                      {" "}
                      · {[m.dose, m.frequency].filter(Boolean).join(", ")}
                    </span>
                  )}
                </p>
                <p className={sub}>
                  {stateOf(m) === "upcoming" ? "From" : "Since"} {formatDate(m.startDate)}
                  {m.endDate && ` until ${formatDate(m.endDate)}`}
                  {m.reason && ` · ${m.reason}`}
                </p>
                {m.repeatEvery && m.repeatUnit && (
                  <p className={sub}>
                    {repeatLabel(m.repeatEvery, m.repeatUnit)}
                    {lastDose && ` · last given ${formatDate(lastDose)}`}
                  </p>
                )}
                {m.dosesPerDay && (
                  <p className={sub}>{m.dosesPerDay === 1 ? "1 dose" : `${m.dosesPerDay} doses`} a day</p>
                )}
                {supplyTracked && (
                  <p className={sub}>
                    {counted ? `${counted.quantity} on hand on ${formatDate(counted.date)}` : "Supply not counted yet"}
                    {` · ${m.amountPerDose} a dose`}
                    {m.refillsRemaining != null && ` · ${refillsLabel(m.refillsRemaining)}`}
                  </p>
                )}
                {m.interactions.some((rule) => !clash(rule)) && (
                  <p className={sub}>
                    {m.interactions
                      .filter((rule) => !clash(rule))
                      .map(ruleLabel)
                      .join(" · ")}
                  </p>
                )}
                <GivenToday course={m} today={today} />
                <Footnote notes={m.notes} author={m.author} />
                {(doseWanted || supplyTracked) && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {doseWanted && <MarkGiven petId={petId} medicationId={m.id} drug={m.drug} />}
                    {supplyTracked && (
                      <Button
                        aria-label={`Update ${m.drug} supply`}
                        onClick={() => onEdit({ type: "supply", medication: m })}
                      >
                        <PackagePlus className="size-4" aria-hidden />
                        Update supply
                      </Button>
                    )}
                  </div>
                )}
                <DoseLog course={m} onEdit={onEdit} />
                <SupplyLog course={m} onEdit={onEdit} />
              </Row>
            );
          })}
        </Section>

        <Section title="Conditions" empty="None recorded.">
          {active.map((c) => (
            <Row key={c.id} label={c.title} onEdit={() => onEdit({ type: "condition", record: c })}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium">{c.title}</span>
                <Badge>{CONDITION_KIND_LABEL[c.kind]}</Badge>
              </div>
              <p className={sub}>Since {formatDate(c.date)}</p>
              <Footnote notes={c.notes} author={c.author} />
            </Row>
          ))}
        </Section>

        {(past.length > 0 || resolved.length > 0) && (
          <Section title="History" empty="">
            {[
              ...past.map((m) => {
                // What a finished course came to; nothing is counted for a pet that has passed away.
                const tally =
                  m.endDate &&
                  courseDoses(
                    m,
                    m.doses.map((d) => d.date),
                    m.endDate,
                    deceasedOn,
                  );
                return (
                  <Row key={`m${m.id}`} muted label={m.drug} onEdit={() => onEdit({ type: "medication", record: m })}>
                    <p className="text-sm">
                      {m.drug}
                      {m.dose && ` · ${m.dose}`}
                    </p>
                    <p className="text-xs">
                      Medication · {formatDate(m.startDate)}
                      {m.endDate && ` to ${formatDate(m.endDate)}`}
                      {tally && ` · ${tally.given} of ${tally.expected} doses given`}
                    </p>
                    <DoseLog course={m} onEdit={onEdit} />
                    <SupplyLog course={m} onEdit={onEdit} />
                  </Row>
                );
              }),
              ...resolved.map((c) => (
                <Row key={`c${c.id}`} muted label={c.title} onEdit={() => onEdit({ type: "condition", record: c })}>
                  <p className="text-sm">{c.title}</p>
                  <p className="text-xs">
                    {CONDITION_KIND_LABEL[c.kind]} · {formatDate(c.date)}
                    {c.resolvedOn && ` to ${formatDate(c.resolvedOn)}`}
                  </p>
                </Row>
              )),
            ]}
          </Section>
        )}
      </div>
    </div>
  );
}
