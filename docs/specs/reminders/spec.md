# Requirements Document: Reminders

## Introduction

Due dates only showed when someone opened the app, so a vaccine falling due or a booked visit was easy to miss. Reminders are notifications the app sends to a household member's phone or browser about the events the Calendar already lists. Once a day the server works out what is coming up and sends each person at most one notification, a digest, to every device they switched reminders on for.

Delivery is Web Push. The browser subscribes with its push service (Google's, Mozilla's, Apple's or Microsoft's), the server posts an encrypted message to that service, and a service worker shows it. The server only ever makes outbound HTTPS requests, so reminders work behind the Cloudflare Tunnel with nothing new exposed. An iPhone or iPad offers Web Push only to a web app that has been added to the Home Screen and opened from there (iOS 16.4 and later), and every browser grants the permission only from a tap or click.

These decisions shape the feature:

- Reminder preferences belong to the person, not the device: which kinds of event they are reminded of, and how many days ahead. A device only switches reminders on or off for itself.
- The digest is built from `calendarEvents()` in `src/shared/calendar.ts`, the same function the Calendar screen uses, so every Calendar event kind is remindable and a kind added there needs one line here (its label in `REMINDER_KINDS`). A newly added kind is on for everyone, because a person's preference stores the kinds they turned off.
- The server has to decide what "today" is, which the Calendar leaves to the browser. The household's time zone comes from configuration: the process's time zone, set with `TZ` as for the backup schedule, and the system's zone when unset. The job runs on `REMINDER_CRON`, read in the same zone.
- Each event is reminded at most twice: once ahead, the first day it comes within the person's Lead_Days, and once on its day. Every reminder is written to a log before it is sent, so a restart or a second run never repeats one.
- There is no email fallback.
- A lost device is handled in two ways: a person sees their Devices in Settings and can remove any of them, and a Device whose Push_Service answers 404 or 410 is removed by the server.
- A push needs no sign-in, so taking a person off the Cloudflare Access policy does not stop the reminders to their Devices, and the server cannot see the policy. Settings therefore also lists the rest of the household's Devices, by owner, and any signed-in member can remove one; removing someone from the policy includes removing their Devices there. A Device does not expire by itself: reminders matter most to the person who seldom opens the app, and an expiry would silently stop theirs.
- No dependency is added. VAPID signing uses `jose`, already used for sign-in, and the message encryption (RFC 8291) uses the Web Crypto API built into Bun; the encryption is proven against the RFC's own example.

The Calendar, health records and pet profiles have their own specs and appear here only where reminders meet them. Where a criterion is proven by a test, the test file is named. Criteria checked only by hand are marked "(manual)".

## Glossary

- **Calendar_Event**, **Event_Status**: as in `docs/specs/calendar/spec.md`. **Deceased_Pet**: as in `docs/specs/health-records/spec.md`.
- **Server_Today**: the server's calendar date as `YYYY-MM-DD` in the process's time zone (`TZ`), from `localToday()` in `src/shared/dates.ts`.
- **Reminder_Kind**: a Calendar_Event kind (`vaccine`, `medication`, `dose`, `supply`, `appointment`), with the label Settings shows for it in `REMINDER_KINDS` (`src/shared/reminders.ts`).
- **Lead_Days**: how many days before an event a person is first reminded of it: one of 0, 1, 2, 3, 7, 14 or 30. Stored on the user; 7 until they choose.
- **Muted_Kinds**: the Reminder_Kinds a person turned off. Stored on the user; empty until they choose.
- **Stage**: which of an event's two reminders this is: `ahead` (its date is after Server_Today and no more than Lead_Days after it) or `day` (its date is Server_Today).
- **Reminder**: one Calendar_Event at one Stage, for one person.
- **Digest**: the one notification that carries a person's Reminders for a day: a title, a body and the address it opens.
- **Sent_Log**: the `reminder_log` table: one row per Reminder sent, holding the user, the event's key and date, the Stage and the Server_Today it was sent on.
- **Device**: a row in `push_devices`: one browser's push subscription (its endpoint and two keys), the user who switched it on, and a label such as "Chrome on Android".
- **Push_Service**: the browser vendor's server that a Device's endpoint points at.
- **VAPID_Keys**: the server's P-256 signing key pair (RFC 8292), stored in the one row of `push_keys`. The browser subscribes with the public key, and the Push_Service accepts only messages signed with the private key.
- **Service_Worker**: `src/web/public/sw.js`, served at `/sw.js`.

