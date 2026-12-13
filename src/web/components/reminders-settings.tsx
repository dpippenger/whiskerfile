import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReminderSettings } from "../../server/routes/reminders";
import { LEAD_DAYS, REMINDER_KINDS } from "../../shared/reminders";
import { api } from "../lib/api";
import { PUSH_BLOCKED, pushEndpoint, pushSupported, subscribePush, unsubscribePush } from "../lib/push";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Field, Select } from "./ui/field";

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const ROW = "flex min-h-12 items-center gap-3 px-3 py-1 md:px-4";
const leadLabel = (days: number) =>
  days === 0 ? "On the day only" : days === 1 ? "1 day before" : `${days} days before`;

/**
 * Reminders for the signed-in person: on or off for the browser in front of
 * them, what they are reminded of on every device, and their devices.
 */
export function RemindersSettings() {
  const queryClient = useQueryClient();
  const supported = pushSupported();
  const settings = useQuery({ queryKey: ["reminders"], queryFn: () => api<ReminderSettings>("/reminders") });
  // This browser's own subscription; it is "on" when the server lists it as a device.
  const endpoint = useQuery({ queryKey: ["reminders", "endpoint"], queryFn: pushEndpoint, enabled: supported });
  // What the last action came to, under the buttons.
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const outcome = {
    onMutate: () => setNotice(null),
    onError: (err: Error) => setNotice({ text: err.message, failed: true }),
    // Both queries: a device can also be removed by the server or from another device.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["reminders"] }),
  };

  const turnOn = useMutation({
    mutationFn: async (permission: Promise<NotificationPermission>) =>
      api("/reminders/devices", {
        method: "POST",
        body: await subscribePush(settings.data!.publicKey, permission),
      }),
    ...outcome,
  });
  const turnOff = useMutation({
    mutationFn: async (id: number) => {
      await unsubscribePush();
      await api(`/reminders/devices/${id}`, { method: "DELETE" });
    },
    ...outcome,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api(`/reminders/devices/${id}`, { method: "DELETE" }),
    ...outcome,
  });
  const test = useMutation({
    mutationFn: (id: number) => api(`/reminders/devices/${id}/test`, { method: "POST" }),
    ...outcome,
    onSuccess: () => setNotice({ text: "Sent. It should arrive in a moment.", failed: false }),
  });
  const save = useMutation({
    mutationFn: (body: Pick<ReminderSettings, "leadDays" | "mutedKinds">) =>
      api("/reminders/preferences", { method: "PUT", body }),
    ...outcome,
  });

  if (!settings.data) {
    return settings.error ? (
      <Card>
        <p className="text-danger">{settings.error.message}</p>
      </Card>
    ) : null;
  }
  const { leadDays, mutedKinds, devices, others } = settings.data;
  const here = devices.find((device) => device.endpoint === endpoint.data);
  const blocked = supported && Notification.permission === "denied";
  const busy = turnOn.isPending || turnOff.isPending;

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Reminders</h2>
        <p className="text-muted-foreground">
          A notification when something on the calendar is coming up, at most one a day.
        </p>
      </div>

      {supported ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>{here ? "Reminders are on for this device." : "Reminders are off for this device."}</p>
          <div className="flex flex-wrap gap-2">
            {here && (
              <Button onClick={() => test.mutate(here.id)} disabled={test.isPending || busy}>
                Send a test
              </Button>
            )}
            {here ? (
              <Button onClick={() => turnOff.mutate(here.id)} disabled={busy}>
                Turn off
              </Button>
            ) : (
              <Button
                variant="primary"
                // The permission must be asked for in the press itself.
                onClick={() => turnOn.mutate(Notification.requestPermission())}
                disabled={busy || blocked || endpoint.isPending}
              >
                Turn on
              </Button>
            )}
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground">
          This browser can't show notifications. On an iPhone or iPad, add Whiskerfile to the Home Screen first (Share,
          then Add to Home Screen) and open it from there.
        </p>
      )}
      {notice ? (
        <p className={notice.failed ? "text-danger" : "text-muted-foreground"}>{notice.text}</p>
      ) : (
        blocked && <p className="text-danger">{PUSH_BLOCKED}</p>
      )}

      <fieldset className="space-y-1" disabled={save.isPending}>
        <legend className="text-xs font-medium text-foreground-secondary">Remind me of</legend>
        {Object.entries(REMINDER_KINDS).map(([kind, label]) => (
          <label key={kind} className="flex min-h-11 items-center gap-2 text-sm md:min-h-9">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={!mutedKinds.includes(kind)}
              onChange={(e) =>
                save.mutate({
                  leadDays,
                  mutedKinds: e.target.checked ? mutedKinds.filter((muted) => muted !== kind) : [...mutedKinds, kind],
                })
              }
            />
            {label}
          </label>
        ))}
      </fieldset>
      <Field
        label="First reminder"
        htmlFor="reminder-lead"
        hint="You are reminded again on the day itself. These choices apply to all your devices."
      >
        <Select
          id="reminder-lead"
          value={leadDays}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ leadDays: Number(e.target.value), mutedKinds })}
        >
          {LEAD_DAYS.map((days) => (
            <option key={days} value={days}>
              {leadLabel(days)}
            </option>
          ))}
        </Select>
      </Field>

      {devices.length > 0 && (
        <ul aria-label="Your devices" className="divide-y divide-border rounded-lg border border-border">
          {devices.map((device) => (
            <li key={device.id} className={ROW}>
              <div className="min-w-0 flex-1">
                <p className="truncate">{device.label}</p>
                <p className="text-xs text-muted-foreground">Added {date.format(device.createdAt)}</p>
              </div>
              {device === here ? (
                <Badge tone="info">This device</Badge>
              ) : (
                <Button
                  variant="ghost"
                  aria-label={`Remove ${device.label}`}
                  onClick={() => remove.mutate(device.id)}
                  disabled={remove.isPending}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {others.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="text-xs font-medium text-foreground-secondary">Other people's devices</h3>
          <ul aria-label="Other people's devices" className="divide-y divide-border rounded-lg border border-border">
            {others.map((device) => (
              <li key={device.id} className={ROW}>
                <div className="min-w-0 flex-1">
                  <p className="truncate">{device.label}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {device.owner} · Added {date.format(device.createdAt)}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  aria-label={`Remove ${device.owner}'s ${device.label}`}
                  onClick={() => remove.mutate(device.id)}
                  disabled={remove.isPending}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            A device keeps getting reminders after its owner can no longer sign in. Remove it here when someone leaves
            the household.
          </p>
        </div>
      )}
    </Card>
  );
}
