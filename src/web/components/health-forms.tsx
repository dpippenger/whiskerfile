import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import type { ZodType } from "zod";
import type { Condition, Medication, MedicationDose, MedicationSupply, Vaccination } from "../../server/db/schema";
import type { PetHealth } from "../../server/routes/health";
import { isIsoDate, localToday } from "../../shared/dates";
import {
  CONDITION_KIND_LABEL,
  CONDITION_KINDS,
  conditionInput,
  courseDays,
  MAX_HOURS_APART,
  courseEndDate,
  medicationDoseInput,
  medicationInput,
  medicationSupplyInput,
  REPEAT_UNITS,
  SUPPLY_KINDS,
  vaccinationInput,
  VACCINE_SUGGESTIONS,
} from "../../shared/health";
import {
  DOSE_AMOUNT_LABEL,
  doseAmounts,
  doseText,
  DOSE_UNIT_LABEL,
  DOSE_UNITS,
  type DoseUnit,
} from "../../shared/dosing";
import type { DoseConflict } from "../../shared/interactions";
import { api, ApiError, issuesToErrors } from "../lib/api";
import { useFields } from "../lib/use-fields";
import { ConflictList } from "./mark-given";
import { Field, Input, Select, Textarea } from "./ui/field";
import { addUnfinished, FormActions, useRecordsChanged } from "./record-forms";
import { VetPicker } from "./vets";

// A dose is only ever edited here; "Mark as given" and the "Log a dose" panel add one.
type Kind = "vaccinations" | "medications" | "conditions" | "medication-doses" | "medication-supplies";

/**
 * State, validation and saving shared by the health forms. `path` is the
 * API collection; a record being edited is saved in place, otherwise added to
 * the pet, or to `addTo` for a record that belongs to something else.
 */