## Requirements

### Requirement 1: Which reminders are due

**User Story:** As a household member, I want to hear about an event a few days before and again on the day, so that I have time to act and do not forget.

#### Acceptance Criteria

1. THE `dueReminders()` function in `src/shared/reminders.ts` SHALL return, from a list of Calendar_Events, a date and a person's Lead_Days and Muted_Kinds, one `day` Reminder for each event dated on that date and one `ahead` Reminder for each event dated after it and at most Lead_Days after it, in the order of the events. (`src/shared/reminders.test.ts`)
2. THE function SHALL return no Reminder for an event dated before the given date, whatever its Event_Status, and none for an event whose kind is in Muted_Kinds. (`src/shared/reminders.test.ts`)
3. THE `REMINDER_KINDS` record SHALL hold a label for every Calendar_Event kind, typed so that a kind added to `CalendarEvent` does not compile until its label is added. (type check)
4. THE `reminderPreferencesInput` schema SHALL accept `leadDays` only when it is one of 0, 1, 2, 3, 7, 14 and 30, and `mutedKinds` only as a list of Reminder_Kinds. (`src/shared/reminders.test.ts`)
5. THE `daysBetween()` function in `src/shared/dates.ts` SHALL return the whole days from one calendar date to another, negative when the second is earlier. (`src/shared/dates.test.ts`)

### Requirement 2: The digest

**User Story:** As a household member, I want one notification that says what is coming up and takes me to it, so that I am not flooded and can act with one tap.

#### Acceptance Criteria

1. WHEN there is one Reminder, THE `digest()` function in `src/shared/reminders.ts` SHALL title the Digest "{pet}: {event title}", give "Today", "Tomorrow" or "In {n} days" as its body, followed by " at {HH:MM}" when the event has a time, and address it to the event's record: `/calendar?appointment={id}` for an `appointment` event and the pet's Health tab (`/pets/{id}/health`) for any other kind. (`src/shared/reminders.test.ts`)
2. WHEN there are several Reminders, THE function SHALL title the Digest "{n} reminders", list them one per line as "{pet}: {event title} ({when})", and address it to `/calendar`. (`src/shared/reminders.test.ts`)
3. THE function SHALL list at most five Reminders followed by "and {n} more", and cut each title and line to 100 characters, so that the encrypted message stays under the 4,096 bytes every Push_Service accepts. (`src/shared/reminders.test.ts`)
4. WHEN the address of the Calendar screen carries `appointment={id}` for a living pet's appointment, THE screen SHALL open that appointment's form; WHEN the form closes, THE screen SHALL drop the parameter from the address. (`src/web/routes/calendar.test.tsx`)

### Requirement 3: The daily job

**User Story:** As a household member, I want reminders to arrive once and only once, whatever the server was doing that day.

#### Acceptance Criteria

