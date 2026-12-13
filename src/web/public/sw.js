// The service worker: shows the reminders the server pushes and opens the
// record a reminder is about. It caches nothing and handles no requests.
// Served at /sw.js (src/server/static.ts), so its scope is the whole app.

self.addEventListener("push", (event) => {
  // A browser withdraws a subscription that receives pushes and shows nothing,
  // so every push becomes a notification, even one whose body cannot be read.
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // Shown with the fallbacks below.
  }
  event.waitUntil(
    self.registration.showNotification(message.title ?? "Whiskerfile", {
      body: message.body ?? "",
      icon: "/icon-192.png",
      data: { url: message.url ?? "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data.url));
});