function useHealthForm<F extends Record<string, string>>(
  petId: number,
  path: Kind,
  schema: ZodType,
  initial: F,
  existingId: number | undefined,
  onDone: () => void,
  /** Fields for something that has already happened, so they can't be in the future. */
  pastOnly: (keyof F & string)[] = [],
  /** The request body for a form whose fields are not all sent as typed. */
  toBody: (form: F) => object = (form) => form,
  addTo = `/pets/${petId}/${path}`,
) {
  const { id, form, setForm, errors, setErrors, field: typedField } = useFields(initial);
  const changed = useRecordsChanged(petId);
  // The interaction rules a refused dose breaks, with the body that was refused: saving that same
  // body again keeps the dose anyway, and any other body is checked afresh.
  const [refused, setRefused] = useState<{ body: string; conflicts: DoseConflict[] } | null>(null);
  const conflicts = refused?.body === JSON.stringify(toBody(form)) ? refused.conflicts : [];
  const save = useMutation({
    mutationFn: ({ body, override }: { body: object; override: boolean }) => {
      if (override) body = { ...body, override };
      return existingId ? api(`/${path}/${existingId}`, { method: "PUT", body }) : api(addTo, { method: "POST", body });
    },
    onSuccess: changed,
    // The warning belongs to the body that was sent, whatever the form reads by the time the answer comes.
    onError: (err, { body }) => {
      if (!(err instanceof ApiError)) return;
      setErrors(err.fields);
      setRefused({ body: JSON.stringify(body), conflicts: err.conflicts });
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/${path}/${existingId}`, { method: "DELETE" }),
    onSuccess: changed,
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const found = issuesToErrors(schema.safeParse(toBody(form)).error?.issues);
    for (const name of pastOnly) if (form[name] && form[name]! > localToday()) found[name] ??= "Can't be in the future";
    addUnfinished(found, e.currentTarget, id);
    setErrors(found);
    if (Object.keys(found).length === 0)
      save.mutate({ body: toBody(form), override: conflicts.length > 0 }, { onSuccess: onDone });
  };
  const field = (name: keyof F & string) => ({
    ...typedField(name),
    ...(pastOnly.includes(name) && { max: localToday() }),
  });
  const actions = (
    <FormActions
      onCancel={onDone}
      saving={save.isPending}
      onDelete={existingId ? () => remove.mutate(undefined, { onSuccess: onDone }) : undefined}
      deleting={remove.isPending}
      error={
        Object.keys(errors).length ? "Check the highlighted fields." : (save.error?.message ?? remove.error?.message)
      }
    />
  );
  return { id, form, setForm, errors, field, submit, actions, conflicts };
}

export function VaccinationForm({
  petId,
  record,
  onDone,
}: {
  petId: number;
  record?: Vaccination;
  onDone: () => void;
}) {
  const { id, form, setForm, errors, field, submit, actions } = useHealthForm(
    petId,
    "vaccinations",
    vaccinationInput,
    {
      vaccine: record?.vaccine ?? "",
      dateGiven: record?.dateGiven ?? localToday(),
      dueDate: record?.dueDate ?? "",
      lot: record?.lot ?? "",
      vetId: record?.vetId ? String(record.vetId) : "",
      notes: record?.notes ?? "",
    },
    record?.id,
    onDone,
    ["dateGiven"],
    (f) => ({ ...f, vetId: f.vetId ? Number(f.vetId) : null }),
  );
  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Vaccine" htmlFor={`${id}-vaccine`} error={errors.vaccine} className="sm:col-span-2">
          <Input {...field("vaccine")} list={`${id}-vaccines`} autoComplete="off" />
          <datalist id={`${id}-vaccines`}>
            {VACCINE_SUGGESTIONS.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </Field>
        <Field label="Date given" htmlFor={`${id}-dateGiven`} error={errors.dateGiven}>
          <Input {...field("dateGiven")} type="date" />
        </Field>
        <Field
          label="Next due"
          htmlFor={`${id}-dueDate`}
          error={errors.dueDate}
          hint="From the certificate or the clinic's reminder."
        >
          <Input {...field("dueDate")} type="date" />
        </Field>
        <Field label="Lot number" htmlFor={`${id}-lot`} error={errors.lot}>
          <Input {...field("lot")} autoComplete="off" className="font-mono" />
        </Field>
        <Field label="Vet" htmlFor={`${id}-vetId`} error={errors.vetId} className="sm:col-span-2">
          <VetPicker
            id={`${id}-vetId`}
            value={form.vetId}
            invalid={!!errors.vetId}
            onChange={(vetId) => setForm((f) => ({ ...f, vetId }))}
          />
        </Field>
      </div>
      <Field label="Notes" htmlFor={`${id}-notes`} error={errors.notes}>
        <Textarea {...field("notes")} rows={3} />
      </Field>
      {actions}
    </form>
  );
}

type Rule = { kind: "none" | "never" | "hours"; hours: string };
const RULE_KIND_LABEL = { none: "No rule", never: "Do not give together", hours: "Keep hours apart" } as const;

export function MedicationForm({
  petId,
  record,
  medications,
  onDone,
}: {
  petId: number;
  record?: Medication;
  /** The pet's medications, to set interaction rules against. */
  medications: PetHealth["medications"];
  onDone: () => void;
}) {
  const existing = medications.find((m) => m.id === record?.id)?.interactions ?? [];
  // A rule can be set against any other medication not yet over, and one already set can always be changed.
  const [today] = useState(localToday);
  const others = medications.filter(
    (m) =>
      m.id !== record?.id &&
      (m.endDate == null || m.endDate >= today || existing.some((rule) => rule.medicationId === m.id)),
  );
  const [rules, setRules] = useState<Record<number, Rule>>(() =>
    Object.fromEntries(
      existing.map((rule): [number, Rule] => [
        rule.medicationId,
        rule.hoursApart == null ? { kind: "never", hours: "" } : { kind: "hours", hours: String(rule.hoursApart) },
      ]),
    ),
  );
  const ruleOf = (medicationId: number): Rule => rules[medicationId] ?? { kind: "none", hours: "" };
  // Only the rules changed here are sent, so a rule someone else set since this page loaded is left alone.
  const [changed, setChanged] = useState<number[]>([]);
  const setRule = (medicationId: number, rule: Partial<Rule>) => {
    setRules((all) => ({ ...all, [medicationId]: { ...ruleOf(medicationId), ...rule } }));
    setChanged((ids) => (ids.includes(medicationId) ? ids : [...ids, medicationId]));
  };
  // In the order shown, so a refused rule's error ("interactions.1.hoursApart") finds its row.
  const ruled = others.filter((m) => changed.includes(m.id));
  const [dosesOnTimeline, setDosesOnTimeline] = useState(record?.dosesOnTimeline ?? false);
  const { id, form, setForm, errors, field, submit, actions } = useHealthForm(
    petId,
    "medications",
    // One added before units were kept can be edited without choosing one.
    record && !record.doseUnit ? medicationInput : measuredMedication,
    {
      drug: record?.drug ?? "",
      dose: record?.dose ?? "",
      doseUnit: record?.doseUnit ?? ("" as DoseUnit | ""),
      frequency: record?.frequency ?? "",
      startDate: record?.startDate ?? localToday(),
      endDate: record?.endDate ?? "",
      reason: record?.reason ?? "",
      notes: record?.notes ?? "",
      repeatEvery: record?.repeatEvery ? String(record.repeatEvery) : "",
      repeatUnit: record?.repeatUnit ?? "month",
      dosesPerDay: record?.dosesPerDay ? String(record.dosesPerDay) : "",
      amountPerDose: record?.amountPerDose != null ? String(record.amountPerDose) : "",
      refillsRemaining: record?.refillsRemaining != null ? String(record.refillsRemaining) : "",
      supplyWarnDays: record?.supplyWarnDays != null ? String(record.supplyWarnDays) : "",
      supplyWarnDoses: record?.supplyWarnDoses != null ? String(record.supplyWarnDoses) : "",
      given: (record?.asNeeded
        ? "asNeeded"
        : record?.repeatEvery
          ? "interval"
          : record?.dosesPerDay
            ? "daily"
            : "") as Given,
      quantityOnHand: "",
    },
    record?.id,
    onDone,
    [],
    // Only the fields of the way it is given are sent, so a schedule typed and then switched away from is
    // dropped. No number means the medication doesn't repeat, whatever the unit reads.
    ({
      doseUnit,
      repeatEvery,
      repeatUnit,
      dosesPerDay,
      amountPerDose,
      refillsRemaining,
      supplyWarnDays,
      supplyWarnDoses,
      given,
      quantityOnHand,
      ...f
    }) => ({
      ...f,
      doseUnit: doseUnit || null,
      repeatEvery: given === "interval" ? optionalNumber(repeatEvery) : null,
      repeatUnit: given === "interval" && repeatEvery.trim() ? repeatUnit : null,
      dosesPerDay: given === "daily" ? optionalNumber(dosesPerDay) : null,
      asNeeded: given === "asNeeded",
      amountPerDose: optionalNumber(amountPerDose),
      refillsRemaining: optionalNumber(refillsRemaining),
      supplyWarnDays: given === "daily" ? optionalNumber(supplyWarnDays) : null,
      supplyWarnDoses: given === "asNeeded" ? optionalNumber(supplyWarnDoses) : null,
      // What is on hand is counted today, and only as the medication is added.
      ...(!record &&
        counted(given) &&
        quantityOnHand.trim() && { supply: { date: localToday(), quantity: Number(quantityOnHand) } }),
      dosesOnTimeline,
      interactions: ruled.map((m) => {
        const { kind, hours } = ruleOf(m.id);
        if (kind !== "hours") return { medicationId: m.id, hoursApart: null, remove: kind === "none" };
        // Hours left empty are not a number, so the rule is refused instead of read as "never".
        return { medicationId: m.id, hoursApart: hours.trim() ? Number(hours) : NaN };
      }),
    }),
  );
  // The length is only another way to type the stop date: it is read from the two dates and never saved.
  // A length that isn't a number of days is kept as typed and refused, leaving the stop date alone.
  const [badLength, setBadLength] = useState<string | null>(null);
  const length =
    badLength ??
    (isIsoDate(form.startDate) && isIsoDate(form.endDate) && form.endDate >= form.startDate
      ? String(courseDays(form.startDate, form.endDate))
      : "");
  const setLength = (value: string) => {
    const days = Number(value);
    const valid = isIsoDate(form.startDate) && Number.isInteger(days) && days >= 1 && days <= MAX_COURSE_DAYS;
    setBadLength(value.trim() === "" || valid ? null : value);
    if (value.trim() === "" || valid)
      setForm((f) => ({ ...f, endDate: valid ? courseEndDate(f.startDate, days) : "" }));
  };
  return (
    <form
      onSubmit={(e) => {
        if (badLength === null) submit(e);
        else e.preventDefault();
      }}
      noValidate
      className="space-y-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Medication" htmlFor={`${id}-drug`} error={errors.drug} className="sm:col-span-2">
          <Input {...field("drug")} autoComplete="off" />
        </Field>
        <Field label="Measured in" htmlFor={`${id}-doseUnit`} error={errors.doseUnit}>
          <Select
            {...field("doseUnit")}
            // An amount in one unit means nothing in another; one entered before units were kept stays.
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                doseUnit: e.target.value as DoseUnit | "",
                amountPerDose: f.doseUnit ? "" : f.amountPerDose,
              }))
            }
          >
            <option value="">{record && !record.doseUnit ? "Not set" : "Choose one"}</option>
            {DOSE_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {DOSE_UNIT_LABEL[unit]}
              </option>
            ))}
          </Select>
        </Field>
        <UsualDose
          key={form.doseUnit}
          id={id}
          unit={form.doseUnit || null}
          input={field("amountPerDose")}
          error={errors.amountPerDose}
          onPick={(amount) => setForm((f) => ({ ...f, amountPerDose: amount }))}
        />
        <Field
          label="Strength on the label"
          htmlFor={`${id}-dose`}
          error={errors.dose}
          hint={form.doseUnit === "other" ? "Or the dose in words, e.g. one sachet" : "As printed, e.g. 2.5 mg"}
        >
          <Input {...field("dose")} autoComplete="off" />
        </Field>
        <Field label="How often" htmlFor={`${id}-frequency`} error={errors.frequency} hint="e.g. twice daily">
          <Input {...field("frequency")} autoComplete="off" />
        </Field>
        <Field label="Started" htmlFor={`${id}-startDate`} error={errors.startDate}>
          <Input {...field("startDate")} type="date" />
        </Field>
        <Field label="Stopped" htmlFor={`${id}-endDate`} error={errors.endDate} hint="Leave empty while ongoing.">
          <Input {...field("endDate")} type="date" />
        </Field>
        <Field
          label="Course length"
          htmlFor={`${id}-length`}
          error={badLength === null ? errors.length : `Use a whole number of days from 1 to ${MAX_COURSE_DAYS}`}
          hint="In days, counting the first. Sets the stop date."
        >
          <Input
            id={`${id}-length`}
            value={length}
            invalid={badLength !== null || !!errors.length}
            onChange={(e) => setLength(e.target.value)}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_COURSE_DAYS}
          />
        </Field>
        <Field
          label="How it is given"
          htmlFor={`${id}-given`}
          error={errors.asNeeded}
          hint={GIVEN_HINT[form.given]}
          className="sm:col-span-2"
        >
          <Select {...field("given")}>
            {GIVEN.map((given) => (
              <option key={given} value={given}>
                {GIVEN_LABEL[given]}
              </option>
            ))}
          </Select>
        </Field>
        {form.given === "daily" && (
          <Field
            label="Doses per day"
            htmlFor={`${id}-dosesPerDay`}
            error={errors.dosesPerDay}
            hint="From the vet or the label."
          >
            <Input {...field("dosesPerDay")} type="number" inputMode="numeric" min={1} max={24} />
          </Field>
        )}
        {form.given === "interval" && (
          <Field
            label="Repeats every"
            htmlFor={`${id}-repeatEvery`}
            error={errors.repeatEvery}
            hint="The interval from the vet or the label."
            className="sm:col-span-2"
          >
            <div className="flex gap-2">
              <Input {...field("repeatEvery")} type="number" inputMode="numeric" min={1} max={999} className="w-24" />
              <Select {...field("repeatUnit")} invalid={false} aria-label="Interval unit" className="flex-1">
                {REPEAT_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {UNIT_LABEL[unit]}
                  </option>
                ))}
              </Select>
            </div>
          </Field>
        )}
        {!record && counted(form.given) && (
          <Field
            label="Quantity on hand"
            htmlFor={`${id}-quantityOnHand`}
            // The schema names it by its place in the body; a number left unfinished, by the field.
            error={errors["supply.quantity"] ?? errors.quantityOnHand}
            hint="Everything you have today, in the units of the usual dose. Leave empty if you don't keep count."
          >
            <Input
              {...field("quantityOnHand")}
              invalid={!!(errors["supply.quantity"] ?? errors.quantityOnHand)}
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
            />
          </Field>
        )}
        <Field
          label="Refills remaining"
          htmlFor={`${id}-refillsRemaining`}
          error={errors.refillsRemaining}
          hint="As on the prescription. Leave empty if you don't keep count."
        >
          <Input {...field("refillsRemaining")} type="number" inputMode="numeric" min={0} max={99} />
        </Field>
        {form.given === "daily" && (
          <Field
            label="Warn when supply is under"
            htmlFor={`${id}-supplyWarnDays`}
            error={errors.supplyWarnDays}
            hint="In days. Leave empty for no warning."
          >
            <Input {...field("supplyWarnDays")} type="number" inputMode="numeric" min={1} max={365} className="w-24" />
          </Field>
        )}
        {form.given === "asNeeded" && (
          <Field
            label="Warn when supply is under"
            htmlFor={`${id}-supplyWarnDoses`}
            error={errors.supplyWarnDoses}
            hint="In doses left. Leave empty for no warning."
          >
            <Input
              {...field("supplyWarnDoses")}
              type="number"
              inputMode="numeric"
              min={1}
              max={9999}
              className="w-24"
            />
          </Field>
        )}
        <Field label="Reason" htmlFor={`${id}-reason`} error={errors.reason} className="sm:col-span-2">
          <Input {...field("reason")} autoComplete="off" />
        </Field>
        <div className="sm:col-span-2">
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={dosesOnTimeline}
              onChange={(e) => setDosesOnTimeline(e.target.checked)}
            />
            Show doses given on the timeline
          </label>
          <p className="text-xs text-muted-foreground">
            For a treatment given now and then, such as a flea treatment. Every dose is on the Health tab and the
            Calendar either way.
          </p>
        </div>
      </div>
      {others.length > 0 && (
        <fieldset className="space-y-3">
          <legend className="text-xs font-medium text-foreground-secondary">Interactions with other medications</legend>
          <p className="text-xs text-muted-foreground">
            From the vet or the label. Logging a dose against a rule shows a warning first.
          </p>
          {errors.interactions && <p className="text-xs text-danger">{errors.interactions}</p>}
          {others.map((m) => {
            const rule = ruleOf(m.id);
            const error = errors[`interactions.${ruled.indexOf(m)}.hoursApart`];
            return (
              <Field key={m.id} label={m.drug} htmlFor={`${id}-rule-${m.id}`} error={error}>
                <div className="flex gap-2">
                  <Select
                    id={`${id}-rule-${m.id}`}
                    value={rule.kind}
                    onChange={(e) => setRule(m.id, { kind: e.target.value as Rule["kind"] })}
                    className="flex-1"
                  >
                    {(["none", "never", "hours"] as const).map((kind) => (
                      <option key={kind} value={kind}>
                        {RULE_KIND_LABEL[kind]}
                      </option>
                    ))}
                  </Select>
                  {rule.kind === "hours" && (
                    <Input
                      aria-label={`Hours apart from ${m.drug}`}
                      value={rule.hours}
                      invalid={!!error}
                      onChange={(e) => setRule(m.id, { hours: e.target.value })}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={MAX_HOURS_APART}
                      className="w-24"
                    />
                  )}
                </div>
              </Field>
            );
          })}
        </fieldset>
      )}
      <Field label="Notes" htmlFor={`${id}-notes`} error={errors.notes}>
        <Textarea {...field("notes")} rows={3} />
      </Field>
      {actions}
    </form>
  );
}

/** The ways a medication is given; the first keeps no schedule, as every medication did before the others. */
const GIVEN = ["", "daily", "interval", "asNeeded"] as const;
type Given = (typeof GIVEN)[number];
const GIVEN_LABEL: Record<Given, string> = {
  "": "No schedule kept",
  daily: "Every day",
  interval: "On an interval",
  asNeeded: "As needed",
};
const GIVEN_HINT: Record<Given, string> = {
  "": "Doses can still be logged; none is due and the supply is not counted.",
  daily: "Each day's doses are ticked off and, with the usual dose, the supply is counted by the day.",
  interval: "For a dose every so many days, weeks or months, such as a flea or worming treatment.",
  asNeeded: "No dose is ever due. The supply is counted down by the usual dose for each dose logged.",
};
/** Whether a supply is counted for a medication given this way. */
const counted = (given: Given) => given === "daily" || given === "asNeeded";

/** A new medication says what its doses are measured in, so logging one can offer amounts. */
const measuredMedication = medicationInput.refine((m) => m.doseUnit != null, {
  path: ["doseUnit"],
  message: "Choose how a dose is measured",
});

/**
 * The usual dose: picked from the amounts its unit divides into, or typed.
 * Mounted afresh for each unit. A unit with no amounts to offer is typed.
 */
function UsualDose({
  id,
  unit,
  input,
  error,
  onPick,
}: {
  id: string;
  unit: DoseUnit | null;
  input: { id: string; value: string; invalid: boolean; onChange: (e: { target: { value: string } }) => void };
  error?: string;
  onPick: (amount: string) => void;
}) {
  const measured = unit && unit !== "other" ? unit : null;
  const amounts = unit ? doseAmounts(unit) : [];
  const [typing, setTyping] = useState(!measured || (input.value !== "" && !amounts.includes(Number(input.value))));
  const hint = "Offered first when you log a dose, where you can change it.";
  const typed = <Input {...input} type="number" inputMode="decimal" min={0} step="any" />;
  if (!measured) {
    return (
      <Field label="Usual dose" htmlFor={input.id} error={error} hint="As a number, e.g. 0.5, to estimate the supply.">
        {typed}
      </Field>
    );
  }
  return (
    <Field label="Usual dose" htmlFor={`${id}-usual`} error={typing ? undefined : error} hint={hint}>
      <Select
        id={`${id}-usual`}
        value={typing ? "other" : input.value}
        onChange={(e) => {
          setTyping(e.target.value === "other");
          onPick(e.target.value === "other" ? "" : e.target.value);
        }}
      >
        <option value="">Not set</option>
        {amounts.map((amount) => (
          <option key={amount} value={amount}>
            {doseText(amount, measured)}
          </option>
        ))}
        <option value="other">Another amount…</option>
      </Select>
      {typing && (
        <Field label={DOSE_AMOUNT_LABEL[measured]} htmlFor={input.id} error={error}>
          {typed}
        </Field>
      )}
    </Field>
  );
}

const UNIT_LABEL = { day: "days", week: "weeks", month: "months" } as const;
/** A number field as typed: empty is nothing entered. */
const optionalNumber = (value: string) => (value.trim() ? Number(value) : null);
/** The longest course the length field counts out; a longer one is typed as a stop date. */
const MAX_COURSE_DAYS = 9999;

/** Corrects or removes one logged dose of a medication. */
export function DoseForm({ petId, record, onDone }: { petId: number; record: MedicationDose; onDone: () => void }) {
  const { id, errors, field, submit, actions, conflicts } = useHealthForm(
    petId,
    "medication-doses",
    medicationDoseInput,
    { date: record.date, time: record.time ?? "", dose: record.dose ?? "", notes: record.notes ?? "" },
    record.id,
    onDone,
    ["date"],
  );
  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date given" htmlFor={`${id}-date`} error={errors.date}>
          <Input {...field("date")} type="date" />
        </Field>
        <Field label="Time given" htmlFor={`${id}-time`} error={errors.time}>
          <Input {...field("time")} type="time" />
        </Field>
        <Field label="Dose" htmlFor={`${id}-dose`} error={errors.dose} className="sm:col-span-2">
          <Input {...field("dose")} autoComplete="off" />
        </Field>
      </div>
      <Field label="Notes" htmlFor={`${id}-notes`} error={errors.notes}>
        <Textarea {...field("notes")} rows={3} />
      </Field>
      {conflicts.length > 0 && (
        <div role="alert" className="space-y-1 rounded-lg border border-warning/40 p-3">
          <ConflictList conflicts={conflicts} />
          <p className="text-xs text-muted-foreground">Save again to keep the dose as it is.</p>
        </div>
      )}
      {actions}
    </form>
  );
}

const SUPPLY_KIND_LABEL = { refill: "Refill", count: "Count of what is left" } as const;

/** Records a refill or a count of a medication's supply, or corrects or removes one. */
export function SupplyForm({
  petId,
  medicationId,
  record,
  expected,
  onDone,
}: {
  petId: number;
  medicationId: number;
  record?: MedicationSupply;
  /** What should be on hand today by the last entry, for a new count to be checked against. */
  expected?: number | null | undefined;
  onDone: () => void;
}) {
  const { id, form, errors, field, submit, actions } = useHealthForm(
    petId,
    "medication-supplies",
    medicationSupplyInput,
    {
      kind: record?.kind ?? "refill",
      date: record?.date ?? localToday(),
      quantity: record ? String(record.quantity) : "",
    },
    record?.id,
    onDone,
    ["date"],
    ({ quantity, ...f }) => ({ ...f, quantity: optionalNumber(quantity) }),
    `/medications/${medicationId}/supplies`,
  );
  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Entry"
          htmlFor={`${id}-kind`}
          // Only a new refill is taken off; correcting an entry leaves the refills as they are.
          hint={record ? undefined : "A refill takes one off the refills remaining."}
          className="sm:col-span-2"
        >
          <Select {...field("kind")}>
            {SUPPLY_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {SUPPLY_KIND_LABEL[kind]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Quantity on hand"
          htmlFor={`${id}-quantity`}
          error={errors.quantity}
          hint={
            // A count that differs from what the last entry leaves is the correction: it is counted from afresh.
            !record && expected != null && form.kind === "count"
              ? `About ${expected} should be left by the last entry. Enter what you count, in the units of the usual dose: it is counted from in its place.`
              : "Everything you have, in the units of the usual dose."
          }
        >
          <Input {...field("quantity")} type="number" inputMode="decimal" min={0} step="any" />
        </Field>
        <Field label="Date" htmlFor={`${id}-date`} error={errors.date}>
          <Input {...field("date")} type="date" />
        </Field>
      </div>
      {actions}
    </form>
  );
}

export function ConditionForm({ petId, record, onDone }: { petId: number; record?: Condition; onDone: () => void }) {
  const { id, errors, field, submit, actions } = useHealthForm(
    petId,
    "conditions",
    conditionInput,
    {
      kind: record?.kind ?? "diagnosis",
      title: record?.title ?? "",
      date: record?.date ?? localToday(),
      resolvedOn: record?.resolvedOn ?? "",
      notes: record?.notes ?? "",
    },
    record?.id,
    onDone,
    ["date", "resolvedOn"],
  );
  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type" htmlFor={`${id}-kind`}>
          <Select {...field("kind")}>
            {CONDITION_KINDS.map((k) => (
              <option key={k} value={k}>
                {CONDITION_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date" htmlFor={`${id}-date`} error={errors.date}>
          <Input {...field("date")} type="date" />
        </Field>
        <Field label="What" htmlFor={`${id}-title`} error={errors.title} className="sm:col-span-2">
          <Input {...field("title")} autoComplete="off" placeholder="Chronic kidney disease, chicken allergy…" />
        </Field>
        <Field
          label="Resolved"
          htmlFor={`${id}-resolvedOn`}
          error={errors.resolvedOn}
          hint="Leave empty while it's ongoing."
        >
          <Input {...field("resolvedOn")} type="date" />
        </Field>
      </div>
      <Field label="Notes" htmlFor={`${id}-notes`} error={errors.notes}>
        <Textarea {...field("notes")} rows={3} />
      </Field>
      {actions}
    </form>
  );
}