1. WHEN `sendReminders()` in `src/server/reminders.ts` runs for a date, THE System SHALL compute the Calendar_Events for that date with `calendarEvents()` from the same rows `GET /api/calendar` returns, and for each user who has a Device send one Digest of their due Reminders that are not in the Sent_Log to each of that user's Devices. (`src/server/reminders.test.ts`)
2. THE System SHALL write each Reminder to the Sent_Log before sending the Digest that carries it, reading and writing the log with no asynchronous step between. (`src/server/reminders.test.ts`)
3. WHEN the job runs again for the same date, after a restart or not, THE System SHALL send nothing to a user whose Sent_Log has a row for that date, even if new events have become due. (`src/server/reminders.test.ts`)
4. WHEN the job runs for a later date, THE System SHALL NOT send a Reminder whose user, event key, event date and Stage are already in the Sent_Log; a unique index on those four columns backs this. (`src/server/reminders.test.ts`)
5. THE System SHALL send nothing about a Deceased_Pet, and nothing to a user with no Device or with nothing due. (`src/server/reminders.test.ts`)
6. IF no Device of a user accepts the Digest, THEN THE System SHALL remove the Sent_Log rows it wrote for that Digest, so that a later run can send those Reminders, and log the failure. (`src/server/reminders.test.ts`)
7. THE server SHALL run the job on `REMINDER_CRON` (default `0 8 * * *`) with Server_Today, both read in the process's time zone (`TZ`), and SHALL NOT run it at startup. (manual)
8. THE System SHALL read a user's Devices, Lead_Days and Muted_Kinds immediately before sending that user's Digest, with no asynchronous step between the read and the send, so that a Device removed while the job is waiting on a Push_Service for another user is sent nothing, and a preference changed during that wait is followed. IF that leaves the user with no Device, THEN THE System SHALL write nothing to the Sent_Log for them, so that a run later that day sends the Digest to a Device they have switched on since. (`src/server/reminders.test.ts`)

### Requirement 4: Sending a push message

**User Story:** As the operator, I want reminders to leave the house encrypted and signed, over outbound connections only.

#### Acceptance Criteria

1. WHEN the server first starts, THE System SHALL generate the VAPID_Keys and store them in `push_keys`; on every later start it SHALL load the stored pair. (`src/server/push.test.ts`)
2. THE `encryptPush()` function in `src/server/push.ts` SHALL encrypt a message for a Device with the `aes128gcm` scheme of RFC 8291, and SHALL reproduce the RFC's example message from the example's keys and salt. (`src/server/push.test.ts`)
3. WHEN a message is sent, THE System SHALL POST the encrypted body to the Device's endpoint with `Content-Encoding: aes128gcm`, a `TTL` of one day, and an `Authorization: vapid` header carrying the public key and an ES256 token signed with the private key, whose audience is the endpoint's origin, whose expiry is within 24 hours, and whose subject is `VAPID_SUBJECT`, or `mailto:` and the Device owner's sign-in email when that is unset. (`src/server/push.test.ts`)
4. THE System SHALL give up on a Push_Service that has not answered within 10 seconds. (manual)
5. WHEN a Push_Service answers 404 or 410, THE System SHALL delete that Device. (`src/server/reminders.test.ts`, `src/server/routes/reminders.test.ts`)
6. THE System SHALL open no listener and no inbound route for push; the only new unauthenticated route is `/sw.js`, which holds no data. (`src/server/static.test.ts` for the route; the rest is manual)

### Requirement 5: Reminders API

**User Story:** As the browser, I need to read and change my reminder settings and my devices.

#### Acceptance Criteria

