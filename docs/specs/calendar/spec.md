# Requirements Document: Calendar

## Introduction

What is coming up for a household's pets was scattered: vaccine due dates on each pet's Health tab and dashboard card, a medication's last day on its own row, and the next vet visit nowhere at all. The Calendar is one screen, in the main navigation, that lists those dates for every living pet, with the medication doses the household has logged as given, a month at a time (a month grid on wide screens and an agenda list on phones) or one day at a time, laid out by the clock, with the things that are already late called out above it.

The Calendar holds one new record type, the appointment: a day, an optional time, a vet and a reason for a visit that has not happened yet. Once the day comes, an appointment is turned into a vet visit, with the visit form already filled in from it.

Three decisions shape the feature:

- The Calendar shows only dates the household typed. A vaccine's due date comes from the certificate, a course's last day from its stop date, an appointment from its own form. Two dates are worked out. One is a medication's next dose: for a repeating medication, the interval the household entered after the last dose they logged (health-records spec, Requirement 12); for a course with doses per day, the next day that still wants a dose (health-records spec, Requirement 14). The other is the day a medication's supply runs out, from the quantity the household counted, the amount per dose and the doses per day they entered (health-records spec, Requirement 15). The app never invents medical facts, so nothing here invents a schedule.
- Statuses depend on today's date, and the server runs in UTC. As with health statuses, the API returns raw rows and the browser computes every Calendar event and status from `localToday()`. The server never reads its clock to decide what is late. (The daily reminders are the one place the server calls `calendarEvents()` itself, with the date in its configured time zone; see the reminders spec.)
- An iCalendar (`.ics`) feed is not built. A calendar app cannot sign in through Cloudflare Access, so a feed would need a route outside Access protected only by a token in its address, which is a second way into the household's records. Reminders come from the app itself (`docs/specs/reminders/spec.md`).

Health records, visits, vets and pet profiles have their own specs and appear here only where the Calendar meets them. Where a criterion is proven by a test, the test file is named. Criteria checked only by hand are marked "(manual)".

## Glossary

- **Appointment**: a row in `appointments`: a pet, a date, and optionally a time, a vet (a link to a saved vet, see `docs/specs/vets/spec.md`), a reason and notes.
- **Calendar_Data**: the body of `GET /api/calendar`: every pet, vaccine dose, medication course with a stop date, a repeat interval or doses per day, and Appointment, as stored.
- **Logged_Dose**: a dose in a medication's dose log as `GET /api/calendar/doses` returns it: id, medication id, pet id, drug, date, time and the amount given.
- **Given_Doses**: the doses of one medication logged for one pet on one day, computed in the browser by `givenDoses()` in `src/shared/calendar.ts` from the Logged_Doses of a Month. It is history: it has no Event_Status and is not a Calendar_Event.
- **Calendar_Event**: one dated item computed in the browser by `calendarEvents()` in `src/shared/calendar.ts`. Its kind is `vaccine`, `medication`, `dose`, `supply` or `appointment`.
- **Event_Status**: `overdue`, `past`, `today` or `upcoming`, computed for a Calendar_Event from Local_Today.
- **Latest_Dose**, **Deceased_Pet**, **Local_Today**, **Repeat_Interval**, **Doses_Per_Day**, **Last_Dose**, **Next_Dose**, **Amount_Per_Dose**, **Refills_Remaining**, **Warning_Days**, **Quantity_On_Hand**, **Run_Out_Date**, **Supply_Status**: as in `docs/specs/health-records/spec.md`.
- **Month**: a calendar month written `YYYY-MM`.
- **Day view**: the Calendar screen showing one day, named by the address's `day` parameter (`YYYY-MM-DD`), in place of the Month grid and the Agenda.
- **Calendar screen**: `/calendar`. **Month grid**: its week-by-week table of the chosen Month. **Agenda**: its list of the chosen Month's days that have events.

## Requirements

### Requirement 1: Appointment validation

**User Story:** As a household member, I want to book a visit with only what I know so far, so that an appointment made by phone takes a moment to enter.

#### Acceptance Criteria

