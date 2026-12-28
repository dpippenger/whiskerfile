import { CalendarClock, Check, ChevronLeft, ChevronRight, Pill, Plus, Syringe, TriangleAlert } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "wouter";
import {
  calendarEvents,
  givenDoses,
  type CalendarAppointment,
  type CalendarEvent,
  type CalendarPet,
  type GivenDoses,
} from "../../shared/calendar";
import {
  addDays,
  addMonths,
  formatDate,
  formatTime,
  isIsoDate,
  isIsoMonth,
  monthOf,
  monthWeeks,
} from "../../shared/dates";
import { ENTRY_KIND_LABEL } from "../../shared/records";
import { AppointmentForm } from "../components/appointment-form";
import { Page } from "../components/page";
import { EntryForm } from "../components/record-forms";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Dialog } from "../components/ui/dialog";
import { Select } from "../components/ui/field";
import { useCalendar, useCalendarDoses } from "../lib/queries";
import { useLocalToday } from "../lib/today";
import { useUnits } from "../lib/units";
import { cn } from "../lib/utils";

const ICON = { vaccine: Syringe, medication: Pill, dose: Pill, supply: Pill, appointment: CalendarClock };

/** The first day of the week where the reader lives (0 is Sunday); Monday when the browser doesn't say. */
function weekStart(): number {
  type WeekInfo = { firstDay?: number };
  const locale: { getWeekInfo?: () => WeekInfo; weekInfo?: WeekInfo } & Intl.Locale = new Intl.Locale(
    new Intl.DateTimeFormat().resolvedOptions().locale,
  );
  // 1 (Monday) to 7 (Sunday).
  return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1) % 7;
}

type Open = (appointment: CalendarAppointment) => void;

/** What opens an event's record: an appointment's form here, anything else on the pet's Health tab. */
function EventLink({
  event,
  onOpen,
  className,
  children,
}: {
  event: CalendarEvent;
  onOpen: Open;
  className: string;
  children: ReactNode;
}) {
  return event.kind === "appointment" ? (
    <button type="button" onClick={() => onOpen(event.appointment)} className={className}>
      {children}
    </button>
  ) : (
    <Link href={`/pets/${event.pet.id}/health`} className={className}>
      {children}
    </Link>
  );
}

function PetDot({ pet }: { pet: CalendarPet }) {
  return <span className="size-2 shrink-0 rounded-full" style={{ background: pet.chartColor }} aria-hidden />;
}

/** A full-width row, for the agenda and the overdue list (which shows each event's date). */
function EventRow({
  event,
  showDate = false,
  showTime = true,
  onOpen,
}: {
  event: CalendarEvent;
  showDate?: boolean;
  /** Off where the row sits beside its time already. */
  showTime?: boolean;
  onOpen: Open;
}) {
  const Icon = ICON[event.kind];
  return (
    <EventLink
      event={event}
      onOpen={onOpen}
      className="flex min-h-14 w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-white/5"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate font-medium", event.status === "past" && "text-muted-foreground")}>
          {event.title}
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <PetDot pet={event.pet} />
          <span className="truncate">{event.pet.name}</span>
          {showDate && <span className="shrink-0 tabular-nums">· {formatDate(event.date)}</span>}
          {showTime && event.time && <span className="shrink-0 tabular-nums">· {formatTime(event.time)}</span>}
        </span>
      </span>
      {event.status === "overdue" && (
        <Badge tone="danger" className="shrink-0">
          {event.kind === "appointment" ? "Not recorded" : event.kind === "supply" ? "Ran out" : "Overdue"}
        </Badge>
      )}
      {event.status === "today" && (
        <Badge tone="info" className="shrink-0">
          Today
        </Badge>
      )}
    </EventLink>
  );
}

/** One line in a day's cell of the month grid. */
function EventChip({ event, onOpen }: { event: CalendarEvent; onOpen: Open }) {
  return (
    <EventLink
      event={event}
      onOpen={onOpen}
      className={cn(
        "flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs transition hover:bg-white/10",
        event.status === "overdue" && "bg-danger/10 text-danger",
        event.status === "past" && "text-muted-foreground",
        (event.status === "today" || event.status === "upcoming") && "bg-white/5",
      )}
    >
      <PetDot pet={event.pet} />
      <span className="sr-only">{event.pet.name}:</span>
      {event.time && <span className="shrink-0 text-muted-foreground tabular-nums">{formatTime(event.time)}</span>}
      <span className="truncate" title={`${event.pet.name} · ${event.title}`}>
        {event.title}
      </span>
    </EventLink>
  );
}