1. WHEN `GET /api/reminders` is called, THE System SHALL return the VAPID public key, the signed-in user's `leadDays` and `mutedKinds`, that user's Devices (id, label, endpoint and creation time), oldest first, as `devices`, and every other user's Devices (id, label, creation time and the owner's email, never the endpoint or keys), by owner, as `others`. (`src/server/routes/reminders.test.ts`)
2. WHEN a valid body is sent with PUT to `/api/reminders/preferences`, THE System SHALL store `leadDays` and `mutedKinds` on the signed-in user and respond 200 with them; IF the body fails the schema, THEN it SHALL respond 400 with a `fields` object and write nothing. (`src/server/routes/reminders.test.ts`)
3. WHEN a push subscription (`endpoint`, `keys.p256dh`, `keys.auth`) is posted to `/api/reminders/devices`, THE System SHALL store it as a Device of the signed-in user, labelled from the request's `User-Agent` by `deviceLabel()`, and respond 201 with the Device; WHEN the endpoint is already stored, THE System SHALL replace that Device's keys, label and user instead of adding a second. (`src/server/routes/reminders.test.ts`)
4. IF the endpoint is not an `https` address on a known Push_Service (`fcm.googleapis.com`, `push.services.mozilla.com`, `push.apple.com`, `notify.windows.com` or a subdomain of one), or a key is not the base64url text of a 65-byte point or a 16-byte secret, THEN THE System SHALL respond 400 with a `fields` object and store nothing, so that the server cannot be made to post to an address of the caller's choosing. (`src/server/routes/reminders.test.ts`)
5. WHEN DELETE is sent to `/api/reminders/devices/:id`, THE System SHALL remove the Device, whoever its owner is, and respond 204, so that any member can stop the reminders to a Device whose owner has left the household. (`src/server/routes/reminders.test.ts`)
6. WHEN POST is sent to `/api/reminders/devices/:id/test` for one of the signed-in user's own Devices, THE System SHALL send that Device a test notification that opens Settings and respond 204, letting the request wait for as long as the Push_Service is given to answer; IF the Push_Service answers 404 or 410, THEN it SHALL respond 410 with "This device is no longer subscribed. Turn reminders on again."; IF the Push_Service refuses or cannot be reached, THEN it SHALL respond 502 with a message naming the status. (`src/server/routes/reminders.test.ts`)
7. IF a Device id is not a positive integer or names no Device, or a test names another user's Device, THEN THE System SHALL respond 404 with "Device not found". (`src/server/routes/reminders.test.ts`)
8. THE System SHALL wrap every route in this requirement in `authed()` and refuse unauthenticated calls with 401. (`src/server/app.test.ts`)
9. THE `deviceLabel()` function in `src/shared/reminders.ts` SHALL name the browser and system from a `User-Agent`, such as "Chrome on Android" or "Safari on iPhone", and "Browser" when it recognises neither. (`src/shared/reminders.test.ts`)

### Requirement 6: Service worker

**User Story:** As a household member, I want a reminder to show even when Whiskerfile is closed, and to open the record when I tap it.

#### Acceptance Criteria

1. THE server SHALL serve the Service_Worker at `/sw.js` as JavaScript with `Cache-Control: no-cache`, so that its scope is the whole app and a new version is picked up. (`src/server/static.test.ts`)
2. WHEN a push message arrives, THE Service_Worker SHALL show a notification with the message's title and body and the app's icon, keeping the message's address with it. Every push shows a notification, as `userVisibleOnly` subscriptions require. (`src/web/sw.test.ts`)
3. WHEN a notification is tapped, THE Service_Worker SHALL close it and open the address it carries in a window of the app. (`src/web/sw.test.ts`)

### Requirement 7: Reminders in Settings

**User Story:** As a household member, I want to switch reminders on for the device in my hand, check that they arrive, and choose what I am reminded of.

#### Acceptance Criteria

1. THE Settings screen SHALL show a **Reminders** card. IF the browser has no service workers, no Push API or no notifications, THEN the card SHALL say so, and say that on an iPhone or iPad Whiskerfile must first be added to the Home Screen and opened from there, and offer no switch. (`src/web/components/reminders-settings.test.tsx`)
2. WHEN **Turn on** is pressed, THE card SHALL ask for the notification permission in the same press, register the Service_Worker, subscribe with the VAPID public key and `userVisibleOnly`, replacing any subscription the browser already held, and post the subscription to the server; the card then reads "Reminders are on for this device". (`src/web/components/reminders-settings.test.tsx`)
3. IF the permission is refused or already blocked, THEN THE card SHALL say that notifications are blocked for Whiskerfile in the browser's settings, store nothing, and disable **Turn on**; IF the prompt is closed without an answer, THEN it SHALL say that notifications were not allowed and leave **Turn on** usable. (`src/web/components/reminders-settings.test.tsx`)
4. WHILE reminders are on for this device, THE card SHALL offer **Send a test**, which calls the test route and confirms it was sent or shows the server's message, and **Turn off**, which unsubscribes the browser and deletes the Device. (`src/web/components/reminders-settings.test.tsx`)
5. THE card SHALL judge "on for this device" by whether the browser's own subscription endpoint is among the user's Devices, so a Device removed elsewhere or by the server reads as off. (`src/web/components/reminders-settings.test.tsx`)
6. THE card SHALL offer a checkbox for each Reminder_Kind, checked unless muted, and a **First reminder** choice of Lead_Days ("On the day only", "1 day before", and so on), each saved as it is changed, and SHALL say that they apply to all of the person's devices. (`src/web/components/reminders-settings.test.tsx`)
7. WHEN the user has Devices, THE card SHALL list them with their label and the date they were added, mark this device, and offer **Remove** on each other one. WHEN other people have Devices, THE card SHALL list those under "Other people's devices" with their owner's email and **Remove**, and say that a Device keeps getting reminders after its owner can no longer sign in. (`src/web/components/reminders-settings.test.tsx`)
8. THE card SHALL work at 360 px and 1440 px wide. (manual)

