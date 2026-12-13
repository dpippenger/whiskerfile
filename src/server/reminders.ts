import { and, eq, gte, inArray } from "drizzle-orm";
import { calendarEvents } from "../shared/calendar";
import { digest, dueReminders, type PushMessage } from "../shared/reminders";
import type { Db } from "./db";
import { pushDevices, reminderLog, users, type PushDevice } from "./db/schema";
import type { Push } from "./push";
import { calendarData } from "./routes/calendar";

type Context = { db: Db; push: Push };

/**
 * Sends one message to one device and returns the push service's status, 0
 * when it could not be reached. A device the service no longer knows (404 or
 * 410) is forgotten here too.
 */
export async function deliver(
  { db, push }: Context,
  device: PushDevice,
  ownerEmail: string,
  message: PushMessage,
): Promise<number> {
  let status = 0;
  try {
    status = await push.send(device, message, ownerEmail);
  } catch (err) {
    console.error(`Push to device ${device.id} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (status === 404 || status === 410) db.delete(pushDevices).where(eq(pushDevices.id, device.id)).run();
  return status;
}

/** Whether a push service took the message. */
export const accepted = (status: number) => status >= 200 && status < 300;

/**
 * The daily job: for each person with a device, one digest of the calendar
 * events that are due for a reminder on `today` and have not been sent.
 *
 * Each reminder is written to the log before its digest goes out, and the
 * log is read and written with no await between, so a re-run, a restart or
 * an overlapping run never sends one twice. A person who was sent a digest
 * on `today` gets no second one that day.
 *
 * A person's devices and preferences are read just before their digest goes
 * out, not once for the run, so a device removed while an earlier person's
 * push is awaited gets nothing, and a preference changed then is followed;
 * a person left with no device has nothing logged.
 */
export async function sendReminders(ctx: Context, today: string): Promise<void> {
  const { db } = ctx;
  const events = calendarEvents(calendarData(db), today);
  for (const { userId } of db.select({ userId: users.id }).from(users).all()) {
    const own = db.select().from(pushDevices).where(eq(pushDevices.userId, userId)).all();
    if (!own.length) continue;
    const user = db.select().from(users).where(eq(users.id, userId)).get()!;
    const mine = eq(reminderLog.userId, userId);
    if (
      db
        .select({ id: reminderLog.id })
        .from(reminderLog)
        .where(and(mine, eq(reminderLog.sentOn, today)))
        .get()
    ) {
      continue;
    }
    // Only events from today on can be due, so only their rows matter.
    const sent = new Set(
      db
        .select()
        .from(reminderLog)
        .where(and(mine, gte(reminderLog.eventDate, today)))
        .all()
        .map((row) => `${row.eventKey} ${row.eventDate} ${row.stage}`),
    );
    const due = dueReminders(events, today, {
      leadDays: user.reminderLeadDays,
      mutedKinds: user.reminderMutedKinds,
    }).filter(({ event, stage }) => !sent.has(`${event.key} ${event.date} ${stage}`));
    if (!due.length) continue;
    const logged = db
      .insert(reminderLog)
      .values(
        due.map(({ event, stage }) => ({ userId, eventKey: event.key, eventDate: event.date, stage, sentOn: today })),
      )
      .returning({ id: reminderLog.id })
      .all();

    const message = digest(due, today);
    const statuses = await Promise.all(own.map((device) => deliver(ctx, device, user.email, message)));
    if (!statuses.some(accepted)) {
      // Nobody was told, so a later run may try these again.
      db.delete(reminderLog)
        .where(
          inArray(
            reminderLog.id,
            logged.map((row) => row.id),
          ),
        )
        .run();
      console.error(`Reminders for user ${userId} were not delivered (status ${statuses.join(", ")})`);
    }
  }
}