/** "8:05 AM (1/2 pill), 7:30 PM": each dose's time and amount, as far as they were kept. */
const givenDetail = (given: GivenDoses) =>
  given.doses
    .map(({ time, dose }) => (time ? formatTime(time) + (dose ? ` (${dose})` : "") : dose))
    .filter(Boolean)
    .join(", ");

/** "Methimazole given", with "×2" for more than one dose that day. */
const givenTitle = ({ drug, doses }: GivenDoses) => `${drug} given${doses.length > 1 ? ` ×${doses.length}` : ""}`;

/** Doses given, in the agenda (a medication's of the day) or the day view (each one): done, so quieter than what is due. */
function GivenRow({ pet, title, detail }: { pet: CalendarPet; title: string; detail: string | null }) {
  return (
    <Link
      href={`/pets/${pet.id}/health`}
      className="flex min-h-14 w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-white/5"
    >
      <Check className="size-4 shrink-0 text-success" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-foreground-secondary">{title}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <PetDot pet={pet} />
          <span className="shrink-0">{pet.name}</span>
          {detail && <span className="truncate tabular-nums">· {detail}</span>}
        </span>
      </span>
    </Link>
  );
}

/** The same in a day's cell of the month grid: one line, the times in its tooltip. */
function GivenChip({ given }: { given: GivenDoses }) {
  const detail = givenDetail(given);
  return (
    <Link
      href={`/pets/${given.pet.id}/health`}
      className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs text-muted-foreground transition hover:bg-white/10"
    >
      <PetDot pet={given.pet} />
      <span className="sr-only">{given.pet.name}:</span>
      <Check className="size-3 shrink-0 text-success" aria-hidden />
      {/* The tick says "given"; the count stays in view when a long name is cut short. */}
      <span className="truncate" title={`${given.pet.name} · ${givenTitle(given)}${detail && ` · ${detail}`}`}>
        {given.drug}
        <span className="sr-only"> given</span>
      </span>
      {given.doses.length > 1 && <span className="shrink-0 tabular-nums">×{given.doses.length}</span>}
    </Link>
  );
}

/**
 * One day by the clock: what is due or booked and each dose given, the ones
 * with no time first, then the rest in time order with the time beside each.
 */
function DayTimeline({
  events,
  given,
  unread,
  onOpen,
}: {
  events: CalendarEvent[];
  given: GivenDoses[];
  /** The month's doses are not read (still loading, or the read failed), so an empty day cannot be called empty. */
  unread: boolean;
  onOpen: Open;
}) {
  const items = [
    ...events.map((event) => ({
      key: event.key,
      time: event.time,
      row: <EventRow event={event} showTime={false} onOpen={onOpen} />,
    })),
    ...given.flatMap(({ pet, drug, doses }) =>
      doses.map(({ id, time, dose }) => ({
        key: `given-${id}`,
        time,
        row: <GivenRow pet={pet} title={`${drug} given`} detail={dose} />,
      })),
    ),
  ].sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  if (items.length === 0) {
    return unread ? null : <p className="py-8 text-center text-muted-foreground">Nothing on this day.</p>;
  }
  return (
    <ol aria-label="Day" className="rounded-xl border border-border bg-card p-2">
      {items.map(({ key, time, row }) => (
        <li key={key} className="flex items-center gap-2">
          <span className="w-16 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
            {time && formatTime(time)}
          </span>
          <div className="min-w-0 flex-1 border-l border-border pl-1">{row}</div>
        </li>
      ))}
    </ol>
  );
}

/** The view switch's button for the view that is showing. */
const PRESSED = "aria-pressed:bg-elevated aria-pressed:text-foreground";

type DialogState =
  | { mode: "appointment"; appointment?: CalendarAppointment }
  | { mode: "visit"; appointment: CalendarAppointment; kind: "vet" | "home" }
  | null;

function dialogTitle(state: Exclude<DialogState, null>): string {
  if (state.mode === "visit") return `Add ${ENTRY_KIND_LABEL[state.kind].toLowerCase()}`;
  return state.appointment ? "Edit appointment" : "Add appointment";
}

/**
 * What is due, ending, booked and given for every living pet, a month at a time (a
 * grid on wide screens, an agenda on phones) or one day by the clock, today's to start with. Every status on the page is
 * judged from the browser's date; `today` fixes that date instead (for tests).
 */