### Requirement 8: Configuration

**User Story:** As the operator, I want reminders to follow my household's clock with nothing to set up.

#### Acceptance Criteria

1. THE System SHALL read `REMINDER_CRON` (default `0 8 * * *`) and `VAPID_SUBJECT` (default empty) in `src/server/config.ts`, and the compose `app` service SHALL pass both, beside `TZ`. (manual)
2. THE README and `.env.example` SHALL describe both variables, that `TZ` decides the day reminders are worked out for, and what an iPhone needs. (manual)

## Diagrams

### Data Model

```mermaid
erDiagram
    users ||--o{ push_devices : "userId (cascade)"
    users ||--o{ reminder_log : "userId (cascade)"
    users {
        integer reminderLeadDays
        text reminderMutedKinds
    }
    push_devices {
        integer id PK
        integer userId FK
        text endpoint UK
        text p256dh
        text auth
        text label
        integer createdAt
    }
    reminder_log {
        integer id PK
        integer userId FK
        text eventKey
        text eventDate
        text stage
        text sentOn
    }
    push_keys {
        integer id PK
        text publicKey
        text privateKey
    }
```

### Data Flow

```mermaid
flowchart LR
    cron["Bun.cron<br/>REMINDER_CRON"] --> job["sendReminders<br/>(Server_Today)"]
    db[("pets, vaccinations,<br/>medications, appointments")] --> events["calendarEvents"]
    events --> job
    job --> due["dueReminders<br/>per user"]
    due --> log[("reminder_log")]
    log --> digest["digest"]
    digest --> push["encrypt and sign"]
    push -->|"HTTPS POST, outbound"| service["Push service"]
    service --> sw["Service worker"]
    sw --> note["Notification"]
    note -->|tap| record["Record in the app"]
```

### Subscribing a device

```mermaid
sequenceDiagram
    actor Person
    participant Card as Settings card
    participant Browser
    participant API as Whiskerfile API
    participant Service as Push service
    Person->>Card: Turn on
    Card->>Browser: requestPermission
    Browser-->>Card: granted
    Card->>Browser: register sw.js and subscribe
    Browser->>Service: create subscription
    Service-->>Browser: endpoint and keys
    Card->>API: POST /api/reminders/devices
    API-->>Card: 201 Device
    Person->>Card: Send a test
    Card->>API: POST devices/:id/test
    API->>Service: encrypted message
    Service-->>Browser: push
    Browser-->>Person: notification
```

### State Machine: a Reminder

```mermaid
stateDiagram-v2
    [*] --> Due: event enters the window
    Due --> Logged: row written to reminder_log
    Logged --> Sent: a device accepts the digest
    Logged --> Due: no device accepts, row removed
    Sent --> [*]
```

## Constraints

