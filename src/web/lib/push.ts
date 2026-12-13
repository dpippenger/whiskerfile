// This browser's side of reminders: its push subscription. The server's side
// (which subscriptions are devices, and whose) is the reminders API.

/**
 * Whether this browser can be pushed to at all. On an iPhone or iPad that is
 * only so for a web app opened from the Home Screen.
 */
export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export const PUSH_BLOCKED = "Notifications are blocked for Whiskerfile in this browser's settings.";

async function subscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** The address of this browser's push subscription, which is how its device is told apart; null when it has none. */
export const pushEndpoint = async () => (await subscription())?.endpoint ?? null;

/**
 * Subscribes this browser and returns what the server needs to push to it.
 * `permission` is the answer to `Notification.requestPermission()`, which the
 * caller must ask during the user's own press or the browser refuses.
 */
export async function subscribePush(
  publicKey: string,
  permission: Promise<NotificationPermission>,
): Promise<PushSubscriptionJSON> {
  const answer = await permission;
  // "default" is a prompt closed without an answer; the browser will ask again.
  if (answer !== "granted") {
    throw new Error(answer === "denied" ? PUSH_BLOCKED : "Notifications were not allowed, so reminders are still off.");
  }
  await navigator.serviceWorker.register("/sw.js");
  const registration = await navigator.serviceWorker.ready;
  // A subscription left from before was made for a device since removed, or
  // for other server keys, and a browser will not replace it by itself.
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  const base64 = publicKey.replaceAll("-", "+").replaceAll("_", "/");
  const created = await registration.pushManager.subscribe({
    // Every push shows a notification; browsers require the promise.
    userVisibleOnly: true,
    applicationServerKey: Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)),
  });
  return created.toJSON();
}

/** Ends this browser's subscription, so its push service stops accepting messages for it. */
export async function unsubscribePush(): Promise<void> {
  await (await subscription())?.unsubscribe();
}