export function Calendar({ today: fixedToday }: { today?: string }) {
  const localDay = useLocalToday();
  const today = fixedToday ?? localDay;
  const calendar = useCalendar();
  const units = useUnits();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<DialogState>(null);

  const thisMonth = monthOf(today);
  // A day in the address is the day view, and its month is the one to go back to; a month
  // is the month view; the bare address is today, so it moves on at midnight.
  const dayParam = params.get("day") ?? "";
  const monthParam = params.get("month") ?? "";
  const day = isIsoDate(dayParam) ? dayParam : isIsoMonth(monthParam) ? null : today;
  const month = day ? monthOf(day) : monthParam;
  const pets = (calendar.data?.pets ?? []).filter((pet) => !pet.deceasedOn);
  const petId = pets.find((pet) => String(pet.id) === params.get("pet"))?.id ?? null;

  const events = (calendar.data ? calendarEvents(calendar.data, today) : []).filter(
    (event) => petId == null || event.pet.id === petId,
  );
  const overdue = events.filter((event) => event.status === "overdue");
  const byDay = Map.groupBy(
    events.filter((event) => monthOf(event.date) === month),
    (event) => event.date,
  );
  // Only the month in view (a day's month in the Day view) is read: the dose log only grows.
  const doses = useCalendarDoses(month);
  const given = givenDoses(doses.data ?? [], calendar.data?.pets ?? []).filter(
    ({ pet }) => petId == null || pet.id === petId,
  );
  const givenByDay = Map.groupBy(given, ({ date }) => date);
  /** The month's days that have something due or given, in date order. */
  const days = [...new Set([...byDay.keys(), ...givenByDay.keys()])].sort();

  /**
   * Changes the month, day, pet or linked appointment in the address; an empty value is left out.
   */
  const go = (changes: Partial<Record<"month" | "day" | "pet" | "appointment", string>>, replace = false) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace },
    );
  /** Today is left out of the address, so the bare address is always today. */
  const openDay = (date: string) => go({ day: date === today ? "" : date, month: "" });
  /** One day or one month back or forward, as the view goes. */
  const step = (by: number) => (day ? openDay(addDays(day, by)) : go({ month: addMonths(month, by) }));
  const queryClient = useQueryClient();
  // Refetched on every close, a cancel included: a refused save means the list is out of date.
  const close = () => {
    setDialog(null);
    if (params.has("appointment")) go({ appointment: "" }, true);
    void queryClient.invalidateQueries({ queryKey: ["calendar"] });
  };
  // A reminder's address names its appointment: that form is open until it is closed.
  const linked = calendar.data?.appointments.find(
    (appointment) =>
      String(appointment.id) === params.get("appointment") && pets.some((pet) => pet.id === appointment.petId),
  );
  const shown: DialogState = dialog ?? (linked ? { mode: "appointment", appointment: linked } : null);
  const open: Open = (appointment) => setDialog({ mode: "appointment", appointment });

  const weeks = monthWeeks(month, weekStart());
  return (
    <Page
      title="Calendar"
      actions={
        pets.length > 0 && (
          <Button variant="primary" onClick={() => setDialog({ mode: "appointment" })}>
            <Plus className="size-4" aria-hidden />
            Add appointment
          </Button>
        )
      }
    >
      {calendar.error && <p className="text-danger">{calendar.error.message}</p>}
      {doses.error && <p className="text-danger">{doses.error.message}</p>}
      {calendar.data && pets.length === 0 && (
        <p className="text-muted-foreground">Add a pet to see its vaccines, medications and appointments here.</p>
      )}

      {overdue.length > 0 && (
        <section aria-label="Needs attention" className="rounded-xl border border-danger/30 bg-danger/5 p-2 md:p-3">
          <h2 className="flex items-center gap-2 px-2 pt-1 text-sm font-semibold text-danger">
            <TriangleAlert className="size-4" aria-hidden />
            Needs attention
          </h2>
          <ul className="mt-1">
            {overdue.map((event) => (
              <li key={event.key}>
                <EventRow event={event} showDate onOpen={open} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button aria-label={day ? "Previous day" : "Previous month"} className="px-3" onClick={() => step(-1)}>
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <Button aria-label={day ? "Next day" : "Next month"} className="px-3" onClick={() => step(1)}>
          <ChevronRight className="size-4" aria-hidden />
        </Button>
        <h2 aria-live="polite" className="mr-auto px-1 text-lg font-semibold">
          {day
            ? formatDate(day, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
            : formatDate(`${month}-01`, { month: "long", year: "numeric" })}
        </h2>
        <div role="group" aria-label="View" className="flex gap-1">
          <Button variant="ghost" aria-pressed={!day} className={PRESSED} onClick={() => go({ day: "", month })}>
            Month
          </Button>
          {/* Today while its month is shown, else the month's first day. */}
          <Button
            variant="ghost"
            aria-pressed={!!day}
            className={PRESSED}
            onClick={() => {
              if (!day) openDay(month === thisMonth ? today : `${month}-01`);
            }}
          >
            Day
          </Button>
        </div>
        <Button variant="ghost" onClick={() => (day ? openDay(today) : go({ month: thisMonth }))}>
          Today
        </Button>
        <Select
          aria-label="Pet"
          value={petId ?? ""}
          onChange={(e) => go({ pet: e.target.value }, true)}
          className="w-full @md/main:w-auto @md/main:max-w-56"
        >
          <option value="">All pets</option>
          {pets.map((pet) => (
            <option key={pet.id} value={pet.id}>
              {pet.name}
            </option>
          ))}
        </Select>
      </div>

      {/* Until the month's doses are read, nothing here may say that none were given; a failed read says so above. */}
      {doses.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading the doses given…
        </p>
      )}

      {day && (
        <DayTimeline
          events={events.filter((event) => event.date === day)}
          given={givenByDay.get(day) ?? []}
          unread={!doses.isSuccess}
          onOpen={open}
        />
      )}

      {/* Wide screens: the month as a grid of weeks. */}
      {!day && (
        <table
          aria-label="Month"
          className="hidden w-full table-fixed border-separate border-spacing-0 overflow-hidden rounded-xl border border-border bg-card @3xl/main:table"
        >
          <thead>
            <tr>
              {weeks[0]!.map((date) => (
                <th
                  key={date}
                  scope="col"
                  abbr={formatDate(date, { weekday: "long" })}
                  className="border-b border-border px-2 py-2 text-left text-xs font-medium text-muted-foreground"
                >
                  {formatDate(date, { weekday: "short" })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0]}>
                {week.map((date) => {
                  const inMonth = monthOf(date) === month;
                  return (
                    <td
                      key={date}
                      className={cn(
                        "h-28 border-t border-l border-border p-1.5 align-top first:border-l-0",
                        !inMonth && "bg-background-secondary text-muted-foreground/40",
                      )}
                    >
                      {/* The day's number opens that day by the clock. */}
                      <button
                        type="button"
                        disabled={!inMonth}
                        aria-label={formatDate(date, { weekday: "long", month: "long", day: "numeric" })}
                        onClick={() => openDay(date)}
                        className="mb-1 block rounded-full transition enabled:hover:bg-white/10"
                      >
                        <time
                          dateTime={date}
                          aria-current={date === today ? "date" : undefined}
                          className={cn(
                            "flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
                            date === today && "bg-primary font-semibold text-background",
                          )}
                        >
                          {Number(date.slice(8))}
                        </time>
                      </button>
                      {inMonth && (
                        <ul className="space-y-1">
                          {byDay.get(date)?.map((event) => (
                            <li key={event.key}>
                              <EventChip event={event} onOpen={open} />
                            </li>
                          ))}
                          {givenByDay.get(date)?.map((doses) => (
                            <li key={doses.key}>
                              <GivenChip given={doses} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Phones: only the days that have something, as a list; a day's heading opens that day by the clock. */}
      {!day && (
        <div className="@3xl/main:hidden">
          {days.length === 0 && doses.isSuccess && (
            <p className="py-8 text-center text-muted-foreground">Nothing this month.</p>
          )}
          <ol aria-label="Agenda" className="space-y-4">
            {days.map((date) => (
              <li key={date}>
                <h3 className="border-b border-border">
                  <button
                    type="button"
                    onClick={() => openDay(date)}
                    className={cn(
                      "flex min-h-9 w-full items-center px-2 text-left text-xs font-medium text-muted-foreground transition hover:text-foreground",
                      date === today && "text-primary",
                    )}
                  >
                    {formatDate(date, { weekday: "short", month: "short", day: "numeric" })}
                  </button>
                </h3>
                <ul>
                  {byDay.get(date)?.map((event) => (
                    <li key={event.key}>
                      <EventRow event={event} onOpen={open} />
                    </li>
                  ))}
                  {givenByDay.get(date)?.map((doses) => (
                    <li key={doses.key}>
                      <GivenRow pet={doses.pet} title={givenTitle(doses)} detail={givenDetail(doses)} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      )}

      <Dialog open={shown !== null} onClose={close} title={shown ? dialogTitle(shown) : ""}>
        {shown?.mode === "appointment" && (
          <AppointmentForm
            pets={pets}
            appointment={shown.appointment}
            defaultPetId={petId}
            today={today}
            onDone={close}
            onRecordVisit={(appointment) => setDialog({ mode: "visit", appointment, kind: "vet" })}
          />
        )}
        {shown?.mode === "visit" && (
          <EntryForm
            petId={shown.appointment.petId}
            units={units}
            appointment={shown.appointment}
            onKindChange={(kind) => setDialog((d) => (d?.mode === "visit" ? { ...d, kind } : d))}
            onDone={close}
          />
        )}
      </Dialog>
    </Page>
  );
}