- Events and statuses come from `calendarEvents()`; reminders add no rule of their own about what is due, and derive no date. The app never invents medical facts: Lead_Days is a notification preference, not a schedule.
- `calendarEvents()` returns nothing for a Deceased_Pet, so nothing is reminded for one.
- A new Calendar_Event kind becomes remindable by adding its label to `REMINDER_KINDS`. Any kind other than `appointment` opens the pet's Health tab.
- Preferences live on the `users` row (`reminder_lead_days`, `reminder_muted_kinds`), Devices in `push_devices`, the Sent_Log in `reminder_log`, and the VAPID_Keys in `push_keys`, so a restored backup keeps every subscription working. Rows of `reminder_log` are never pruned; it grows by a few rows a day.
- The Sent_Log is read and written for a user with no asynchronous step between and before any network call, and its rows go in with one statement, so two overlapping runs cannot both send a Reminder and a crash cannot leave half a Digest logged.
- The push sender is injected (`push.send` in the route context), so no test opens a listener or calls a Push_Service; the real sender (`webPush()`) takes its `fetch` as an argument for the same reason.
- No new dependency: `jose` signs the VAPID token and Web Crypto does ECDH, HKDF and AES-GCM.
- A message's content is encrypted for the Device (RFC 8291); the Push_Service sees only the endpoint, the size and the VAPID token, whose subject is the contact address above.
- Every `/api/*` handler is wrapped in `authed()` and listed in the 401 checks in `src/server/app.test.ts`. A person reads and changes only their own preferences, and subscribes and tests only their own Devices; like every other record in the app, a Device can be removed by any signed-in member.
- Every screen works at desktop and phone widths; the UI is dark only.

## Correctness Properties

### Property 1: A reminder is sent at most once

*For any* sequence of job runs over any dates, with any restarts between them, the messages a Push_Service accepted for one user never contain the same event key, event date and Stage twice.

**Validates: Requirements 3.2, 3.3, 3.4**

### Property 2: At most one digest per person per day

*For any* number of runs of the job for one date, each Device of a user is sent at most one Digest that a Push_Service accepts.

**Validates: Requirements 3.1, 3.3**

### Property 3: Nothing for a pet that has passed away

*For any* records, no Digest names a pet with a non-null `deceasedOn`.

**Validates: Requirements 3.5**

### Property 4: Reminders follow the window

*For any* event date D, date T and Lead_Days N, `dueReminders()` returns a `day` Reminder exactly when D equals T, an `ahead` Reminder exactly when T < D and D is at most N days after T, and nothing otherwise.

**Validates: Requirements 1.1, 1.2**

### Property 5: Only the device can read a message

*For any* message and Device keys, the body `encryptPush()` produces decrypts to the message with the Device's private key and authentication secret, following RFC 8291.

**Validates: Requirements 4.2**

### Property 6: Nobody can push to another person's device

*For any* two users, neither is given the endpoint or keys of the other's Devices, and neither can send a test to one; either can remove one.

**Validates: Requirements 5.1, 5.5, 5.7**

## Out of Scope

- Google Calendar sync and any other calendar export; a separate future feature.
- An email fallback, SMS, or any channel other than Web Push.
- A reminder on the day a medication's supply starts to count as low. The `supply` kind ("Medication supplies running out") reminds of the day the supply is estimated to run out (calendar spec, Requirement 4.10), within the person's Lead_Days and on the day, like any other kind (`src/shared/reminders.test.ts`); the days of warning entered on the medication drive the Health tab and dashboard warnings only.
- Repeated reminders for something overdue, and catching up a day the server was down for: an event's `day` Reminder is sent only on its day. The Calendar's "Needs attention" list shows what is late.
- A time of day or Lead_Days per person, per pet or per kind, and a household time zone other than the server's `TZ`.
- Snoozing, or acting on a reminder from the notification itself.
- Re-subscribing a browser whose push subscription its Push_Service replaced (`pushsubscriptionchange`): the old Device is removed when its endpoint answers 404 or 410, and the person turns reminders on again in Settings.
- Removing a person's Devices automatically when they are taken off the Access policy, or after a period without signing in (see the Introduction); a member removes them in Settings.
- Rotating the VAPID_Keys.
