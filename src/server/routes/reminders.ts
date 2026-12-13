import { and, asc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { deviceLabel, reminderPreferencesInput } from "../../shared/reminders";
import { pushDevices, users, type PushDevice, type User } from "../db/schema";
import { error, idParam, parseJson, type AppContext, type Authed } from "../http";
import { PUSH_TIMEOUT_SECONDS } from "../push";
import { accepted, deliver } from "../reminders";

// The push services browsers use: Chrome and its relatives, Firefox, Safari, Edge.
const PUSH_SERVICES =
  /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

/** The server posts to this address, so it must be a push service and nothing else. */
function isPushEndpoint(value: string): boolean {
  const url = URL.canParse(value) ? new URL(value) : null;
  return url?.protocol === "https:" && PUSH_SERVICES.test(url.hostname);
}

/** A browser's `PushSubscription`, as its `toJSON()` gives it. */
const deviceInput = z.object({
  endpoint: z.string().max(2048).refine(isPushEndpoint, "This browser's push service is not supported"),
  keys: z.object({
    // base64url of a 65-byte P-256 point and of a 16-byte secret.
    p256dh: z.string().regex(/^[\w-]{87}=?$/, "Invalid key"),
    auth: z.string().regex(/^[\w-]{22}(==)?$/, "Invalid key"),
  }),
});

/** A device as its owner sees it; the endpoint lets a browser recognise itself. */
export type ReminderDevice = Pick<PushDevice, "id" | "label" | "endpoint" | "createdAt">;
/** Somebody else's device: enough to recognise it and remove it, and no more. */
export type HouseholdDevice = Pick<PushDevice, "id" | "label" | "createdAt"> & { owner: string };
export type ReminderSettings = {
  /** What a browser subscribes with (the VAPID public key). */
  publicKey: string;
  leadDays: number;
  mutedKinds: string[];
  devices: ReminderDevice[];
  /**
   * The rest of the household's devices. A push needs no sign-in, so a person
   * taken off the Access policy keeps getting reminders until someone removes
   * their devices here.
   */
  others: HouseholdDevice[];
};

const TEST_MESSAGE = { title: "Whiskerfile", body: "Reminders are on for this device.", url: "/settings" };

export function reminderRoutes(ctx: AppContext, authed: Authed) {
  const { db, push } = ctx;
  const device = {
    id: pushDevices.id,
    label: pushDevices.label,
    endpoint: pushDevices.endpoint,
    createdAt: pushDevices.createdAt,
  };
  const preferences = (user: User) => ({ leadDays: user.reminderLeadDays, mutedKinds: user.reminderMutedKinds });
  /** The signed-in user's device with this id; nobody else's. */
  const own = (user: User, param: string) => {
    const id = idParam(param);
    return id
      ? db
          .select()
          .from(pushDevices)
          .where(and(eq(pushDevices.id, id), eq(pushDevices.userId, user.id)))
          .get()
      : undefined;
  };

  return {
    "/api/reminders": {
      GET: authed((_req, user) => {
        const devices = db
          .select(device)
          .from(pushDevices)
          .where(eq(pushDevices.userId, user.id))
          .orderBy(asc(pushDevices.id))
          .all();
        const others = db
          .select({
            id: pushDevices.id,
            label: pushDevices.label,
            createdAt: pushDevices.createdAt,
            owner: users.email,
          })
          .from(pushDevices)
          .innerJoin(users, eq(users.id, pushDevices.userId))
          .where(ne(pushDevices.userId, user.id))
          .orderBy(asc(users.email), asc(pushDevices.id))
          .all();
        return Response.json({
          publicKey: push.publicKey,
          ...preferences(user),
          devices,
          others,
        } satisfies ReminderSettings);
      }),
    },

    "/api/reminders/preferences": {
      // What a person is reminded of, on all their devices.
      PUT: authed(async (req, user) => {
        const parsed = await parseJson(req, reminderPreferencesInput);
        if ("response" in parsed) return parsed.response;
        const row = db
          .update(users)
          .set({ reminderLeadDays: parsed.data.leadDays, reminderMutedKinds: parsed.data.mutedKinds })
          .where(eq(users.id, user.id))
          .returning()
          .get();
        return Response.json(preferences(row));
      }),
    },

    "/api/reminders/devices": {
      // Switches reminders on for the browser that subscribed. A browser has
      // one subscription, so the same endpoint again replaces its device.
      POST: authed(async (req, user) => {
        const parsed = await parseJson(req, deviceInput);
        if ("response" in parsed) return parsed.response;
        const values = {
          userId: user.id,
          p256dh: parsed.data.keys.p256dh,
          auth: parsed.data.keys.auth,
          label: deviceLabel(req.headers.get("user-agent") ?? ""),
        };
        const row = db
          .insert(pushDevices)
          .values({ ...values, endpoint: parsed.data.endpoint, createdAt: Date.now() })
          .onConflictDoUpdate({ target: pushDevices.endpoint, set: values })
          .returning(device)
          .get();
        return Response.json(row, { status: 201 });
      }),
    },

    "/api/reminders/devices/:id": {
      // Anyone in the household may remove any device: it is how reminders are
      // stopped for a device that is lost, or whose owner can no longer sign in.
      DELETE: authed<"/api/reminders/devices/:id">((req) => {
        const id = idParam(req.params.id);
        const row = id ? db.delete(pushDevices).where(eq(pushDevices.id, id)).returning().get() : undefined;
        return row ? new Response(null, { status: 204 }) : error(404, "Device not found");
      }),
    },

    "/api/reminders/devices/:id/test": {
      POST: authed<"/api/reminders/devices/:id/test">(async (req, user, server) => {
        const row = own(user, req.params.id);
        if (!row) return error(404, "Device not found");
        // Bun drops a request idle for 10 s; let a slow push service use its whole time limit.
        server.timeout(req, PUSH_TIMEOUT_SECONDS + 5);
        const status = await deliver(ctx, row, user.email, TEST_MESSAGE);
        if (accepted(status)) return new Response(null, { status: 204 });
        if (status === 404 || status === 410) {
          return error(410, "This device is no longer subscribed. Turn reminders on again.");
        }
        return error(
          502,
          status ? `The push service refused the notification (${status}).` : "The push service could not be reached.",
        );
      }),
    },
  };
}