1. THE `appointmentInput` schema in `src/shared/calendar.ts` SHALL require a date that is a real calendar date in `YYYY-MM-DD` form, past or future, with the message "Use a valid date". (`src/shared/calendar.test.ts`)
2. THE schema SHALL accept a time written `HH:MM` on the 24-hour clock, from `00:00` to `23:59`, and store an empty or null time as no time; anything else is refused with "Use a valid time". (`src/shared/calendar.test.ts`)
3. THE schema SHALL accept an optional reason (up to 200 characters) and notes (2,000), trimming each and storing a blank one as null, and a `vetId` that is a saved vet's id or null. (`src/shared/calendar.test.ts`)

### Requirement 2: Appointments API

**User Story:** As a household member, I want to add, change and cancel appointments, so that the Calendar matches what is booked.

#### Acceptance Criteria

1. WHEN a valid body is posted to `/api/pets/:id/appointments`, THE System SHALL store the Appointment with the pet id, the signed-in user as author and the creation time, and respond 201 with the stored row. (`src/server/routes/calendar.test.ts`)
2. WHEN a valid body is sent with PUT to `/api/appointments/:id`, THE System SHALL replace every editable field, keep the Appointment on its pet, set `updatedAt` and respond 200 with the updated row. (`src/server/routes/calendar.test.ts`)
3. WHEN DELETE is sent to `/api/appointments/:id`, THE System SHALL remove the Appointment and respond 204. (`src/server/routes/calendar.test.ts`)
4. IF the pet or Appointment does not exist, or the id is not a positive integer, THEN THE System SHALL respond 404 with "Pet not found" or "Appointment not found". (`src/server/routes/calendar.test.ts`)
5. IF a body fails the schema, THEN THE System SHALL respond 400 with a `fields` object keyed by field name; IF it names a `vetId` that is not a saved vet, THEN THE System SHALL respond 400 with `vetId: "Unknown vet"`. Neither writes anything. (`src/server/routes/calendar.test.ts`)
6. WHEN a pet is deleted, THE database SHALL remove its Appointments; WHEN a vet is deleted, THE database SHALL keep the Appointments that named it and clear their `vetId`. (`src/server/routes/calendar.test.ts`)
7. THE System SHALL wrap every route in this spec in `authed()` and refuse unauthenticated calls with 401. (`src/server/app.test.ts`)

### Requirement 3: Calendar data

**User Story:** As the browser, I need every pet's dated records in one response, so that I can build the Calendar from the user's own date.

#### Acceptance Criteria

1. WHEN `GET /api/calendar` is called, THE System SHALL return Calendar_Data: `pets` (id, name, chart colour and `deceasedOn`) in case-insensitive name order; `vaccinations` (id, pet id, vaccine, date given and due date) for every dose; `medications` (id, pet id, drug, start date, end date, `repeatEvery`, `repeatUnit`, `dosesPerDay`, `asNeeded`, `amountPerDose`, `refillsRemaining`, `supplyWarnDays`, `supplyWarnAmount`, the Last_Dose as `lastDose`, the Quantity_On_Hand as `supply` (`{ date, quantity, dosesSince }`, or null) and, as `doseDates`, the date of every dose logged for a course with Doses_Per_Day, oldest first, empty for any other) for every course that has an end date, a Repeat_Interval or Doses_Per_Day or is given as needed (which puts nothing on the Calendar by itself: `docs/specs/health-records/spec.md`, Requirement 21.8); and `appointments` (id, pet id, date, time, vet id, reason and notes) for every Appointment. (`src/server/routes/calendar.test.ts`)
2. THE response SHALL carry no status and no computed date (a Last_Dose, the dates of the doses logged and a Quantity_On_Hand are stored; the Next_Dose and the Run_Out_Date are not sent), and the server SHALL NOT read its own clock to build it. (`src/server/routes/calendar.test.ts` for the body; the clock is manual)

### Requirement 4: Calendar events

**User Story:** As a household member, I want one list of what is due, ending and booked across my pets, judged from my own date.

#### Acceptance Criteria

