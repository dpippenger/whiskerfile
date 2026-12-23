import { Check } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import type { PetHealth } from "../../server/routes/health";
import { addDays, formatDate, formatTime, localTime, localToday } from "../../shared/dates";
import { DOSE_AMOUNT_LABEL, doseAmounts, doseText, usualDose } from "../../shared/dosing";
import { isCurrentMedication } from "../../shared/health";
import { doseWhen } from "../../shared/interactions";
import { useHealth, usePets } from "../lib/queries";
import { useLocalToday } from "../lib/today";
import { useFields } from "../lib/use-fields";
import { ConflictList, useLogDose } from "./mark-given";
import { addUnfinished } from "./record-forms";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Field, Input, Select } from "./ui/field";

type Course = PetHealth["medications"][number];

/** The times offered besides now, in minutes ago. */
const AGO = [
  [15, "15 minutes ago"],
  [30, "30 minutes ago"],
  [60, "1 hour ago"],
  [120, "2 hours ago"],
  [240, "4 hours ago"],
] as const;

/** The date and clock time some minutes before now. */
function minutesAgo(minutes: number) {
  const then = new Date(Date.now() - minutes * 60_000);
  return { date: localToday(then), time: localTime(then) };
}

/** Which day a dose was given, when it wasn't today. */
const dayLabel = (day: string, today: string) =>
  day === today ? null : day === addDays(today, -1) ? "Yesterday" : formatDate(day);

/** The unit a medication's doses are counted in, or null when they are only described. */
const unitOf = (course: Course) => (course.doseUnit && course.doseUnit !== "other" ? course.doseUnit : null);

/**
 * The amounts to offer for a medication: the steps of its unit, then others
 * given before. One with no unit has the label's words in place of the steps.
 */
function knownDoses(course: Course): string[] {
  const unit = unitOf(course);
  const steps = unit ? doseAmounts(unit, course.amountPerDose).map((n) => doseText(n, unit)) : [course.dose];
  // A measured medication's strength, logged as its dose before it had a unit, is not an amount to give.
  const before = [...new Set(course.doses.map((d) => d.dose))].filter((d) => !unit || d !== course.dose).slice(0, 5);
  return [...new Set([...steps, ...before])].filter((d) => d != null);
}

const EMPTY = { dose: "", when: "now", date: "", time: "", amount: "" };

