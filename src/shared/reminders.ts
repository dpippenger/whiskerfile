import { z } from "zod";
import type { CalendarEvent } from "./calendar";
import { addDays, daysBetween } from "./dates";

// Reminders are notifications about the calendar's own events. Nothing here
// decides what is due: the events come from calendarEvents(), and a person's
// lead time is a notification preference, not a schedule.

/**
 * The kinds of calendar event a person can be reminded of, with the label
 * Settings shows. Every kind of CalendarEvent must be listed, so a new kind
 * becomes remindable by adding its line here.
 */
export const REMINDER_KINDS: Record<CalendarEvent["kind"], string> = {
  vaccine: "Vaccines due",
  medication: "Medication courses ending",
  dose: "Medication doses due",
  supply: "Medication supplies running out",
  appointment: "Appointments",
};

/** How many days before an event its first reminder may be sent; 0 is on the day only. */
export const LEAD_DAYS = [0, 1, 2, 3, 7, 14, 30] as const;
export const DEFAULT_LEAD_DAYS = 7;

/** One person's choices, for all their devices. Kinds are stored as the ones turned off, so a new kind starts on. */
export const reminderPreferencesInput = z.object({
  leadDays: z.literal(LEAD_DAYS, "Choose one of the listed options"),
  mutedKinds: z.array(z.enum(Object.keys(REMINDER_KINDS) as [CalendarEvent["kind"], ...CalendarEvent["kind"][]])),
});

export type ReminderPreferences = { leadDays: number; mutedKinds: readonly string[] };

/** An event is reminded twice at most: once `ahead`, when it comes within the lead time, and once on its `day`. */
export type Stage = "ahead" | "day";
export type Reminder = { event: CalendarEvent; stage: Stage };

/**
 * The reminders a person is due on `today`: every event of a kind they have
 * not turned off that falls today or within their lead time. An event before
 * today has none, whatever its status.
 */
export function dueReminders(events: CalendarEvent[], today: string, prefs: ReminderPreferences): Reminder[] {
  const last = addDays(today, prefs.leadDays);
  return events
    .filter((event) => event.date >= today && event.date <= last && !prefs.mutedKinds.includes(event.kind))
    .map((event) => ({ event, stage: event.date === today ? "day" : "ahead" }));
}

/** What a notification shows and the address it opens when tapped. */
export type PushMessage = { title: string; body: string; url: string };

const LISTED = 5;
const LINE = 100;

/** Cuts a line to LINE characters. Push services refuse a message over 4,096 bytes. */
function clip(text: string): string {
  // By code point, so an emoji is never cut in half.
  const chars = Array.from(text);
  return chars.length > LINE ? `${chars.slice(0, LINE - 1).join("")}…` : text;
}

function when(event: CalendarEvent, today: string): string {
  const days = daysBetween(today, event.date);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  // The time is the clock time as typed; the server does not know the reader's format.
  return event.time ? `${day} at ${event.time}` : day;
}

/**
 * One notification for a person's reminders of the day. A single reminder
 * opens its record: an appointment's form, or the pet's Health tab for any
 * other kind. Several open the calendar.
 */
export function digest(reminders: Reminder[], today: string): PushMessage {
  const name = (event: CalendarEvent) => `${event.pet.name}: ${event.title}`;
  if (reminders.length === 1) {
    const { event } = reminders[0]!;
    const text = when(event, today);
    return {
      title: clip(name(event)),
      body: text[0]!.toUpperCase() + text.slice(1),
      url:
        event.kind === "appointment" ? `/calendar?appointment=${event.appointment.id}` : `/pets/${event.pet.id}/health`,
    };
  }
  const lines = reminders.slice(0, LISTED).map(({ event }) => clip(`${name(event)} (${when(event, today)})`));
  if (reminders.length > LISTED) lines.push(`and ${reminders.length - LISTED} more`);
  return { title: `${reminders.length} reminders`, body: lines.join("\n"), url: "/calendar" };
}

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, "Edge"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];
// An iPhone says "like Mac OS X" and Android says "Linux", so the phones come first.
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  [/Macintosh/, "Mac"],
  [/Linux|CrOS/, "Linux"],
];

/** A name for a device in the list of a person's devices, such as "Chrome on Android". */
export function deviceLabel(userAgent: string): string {
  const find = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(userAgent))?.[1];
  return [find(BROWSERS), find(SYSTEMS)].filter(Boolean).join(" on ") || "Browser";
}