1. THE `calendarEvents()` function SHALL return one `vaccine` event for each Latest_Dose that has a due date, dated on that due date and titled "{vaccine} due", using `vaccineStatus()` so that a dose superseded by a newer dose of the same vaccine never produces an event. (`src/shared/calendar.test.ts`)
2. THE function SHALL return one `medication` event for each course with an end date, dated on that end date and titled "{drug}: last day". (`src/shared/calendar.test.ts`)
3. THE function SHALL return one `appointment` event for each Appointment, on its date and with its time, titled with its reason, or "Appointment" when it has none. (`src/shared/calendar.test.ts`)
4. THE function SHALL return no event of any kind for a Deceased_Pet, whatever its date of passing. (`src/shared/calendar.test.ts`)
5. THE function SHALL set each event's Event_Status from the `today` it is given and nothing else: `today` when the event's date is that day, `upcoming` when it is later; when it is earlier, `overdue` for a `vaccine`, `dose`, `supply` or `appointment` event and `past` for a `medication` event, and `past` too for a `dose` event of a course whose end date is before that `today`. (`src/shared/calendar.test.ts`)
6. THE function SHALL order events by date, then with untimed events before timed ones and earlier times first, then by pet name, then by title. (`src/shared/calendar.test.ts`)
7. THE `monthWeeks()` function in `src/shared/dates.ts` SHALL return the whole weeks that cover a Month, each of seven consecutive dates starting on the given weekday, so the first and last weeks may hold days of the neighbouring months. (`src/shared/dates.test.ts`)
8. THE function SHALL return one `dose` event for each course that has a Next_Dose (`nextDoseDue()`: the Last_Dose plus the Repeat_Interval, the start date while no dose is logged, and none when that falls after the course's end date), dated on it and titled "{drug} due". (`src/shared/calendar.test.ts`)

9. THE function SHALL return one `dose` event, with the same key, for each course with Doses_Per_Day that has a next daily dose (`nextDailyDose()`, health-records spec Requirement 14.8: the last day a dose was logged while that day is short of its doses, the day after once it has them all, the start date while none is logged, and none after the course's end date). Its Event_Status follows criterion 5, so a course in progress with nothing logged since an earlier day is `overdue`, and one that has ended is `past`. A course has a Repeat_Interval or Doses_Per_Day, never both, so it has at most one `dose` event. WHEN the day the event is dated on already has doses logged, its title SHALL be "{drug} due ({given} of {Doses_Per_Day} given)", so that a dose just logged is seen to have counted; otherwise it is "{drug} due". (`src/shared/calendar.test.ts`)

10. THE function SHALL return one `supply` event for each course that has a Supply_Status (`supplyStatus()`, health-records spec Requirement 15: none without Doses_Per_Day, an Amount_Per_Dose and a Quantity_On_Hand, none once the course has ended, and none when the supply lasts through the course's end date), dated on its Run_Out_Date, keyed `supply-{course id}` and titled "{drug} runs out", whether or not the course has Warning_Days. A supply that has run out is `overdue` until a refill or a count moves the date. (`src/shared/calendar.test.ts`)

### Requirement 5: Calendar screen

**User Story:** As a household member, I want to look at any month and see at a glance what is late, on my desktop and on my phone.

#### Acceptance Criteria

1. THE navigation SHALL offer **Calendar** after Pets, in the sidebar and in the phone's bottom tabs. (manual)
2. THE Calendar screen SHALL call `calendarEvents()` with Local_Today, read again each minute and whenever the tab is shown again, so that a screen left open over midnight moves on to the new day, and SHALL show the Month named by the address's `month` parameter. WHEN the address names neither a Month nor a real date in `day`, THE screen SHALL show the Day view (Requirement 9) of Local_Today, so the Calendar opens on today and a screen left open on that address moves on at midnight. (`src/web/routes/calendar.test.tsx`)
3. THE screen SHALL offer **Previous month** and **Next month**, a **Today** button that returns to the Month of Local_Today, and the chosen Month's name as its heading; each adds a step to the address's history and names its Month in the address, so a Month can be bookmarked and Back returns to the Month before. (`src/web/routes/calendar.test.tsx`)
4. THE screen SHALL offer a pet filter listing "All pets" and each living pet. WHEN a pet is chosen, THE screen SHALL show only that pet's events, in the Month and in the overdue list, and keep the choice in the address's `pet` parameter, replacing the address rather than adding a step to its history. (`src/web/routes/calendar.test.tsx`)
5. WHEN any event is `overdue`, THE screen SHALL list every such event above the Month under "Needs attention", whatever Month is shown, oldest first, each with its date and a danger badge reading "Overdue" for a vaccine or a dose, "Ran out" for a supply, or "Not recorded" for an Appointment; with none it SHALL show no such block. (`src/web/routes/calendar.test.tsx`)
6. WHEN the main content area is wide (`@3xl/main`), THE screen SHALL show the Month grid: one column per weekday, starting on the first day of the week in the browser's locale (Monday when the browser does not say), with each day's events in the cell, Local_Today's day number highlighted and the days of neighbouring months dimmed and empty. (manual)
7. WHEN the main content area is narrower, THE screen SHALL show the Agenda instead: each day of the Month that has events, in date order, as a heading with the weekday and date followed by its events; with no events in the Month it SHALL say "Nothing this month." (`src/web/routes/calendar.test.tsx` for the list and the empty message; the breakpoint is manual)
8. THE Agenda and the "Needs attention" list SHALL show each event with its pet's name and chart colour, its title, its time when it has one, and its Event_Status: a danger badge when `overdue`, a "Today" badge when `today`, and a muted title when `past`. THE Month grid SHALL show each event as one line with its pet's chart colour, its time and its title, in the danger colour when `overdue` and muted when `past`, with the pet's name as its tooltip and in its accessible name. (manual)
9. THE screen SHALL make each event open the record it came from: a `vaccine`, `medication`, `dose` or `supply` event leads to that pet's Health tab (where a dose is marked as given and a refill or count is recorded), and an `appointment` event opens the Appointment form. WHEN the address carries `appointment={id}` for a living pet's Appointment, as a reminder's does, THE screen SHALL open that Appointment's form, and SHALL drop the parameter, replacing the address, when the form closes. (`src/web/routes/calendar.test.tsx`)
10. THE screen SHALL work at 360 px and 1440 px wide. (manual)

### Requirement 6: Appointment form

**User Story:** As a household member, I want to book, move and cancel an appointment from the Calendar.

#### Acceptance Criteria

1. THE Calendar screen SHALL offer **Add appointment** when the household has a living pet, opening a dialog titled "Add appointment"; opening an Appointment SHALL use "Edit appointment". (`src/web/routes/calendar.test.tsx`)
2. THE form on the Calendar screen SHALL offer the living pets, pre-selected to the filtered pet if there is one, a date pre-filled with Local_Today, an optional time, a vet picker (vets spec, Requirement 6), a reason and notes. WHEN editing, THE pet SHALL be shown but not changeable. (manual)
3. WHEN the user saves, THE form SHALL validate with the `appointmentInput` schema the server uses and mark each failing field, with "Check the highlighted fields." beside the actions; field errors the server returns SHALL be shown the same way (manual). IF the date or time is half typed, THEN THE form SHALL mark it and save nothing, rather than store it as empty. (`src/web/routes/forms.test.tsx`)
4. WHEN editing, THE form SHALL offer Delete with a second, confirming press. (manual)
5. WHEN a save or delete succeeds, THE dialog SHALL close once Calendar_Data has been refetched, unless it was cancelled meanwhile. WHEN the dialog closes for any reason, a cancel included, THE screen SHALL refetch Calendar_Data, so that an Appointment another device has already recorded or deleted stops being listed. (`src/web/routes/calendar.test.tsx`)

### Requirement 7: Turning an appointment into a vet visit

**User Story:** As a household member back from the clinic, I want the appointment to become the visit's record, so that I don't retype it and it stops showing as booked.

#### Acceptance Criteria

1. WHILE the date in the form of an Appointment being edited is Local_Today or earlier, THE Appointment form SHALL offer **Record the visit**. (`src/web/routes/calendar.test.tsx`)
2. WHEN **Record the visit** is pressed, THE form SHALL validate as it does on Save and, when valid, THE dialog SHALL show the visit form (visits-and-files spec) titled "Add vet visit", as a vet visit pre-filled with the date, vet, reason and notes as the Appointment form then reads, saved or not. (`src/web/routes/calendar.test.tsx`)
3. THE bodies of `POST /api/pets/:id/entries` and `PUT /api/entries/:id` SHALL accept an optional `appointmentId`. WHEN one is given, THE System SHALL save the visit and delete that Appointment in one transaction. (`src/server/routes/calendar.test.ts`)
4. IF `appointmentId` names no Appointment, or one that belongs to another pet, THEN THE System SHALL respond 400 with `appointmentId: "Unknown appointment"` and write nothing. (`src/server/routes/calendar.test.ts`)
5. IF the server refuses the visit's `appointmentId`, THEN THE visit form SHALL say "This appointment has already been recorded or deleted. Cancel and check the pet's timeline." in place of "Check the highlighted fields." (`src/web/routes/calendar.test.tsx`)
6. WHEN the visit is saved, THE Calendar screen SHALL no longer show the Appointment, and the visit SHALL appear on the pet's timeline. (`src/web/routes/calendar.test.tsx` for the Calendar; the timeline is manual)

### Requirement 8: Appointments on the pet's page

**User Story:** As a household member looking at one pet, I want its booked visits in front of me and to book another without leaving, so that the pet's page says what is next as well as what has happened.

#### Acceptance Criteria

1. THE Timeline tab of a pet's page SHALL list the pet's Appointments under "Appointments", above the timeline, soonest first, each with its reason (or "Appointment"), date, time when it has one, and vet as a link to the vet's page; with none it SHALL show no such block (manual). IF the Appointments cannot be read, THEN it SHALL say so with the server's message and offer **Try again**. (`src/web/routes/calendar.test.tsx`)
2. THE list SHALL mark an Appointment before Local_Today with a danger badge "Not recorded" and one on Local_Today with "Today", and SHALL show neither for a Deceased_Pet, whose Appointments stay listed so they can be deleted. (`src/web/routes/calendar.test.tsx` for the badges; a Deceased_Pet is manual)
3. WHEN an Appointment in the list is pressed, THE pet's page SHALL open the Appointment form (Requirement 6) with **Record the visit** (Requirement 7). (`src/web/routes/calendar.test.tsx`)
4. THE "Add record" chooser SHALL offer **Appointment**, opening the Appointment form for that pet. (`src/web/routes/calendar.test.tsx`)
5. THE Appointment form SHALL show its pet field only when there is more than one pet to choose from, so not on a pet's page. (`src/web/routes/calendar.test.tsx`)
6. WHEN an Appointment is saved, deleted or recorded as a visit from the pet's page, THE list SHALL show the change without a reload. (`src/web/routes/calendar.test.tsx`)
7. THE list SHALL judge "Not recorded" and "Today" from Local_Today, read again each minute and whenever the tab is shown again, as the Calendar screen does. (manual)

### Requirement 9: Doses given

**User Story:** As a household member, I want to see what each pet was given on a day, so that I can tell a dose was logged and nobody gives it twice.

#### Acceptance Criteria

1. WHEN `GET /api/calendar/doses?month={Month}` is called, THE System SHALL return the Logged_Doses dated in that Month, for any medication, oldest day first, then by time with an untimed dose first, with no status; IF `month` is not a Month, THEN it SHALL respond 400 with "Name a month as YYYY-MM". The Month is the one the browser shows, so the server reads no clock, and the dose log is kept out of Calendar_Data, which the reminders and a pet's page read too. THE Calendar screen SHALL read the Month shown, or the Month of the day in the Day view, and WHILE that Month's Logged_Doses are being read it SHALL say "Loading the doses given…" and SHALL NOT say "Nothing on this day." or "Nothing this month.", so that a day is never called empty before its doses are known; IF they cannot be read, THEN it SHALL show the server's message and still neither of the two. (`src/server/routes/calendar.test.ts`, `src/server/app.test.ts`; `src/web/routes/calendar.test.tsx` for the loading note)
2. THE `givenDoses()` function SHALL return one Given_Doses for each medication on each day it has a dose logged, with the pet, the drug and that day's doses (id, time and amount) earliest first, ordered by date, then pet name, then drug, and none for a Deceased_Pet. (`src/shared/calendar.test.ts`)
3. THE Agenda SHALL list a day's Given_Doses after that day's events, each with a tick, "{drug} given" (with "×{n}" for more than one dose), the pet's name and chart colour, and each dose's time and amount as far as they were kept; a day with doses given and nothing due is listed too. THE Month grid SHALL show each as one muted line with a tick, the drug and "×{n}", with the pet and the times as its tooltip. (`src/web/routes/calendar.test.tsx` for the Agenda; the grid is manual)
4. Given_Doses SHALL follow the Month shown and the pet filter, SHALL never appear under "Needs attention", and SHALL lead to the pet's Health tab, where a dose is corrected. (`src/web/routes/calendar.test.tsx`)
5. THE screen SHALL offer a **Month** and **Day** switch. WHEN the address's `day` parameter is a real date, or the address names no Month either (Requirement 5.2), THE screen SHALL show the Day view in place of the Month grid and the Agenda, on phones and wide screens alike: that day's weekday and date as the heading, and one list of the day's events and of each dose given that day (one line a dose, with its pet, drug and amount), those with no time first and the rest in time order with the time beside each, or "Nothing on this day." The "Needs attention" block and the pet filter stay as they are. (`src/web/routes/calendar.test.tsx`)
6. In the Day view **Previous day** and **Next day** SHALL step one day and **Today** SHALL show Local_Today, each adding a step to the address's history, and Local_Today SHALL be left out of the address, so the bare address is always today; **Month** SHALL return to the Month that day is in. **Day** SHALL open Local_Today while its Month is shown, otherwise the first day of the Month shown. A day's number in the Month grid and a day's heading in the Agenda SHALL open that day. (`src/web/routes/calendar.test.tsx`; the Agenda heading is manual)

## Diagrams

### Data Model

```mermaid
erDiagram
    pets ||--o{ appointments : "petId (cascade)"
    vets ||--o{ appointments : "vetId (set null)"
    users ||--o{ appointments : createdBy
    appointments {
        integer id PK
        integer petId FK
        text date
        text time
        integer vetId FK
        text reason
        text notes
        integer createdBy FK
        integer createdAt
        integer updatedAt
    }
```

### Data Flow

```mermaid
flowchart LR
    db[("vaccinations, medications,<br/>medication_doses, medication_supplies,<br/>appointments, pets")] --> api["GET /api/calendar<br/>raw rows"]
    api --> events["calendarEvents<br/>(data, localToday)"]
    events --> attention["Needs attention"]
    events --> grid["Month grid"]
    events --> agenda["Agenda"]
    doses["GET /api/calendar/doses<br/>one month's logged doses"] --> given["givenDoses(doses, pets)"]
    given --> grid
    given --> agenda
```

### State Machine: an Appointment

```mermaid
stateDiagram-v2
    [*] --> Upcoming: date after today
    [*] --> Today: date is today
    [*] --> Overdue: date before today
    Upcoming --> Today: today reaches the date
    Today --> Overdue: today passes the date
    Today --> Visit: Record the visit
    Overdue --> Visit: Record the visit
    Upcoming --> [*]: deleted
    Today --> [*]: deleted
    Overdue --> [*]: deleted
    Visit --> [*]
```

## Constraints

- The app never invents medical facts: every Calendar date is one the household typed, the next dose that follows from an interval they entered and the last dose they logged, or the day a supply runs out by the quantity, amount per dose and doses per day they entered. No schedule, interval or quantity is built in.
- Events and statuses are computed by `calendarEvents()` in `src/shared/calendar.ts` from the `today` it is given; the Calendar screen passes `localToday()`. The server runs in UTC and returns raw rows.
- Dose events use the same `nextDoseDue()` as the Health tab and the dashboard, so the three agree on the date. A course's last day is its `medication` event, whether it was typed as a stop date or as a length (the length is stored as the stop date).
- A reminder feature reads `calendarEvents()`: a course's last day and its next daily dose are ordinary `medication` and `dose` events, so nothing about a course needs its own reminder. A supply running out is a `supply` event on its Run_Out_Date, the same date the Health tab and the dashboard show (`supplyStatus()`); a reminder feature that wants it adds `supply` to the kinds it reminds of.
- Vaccine events follow the dashboard's rules because they come from the same `vaccineStatus()`: the latest dose of each vaccine only, and none for a pet that has passed away.
- Appointments live in the `appointments` table (`src/server/db/schema.ts`): `pet_id` cascades on delete, `vet_id` is set null on delete. An Appointment turned into a visit is deleted; the visit is its record.
- An Appointment's time is the clock time at the clinic, stored as typed with no time zone, and shown in the browser's locale format.
- Every `/api/*` handler is wrapped in `authed()` and listed in the 401 checks in `src/server/app.test.ts`. Any signed-in user can read and change any Appointment.
- The Calendar screen and a pet's Appointments list read the same Calendar_Data, refetched each time either is opened and each time one of their dialogs closes.
- Every screen works at desktop and phone widths; layout follows the main content width (`@container` queries), not the viewport. The UI is dark only.

## Correctness Properties

### Property 1: Statuses come only from the given date

*For any* Calendar_Data and any two dates T1 and T2, `calendarEvents(data, T1)` and `calendarEvents(data, T2)` hold the same events with the same dates and titles, and differ only in Event_Status; an event dated D has status `today` exactly when D equals the given date, `upcoming` exactly when D is later, and `overdue` or `past` exactly when D is earlier.

**Validates: Requirements 3.2, 4.5, 5.2**

### Property 2: Only the latest dose is on the calendar

*For any* set of doses, the `vaccine` events of a living pet are exactly the entries of `vaccineStatus()` that have a due date: at most one per vaccine name as matched by `vaccineKey()`.

**Validates: Requirements 4.1**

### Property 3: Nothing for a pet that has passed away

*For any* Calendar_Data and any pet with a non-null `deceasedOn`, no Calendar_Event names that pet.

**Validates: Requirements 4.4, 5.4**

### Property 4: A recorded visit replaces its appointment

*For any* accepted visit save that names an `appointmentId`, afterwards the visit exists and the Appointment does not; *for any* refused one, both tables are unchanged.

**Validates: Requirements 7.3, 7.4**

### Property 5: A month's weeks cover it exactly once

*For any* Month and first weekday, `monthWeeks()` returns consecutive dates with no gap or repeat, every date of the Month appears once, and the first and last weeks each hold at least one date of the Month.

**Validates: Requirements 4.7, 5.6**

## Out of Scope

- An iCalendar (`.ics`) feed or any export to another calendar (see the Introduction).
- Notifications and reminders for Calendar events; they are the reminders feature (`docs/specs/reminders/spec.md`), which reads the same events.
- A second event on the day a supply starts to count as low; the Calendar marks the day it runs out, and the Health tab and the dashboard carry the warning.
- An event for each dose still to come of a course, or for each day of it; the Calendar shows the next day that wants a dose and the last day (and the doses already given, Requirement 9), and the Health tab and the dashboard show the day count and the doses missed.
- Events for the start of a medication, conditions, lab reports, birthdays, or past visits and weigh-ins; the pet's timeline is the history. Doses given are the one piece of history the Calendar shows.
- Correcting or logging a dose from the Calendar, and doses given in the reminders.
- Repeating appointments, appointments for several pets at once, an appointment's duration, and moving an Appointment to another pet.
- Appointments on the dashboard, the vet's page and the PDF health report, and other Calendar events on the pet's page (its Health tab already shows them).
- A week view, hour slots or durations in the Day view (it is a list in time order), and dragging an event to another day.
- Per-pet or per-user permissions and edit history.