/** Picks the medication, dose and time for one pet, and logs it. */
function DoseFields({ petId, name, onDone }: { petId: number; name: string; onDone: () => void }) {
  const health = useHealth(petId);
  const today = useLocalToday();
  const { log, conflicts, clear } = useLogDose(petId);
  const { id, form, setForm, errors, setErrors, field } = useFields(EMPTY);
  // Null until something is picked, so a pet's only medication can be picked for it.
  const [picked, setPicked] = useState<string | null>(null);
  const [logged, setLogged] = useState<string | null>(null);

  if (health.error) return <p className="text-danger">{health.error.message}</p>;
  if (!health.data) return null;
  const courses = health.data.medications.toSorted((a, b) => a.drug.localeCompare(b.drug));
  if (courses.length === 0) {
    return (
      <p className="text-muted-foreground">
        {name} has no medications yet. Add one with <b className="font-medium text-foreground">Add record</b> on{" "}
        <Link href={`/pets/${petId}/health`} onClick={onDone} className="text-primary hover:underline">
          {name}'s page
        </Link>{" "}
        first.
      </p>
    );
  }
  const current = courses.filter((c) => isCurrentMedication(c, today));
  const others = courses.filter((c) => !current.includes(c));
  const drugId = picked ?? (current.length === 1 ? String(current[0]!.id) : "");
  const course = courses.find((c) => String(c.id) === drugId);
  const known = course ? knownDoses(course) : [];
  const unit = course ? unitOf(course) : null;
  const usual = course ? usualDose(course) : null;
  // Until one is picked: the usual dose. A unit's steps are no reason to assume its smallest, so without a usual
  // dose one has to be chosen; a medication with no unit starts on what was given last, or on typing it.
  const dose = form.dose || (usual ? `=${usual}` : unit ? "" : known.length > 0 ? `=${known[0]}` : "other");

  // A day back rather than since midnight, so late in the evening's dose still shows just after it.
  const dayAgo = minutesAgo(24 * 60);
  const recent = courses
    .flatMap((c) => c.doses.map((d) => ({ ...d, drug: c.drug })))
    .filter(
      (d) =>
        d.date === today ||
        // By date and time together: the night after the clocks go forward, a day back is two dates ago.
        (d.time != null && (d.date > dayAgo.date || (d.date === dayAgo.date && d.time >= dayAgo.time))),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? "").localeCompare(a.time ?? "") || b.id - a.id);
  const allGiven =
    course?.dosesPerDay != null && course.doses.filter((d) => d.date === today).length >= course.dosesPerDay;

  // A warning is about the dose that was sent; any change makes it another dose.
  const change = (values: Partial<typeof EMPTY>) => {
    clear();
    setErrors({});
    setLogged(null);
    setForm((f) => ({ ...f, ...values }));
  };
  const give = (formElement: HTMLFormElement | null, override: boolean) => {
    const found: Record<string, string> = {};
    if (!course) found.drug = "Choose a medication";
    else if (!dose) found.dose = "Choose the dose";
    const typed = Number(form.amount);
    if (unit && dose === "other" && !(typed >= 0.001 && typed <= 10_000)) found.amount = "Enter a number above 0";
    let at = { date: form.date, time: form.time };
    if (form.when === "other") {
      if (!form.date) found.date = "Enter the date";
      else if (form.date > localToday()) found.date = "Can't be in the future";
      if (!form.time) found.time = "Enter the time";
      if (formElement) addUnfinished(found, formElement, id);
    } else {
      // Counted back from the press, however long the panel has been open.
      at = minutesAgo(form.when === "now" ? 0 : Number(form.when));
    }
    setErrors(found);
    if (!course || Object.keys(found).length > 0) return;
    const amount = dose !== "other" ? dose.slice(1) : unit ? doseText(typed, unit) : form.amount.trim() || null;
    setLogged(null);
    log.mutate(
      { medicationId: course.id, ...at, dose: amount, override },
      {
        onSuccess: () => {
          setLogged(`${[course.drug, amount].filter(Boolean).join(", ")} · ${doseWhen(at)}`);
          // The next dose is picked afresh, so a second press can't log this one twice.
          setPicked("");
          setForm(EMPTY);
        },
      },
    );
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    give(e.currentTarget, false);
  };
  const option = (c: Course) => (
    <option key={c.id} value={c.id}>
      {c.drug}
    </option>
  );

  return (
    <>
      <form onSubmit={submit} noValidate>
        <fieldset disabled={log.isPending} className="space-y-4">
          <Field label="Medication" htmlFor={`${id}-drug`} error={errors.drug}>
            <Select
              id={`${id}-drug`}
              value={drugId}
              invalid={!!errors.drug}
              onChange={(e) => {
                setPicked(e.target.value);
                change({ dose: "", amount: "" });
              }}
            >
              <option value="">Choose a medication</option>
              {others.length === 0 ? (
                current.map(option)
              ) : (
                <>
                  {current.length > 0 && <optgroup label="Being given">{current.map(option)}</optgroup>}
                  <optgroup label="Not being given now">{others.map(option)}</optgroup>
                </>
              )}
            </Select>
          </Field>
          {allGiven && (
            <p className="text-xs text-warning">
              Today's {course.dosesPerDay === 1 ? "dose is" : `${course.dosesPerDay} doses are`} already logged.
            </p>
          )}
          {course && (
            <Field
              label="Dose"
              htmlFor={`${id}-dose`}
              error={errors.dose}
              hint={unit && course.dose ? `Label: ${course.dose}` : undefined}
            >
              <Select
                id={`${id}-dose`}
                value={dose}
                invalid={!!errors.dose}
                onChange={(e) => change({ dose: e.target.value })}
              >
                {!usual && unit && <option value="">Choose the dose</option>}
                {known.map((d) => (
                  // Marked, so that a dose picked by name can't be taken for one of the other choices.
                  <option key={d} value={`=${d}`}>
                    {d === usual ? `${d} (usual)` : d}
                  </option>
                ))}
                <option value="other">Another amount…</option>
              </Select>
            </Field>
          )}
          {course && dose === "other" && (
            <Field
              label={unit ? DOSE_AMOUNT_LABEL[unit] : "Amount given"}
              htmlFor={`${id}-amount`}
              error={errors.amount}
              hint={unit ? undefined : "Such as one sachet. Can be left empty."}
            >
              <Input
                id={`${id}-amount`}
                value={form.amount}
                invalid={!!errors.amount}
                onChange={(e) => change({ amount: e.target.value })}
                {...(unit
                  ? { type: "number", inputMode: "decimal", min: 0, step: "any" }
                  : { maxLength: 60, autoComplete: "off" })}
              />
            </Field>
          )}
          <Field label="Time" htmlFor={`${id}-when`}>
            <Select
              id={`${id}-when`}
              value={form.when}
              onChange={(e) => change({ when: e.target.value, date: localToday(), time: localTime() })}
            >
              <option value="now">Now</option>
              {AGO.map(([minutes, label]) => (
                <option key={minutes} value={minutes}>
                  {label}
                </option>
              ))}
              <option value="other">Another time…</option>
            </Select>
          </Field>
          {form.when === "other" && (
            <div className="grid grid-cols-2 gap-4">
              <Field label="Date given" htmlFor={`${id}-date`} error={errors.date}>
                <Input
                  {...field("date")}
                  type="date"
                  max={localToday()}
                  onChange={(e) => change({ date: e.target.value })}
                />
              </Field>
              <Field label="Time given" htmlFor={`${id}-time`} error={errors.time}>
                <Input {...field("time")} type="time" onChange={(e) => change({ time: e.target.value })} />
              </Field>
            </div>
          )}
          {conflicts.length > 0 ? (
            <div role="alert" className="space-y-2 rounded-lg border border-warning/40 p-3">
              <p className="text-sm font-medium">{course?.drug} was not logged</p>
              <ConflictList conflicts={conflicts} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={(e) => give(e.currentTarget.form, true)}>
                  <Check className="size-4" aria-hidden />
                  Give anyway
                </Button>
                <Button type="button" onClick={clear}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button type="submit" variant="primary" className="w-full">
              <Check className="size-4" aria-hidden />
              Log dose
            </Button>
          )}
          {log.error && conflicts.length === 0 && (
            <p role="alert" className="text-xs text-danger">
              {log.error.message}
            </p>
          )}
        </fieldset>
      </form>
      <p role="status" className="text-sm text-success empty:hidden">
        {logged && `Logged ${logged}`}
      </p>
      <section className="space-y-2 border-t border-border pt-4">
        <h3 className="text-xs font-medium text-foreground-secondary">Given to {name} in the last 24 hours</h3>
        {recent.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing logged yet.</p>
        ) : (
          <ul aria-label={`Given to ${name} in the last 24 hours`} className="space-y-2">
            {recent.map((d) => (
              <li key={d.id} className="flex items-baseline justify-between gap-3">
                <span>
                  {d.drug}
                  {d.dose && <span className="text-muted-foreground"> · {d.dose}</span>}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {[dayLabel(d.date, today), d.time && formatTime(d.time), d.author].filter(Boolean).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/** Starts on the pet whose page is open, or the only pet there is; otherwise one is picked. */
function DosePicker({ onDone }: { onDone: () => void }) {
  const pets = usePets();
  const [location] = useLocation();
  const [picked, setPicked] = useState<string | null>(null);
  if (pets.error) return <p className="text-danger">{pets.error.message}</p>;
  if (!pets.data) return null;
  const living = pets.data.filter((p) => !p.deceasedOn);
  if (living.length === 0) return <p className="text-muted-foreground">Add a pet first.</p>;
  const onPage = /^\/pets\/(\d+)(\/|$)/.exec(location)?.[1];
  const petId = picked ?? (living.length === 1 ? String(living[0]!.id) : (onPage ?? ""));
  const pet = living.find((p) => String(p.id) === petId);
  return (
    <div className="space-y-4">
      <Field label="Pet" htmlFor="dose-pet">
        <Select id="dose-pet" value={pet ? petId : ""} onChange={(e) => setPicked(e.target.value)}>
          <option value="">Choose a pet</option>
          {living.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      {/* Keyed, so nothing picked for one pet is carried over to another. */}
      {pet && <DoseFields key={pet.id} petId={pet.id} name={pet.name} onDone={onDone} />}
    </div>
  );
}

/**
 * A side panel, opened from any screen, that notes a dose just given: which
 * pet, which of its medications, how much and when. It stays open, so several
 * can be logged in a row, and shows what the pet was given in the last day.
 */
export function DosePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Log a dose" side dismissible>
      <DosePicker onDone={onClose} />
    </Dialog>
  );
}
