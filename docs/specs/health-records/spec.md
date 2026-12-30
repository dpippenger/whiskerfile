# Requirements Document: Health Records

## Introduction

Whiskerfile keeps three kinds of health record for each pet: vaccinations (one row per dose), medications (one row per course, with what its doses are measured in, the usual one, a log of the doses given with the amount and time of each, and the interaction rules the household enters between a pet's medications) and conditions (diagnoses, allergies, surgeries, dental work and anything else). The owner adds them from the pet's "Add record" menu, reviews them on the pet's Health tab, sees them on the pet's timeline, and gets warned on the dashboard when a vaccine or the next dose of a repeating medication is overdue or due soon, when a medication's supply is running low, or when the pet's latest lab report has results outside their printed range.

A hard project rule shapes this feature: the app never invents medical facts. It has no vaccine schedules, booster intervals or doses. A vaccine's next due date is typed by the user from the certificate or the clinic's reminder, vaccine names are free text with suggestions only, and strength and frequency are free text as printed on the label. The amounts offered for a dose are only the steps a pill or a syringe divides into, never a recommendation. Every status the app shows (overdue, due soon, current, upcoming, past, active, resolved) is derived only from dates the user entered.

A medication given on a repeating interval, such as a monthly flea treatment or a three-monthly wormer, follows the same rule. The household enters the interval (every N days, weeks or months, from the vet's instructions or the label; the app offers none) and logs each dose given. The one date the app works out is the next dose: the entered interval after the last dose logged.

A short course, such as ten days of an antibiotic, is a medication with a start and a stop date. The household can type the stop date or a length in days, and only the two dates are stored. While the course runs the app says which day it is on. If the household also enters how many doses a day the vet or the label says, each day's doses can be ticked off against that number and the doses missed on earlier days are counted. Everything here is arithmetic on what was entered: the two dates, the doses per day and the doses logged.

A medication's supply follows the same rule. The household enters the usual dose (half a pill is 0.5), the doses per day, the refills left on the prescription, how many days of warning they want, and, each time they refill or count, the quantity on hand and the day. From those the app estimates the day the supply runs out, warns on the Health tab and the dashboard once that day is within the warning days, and says the prescription needs renewing when no refills remain. No quantity, amount or number of warning days is built in.

A medication given as needed, such as a sedative before fireworks, has no schedule to estimate from. The household says so on the medication form, and its supply is counted from what they did: what is left is the quantity last entered less the usual dose for each dose logged since, and it is low once no more doses are left than a number they enter: ten doses of warning, where a daily medication has ten days. For any medication whose supply is kept, the app shows what should be left today, so that a count of the bottle can be checked against it and takes its place.

Several people may give medicine to the same pet, so each dose is logged with how much was given, the clock time and who gave it, and everyone sees today's doses on the Health tab. A dose is noted from any screen in a side panel that picks the pet, the medication, the amount and the time and shows what the pet was given in the last day. Rules between medications follow the hard rule too: the household enters, from the vet or the label, that two of a pet's medications are not to be given together or are to be kept a number of hours apart, and the app warns when a dose is logged against a rule. It knows no drug and no interaction of its own, and a warning can always be overruled.

Statuses depend on today's date. The server runs in UTC, so it never reads its own clock to decide what is due: the API returns raw records and the browser computes each status from `localToday()`, the user's own calendar date. The PDF report is the one place the server computes statuses, from the `today` the browser sends with the request (see the pdf-health-reports spec).

This spec covers the three record types, their validation and API, the Health tab and forms, the dashboard alert block with the server fields that feed it, and the timeline rows for lab reports, vaccinations, medications and conditions. Pet profiles, visits and files, lab results, PDF reports, AI lab import and the platform (auth, database, backups) have their own specs and appear here only as integration points.

## Glossary

- **Dose**: one vaccinations row: vaccine name, date given, optional next due date, lot, vet (a link to a saved vet, see `docs/specs/vets/spec.md`) and notes.
- **Course**: one medications row: drug, Dose_Unit, optional Usual_Dose, optional strength (`dose`) and frequency text, start date, optional end date, reason and notes.
- **Repeat_Interval**: a course's optional `repeatEvery` (a whole number from 1 to 999) and `repeatUnit` (`day`, `week` or `month`), both set or both empty. A course with one is a **Repeating_Medication**.
- **Given_Dose**: one `medication_doses` row: a course, the date it was given, its **Dose_Time** (the clock time it was given as `HH:MM`, 24-hour, in the giver's own time zone; none for a dose logged before times were kept), its **Dose_Amount** (how much was given, as text; none when not noted), optional notes, and the user who logged it. A course's **Dose_Log** is its Given_Doses; any number may share a date.
- **Fixed_Course**: a course with an end date. Its **Course_Length** is the number of days from its start date to its end date, both counted; it is never stored.
- **Doses_Per_Day**: a course's optional `dosesPerDay`, a whole number from 1 to 24 that the household enters. A course has a Repeat_Interval or Doses_Per_Day, never both.
- **As_Needed**: a course's `asNeeded`, true for a medication given when it is needed and on no schedule. An As_Needed course has neither a Repeat_Interval nor Doses_Per_Day.
- **Course_Status**: what `courseStatus()` gives a `current` course that has an end date or Doses_Per_Day (Requirement 14).
- **Last_Dose**: the latest date in a course's Dose_Log, or none.
- **Next_Dose**: the date `nextDoseDue()` gives a Repeating_Medication (Requirement 12).
- **Dose_Unit**: what a course's doses are measured in (`doseUnit`): `pill`, `ml`, `drop`, `application`, or `other` for one only described in words; none for a course added before units were kept. The first four are *measured*.
- **Amount_Per_Dose**: a course's optional `amountPerDose`, its usual amount in its Dose_Unit as the household enters it: a number above 0 with at most three decimals, so 0.5 is half a pill.
- **Usual_Dose**: the dose given unless told otherwise, as text: the Amount_Per_Dose in a measured Dose_Unit ("1/2 pill", "0.75 ml"), none for a measured course without one, and the strength text for any other course.
- **Refills_Remaining**: a course's optional `refillsRemaining`, a whole number from 0 to 99; empty when the household does not keep count.
- **Warning_Days**: a course's optional `supplyWarnDays`, a whole number from 1 to 365: how many days before the supply runs out it counts as low; empty for no warning.
- **Warning_Doses**: a course's optional `supplyWarnDoses`, a whole number from 1 to 9999: an As_Needed course's supply is low once no more whole Amount_Per_Doses than this are left; empty for no warning.
- **Supply_Entry**: one `medication_supplies` row: a course, a kind (`refill` or `count`), the date, the quantity on hand that day (0 or more, at most three decimals), and the user who recorded it. A course's **Supply_History** is its Supply_Entries.
- **Quantity_On_Hand**: the quantity and date of a course's latest Supply_Entry, by date and then by id.
- **Doses_Since**: how many of a course's Given_Doses were given after its latest Supply_Entry was made: those dated after it, and those dated on its day that were logged after it was (`dosesSince()` in `src/shared/supply.ts`).
- **Expected_On_Hand**: what `onHand()` in `src/shared/supply.ts` gives a course: what should be left of its Quantity_On_Hand as Local_Today begins (Requirement 21).
- **Run_Out_Date**: the date `runOutDate()` in `src/shared/supply.ts` gives a course (Requirement 15).
- **Supply_Status**: what `supplyStatus()` gives a course: its Run_Out_Date and whether the supply is `low`, is `out`, and needs the prescription renewed (`renew`) (Requirement 15); for an As_Needed course, no Run_Out_Date and what is `left` instead (Requirement 21).
- **Interaction_Rule**: one `medication_interactions` row: two courses of the same pet and `hoursApart`, a whole number of hours from 1 to 720 for a **Hours_Rule** (keep their doses that far apart), or empty for a **Never_Rule** (do not give the two together). One row is the rule for both courses.
- **Dose_Conflict**: an Interaction_Rule that a dose at a given date and Dose_Time breaks, with the other course's dose that breaks it (its date, Dose_Time and author), from `doseConflicts()` in `src/shared/interactions.ts` (Requirement 18).
- **Condition**: one conditions row with a Condition_Kind, title, date, optional resolved date and notes.
- **Condition_Kind**: one of `diagnosis`, `allergy`, `surgery`, `dental`, `other`, labelled Diagnosis, Allergy, Surgery, Dental, Other.
- **Vaccine_Key**: the name used to match doses of the same vaccine, from `vaccineKey()` in `src/shared/health.ts`.
- **Latest_Dose**: for each Vaccine_Key, the dose with the latest date given; on the same date, the one with the higher id.
- **Due_Status**: `overdue`, `due-soon` or none, computed for a Latest_Dose by `vaccineStatus()` and for a Next_Dose by `doseDue()`, both through `dueStatus()`.
- **Due_Soon_Window**: `DUE_SOON_DAYS` = 30 calendar days from today, inclusive.
- **Medication_State**: `current`, `upcoming` or `past`, computed by `medicationState()`.
- **Active_Condition**: a condition with no resolved date, or one resolved after today (`isActiveCondition()`).
- **Local_Today**: the browser's calendar date as `YYYY-MM-DD`, from `localToday()` in `src/shared/dates.ts`.
- **Deceased_Pet**: a pet whose `deceasedOn` date is set (set on the pet profile, see the pet-profiles spec).
- **Pet_Summary**: one element of `GET /api/pets`, the pet plus the fields the dashboard shows.
- **Flagged_Result**: a lab result that `flagResult()` (lab-results spec) marks `high` or `low`.

## Requirements

### Requirement 1: Vaccination validation

**User Story:** As an owner, I want each dose recorded exactly as it appears on the certificate, so that the record matches what the clinic gave.

#### Acceptance Criteria

1. THE `vaccinationInput` schema SHALL require a vaccine name of 1 to 80 characters after trimming, with the message "Enter the vaccine". (`src/shared/health.test.ts`)
2. THE `vaccinationInput` schema SHALL require a date given that is a real calendar date in `YYYY-MM-DD` form and no later than tomorrow in UTC — a later one is refused with "Can't be in the future" (`isFutureDate`, `src/shared/dates.ts`) — and accept an empty or null due date as no due date, however far ahead. (`src/shared/health.test.ts`, `src/shared/dates.test.ts` for the date check)
3. IF the due date is before the date given, THEN THE schema SHALL reject it on the `dueDate` field with "Must be on or after the date given". (`src/shared/health.test.ts`)
4. THE schema SHALL accept optional lot (up to 40 characters) and notes (up to 2000), trimming each and storing a blank one as null, and a `vetId` that is a saved vet's id or null. (manual; the vet link is proven in `src/server/routes/vets.test.ts`)
5. THE System SHALL accept any vaccine name the user types; the names FVRCP, Rabies, FeLV, DHPP, Bordetella, Leptospirosis, Lyme and Canine influenza (`VACCINE_SUGGESTIONS`) SHALL only be offered as suggestions. (manual)

### Requirement 2: Medication and condition validation

**User Story:** As an owner, I want medications and conditions recorded with their own dates, so that I can see what was given and what is still going on.

#### Acceptance Criteria

1. THE `medicationInput` schema SHALL require a drug name of 1 to 80 characters after trimming ("Enter the medication") and a valid start date, and accept optional strength as `dose` (60), frequency (60), reason (120) and notes (2000) as free text, blank stored as null. (`src/shared/health.test.ts`)
2. IF a course's end date is before its start date, THEN THE schema SHALL reject it on `endDate` with "Must be on or after the start date". (`src/shared/health.test.ts`)
3. THE `conditionInput` schema SHALL require a Condition_Kind, a title of 1 to 120 characters after trimming ("Enter a title") and a valid date, and accept optional resolved date and notes (2000); the date and resolved date are refused past tomorrow in UTC with "Can't be in the future", while a course's start and end dates may be in the future. (`src/shared/health.test.ts`)
4. IF a condition's resolved date is before its date, THEN THE schema SHALL reject it on `resolvedOn` with "Must be on or after the date". (`src/shared/health.test.ts`)
5. IF the kind is not a Condition_Kind, THEN THE API SHALL respond 400. (`src/server/routes/health.test.ts`)

6. THE `medicationInput` schema SHALL accept a Repeat_Interval: `repeatEvery` as a whole number from 1 to 999 ("Use a whole number from 1 to 999") with `repeatUnit` as `day`, `week` or `month`, and SHALL treat a body that leaves both out, as every body did before intervals existed, as no interval. IF only one of the two is set, THEN THE schema SHALL reject it on `repeatEvery` with "Enter both a number and days, weeks or months". (`src/shared/health.test.ts`)
7. THE `medicationDoseInput` schema SHALL require a date that is a real calendar date no later than tomorrow in UTC ("Can't be in the future") and accept optional notes (2000), trimmed, blank stored as null; a `time` of `HH:MM` from 00:00 to 23:59 ("Use a valid time", `isClockTime` in `src/shared/dates.ts`), blank or left out stored as none; an optional Dose_Amount as `dose` (60), trimmed, blank stored as null, where leaving it out is not the same as null (Requirements 3.10 and 19.9); and `override`, true or false, false when left out. (`src/shared/health.test.ts`, `src/shared/dates.test.ts`; the Dose_Amount in `src/server/routes/health.test.ts`)
8. THE `medicationInput` schema SHALL accept `dosesPerDay` as a whole number from 1 to 24 ("Use a whole number from 1 to 24") and SHALL treat a body that leaves it out, as every body did before it existed, as none. IF a body sets both `dosesPerDay` and a Repeat_Interval, THEN THE schema SHALL reject it on `dosesPerDay` with "Leave empty for a medication that repeats on an interval": a Repeating_Medication counts one dose every interval, Doses_Per_Day counts so many a day, and one Dose_Log cannot be read both ways. (`src/shared/health.test.ts`; the API's answer in `src/server/routes/health.test.ts`)

9. THE `medicationInput` schema SHALL accept `amountPerDose` as a number from 0.001 to 10,000 with at most three decimals ("Use a number above 0, with up to 3 decimals"), `refillsRemaining` as a whole number from 0 to 99 ("Use a whole number from 0 to 99") and `supplyWarnDays` as a whole number from 1 to 365 ("Use a whole number of days from 1 to 365"), and SHALL treat a body that leaves them out, as every body did before they existed, as none. An `amountPerDose` needs no `dosesPerDay`: it is the Usual_Dose too. It SHALL accept `doseUnit` as one of the Dose_Units, refusing any other on `doseUnit`, and treat a body that leaves it out as none. (`src/server/routes/health.test.ts`)
10. THE `medicationSupplyInput` schema SHALL require a kind of `refill` or `count`, a date that is a real calendar date no later than tomorrow in UTC ("Can't be in the future"), and a quantity from 0 to 100,000 with at most three decimals ("Use a number from 0, with up to 3 decimals"). (`src/server/routes/health.test.ts`)
11. THE `medicationInput` schema SHALL accept `interactions`, a list of at most 100 rules, each a `medicationId`, `hoursApart` as a whole number from 1 to 720 ("Use a whole number of hours from 1 to 720") or null for a Never_Rule, and `remove`, true to take the rule with that medication away and false when left out, and SHALL refuse a list that names one medication twice on `interactions` with "One rule for each medication". A body that leaves `interactions` out, as every body did before rules existed, says nothing about the course's rules. (`src/server/routes/health.test.ts`)

### Requirement 3: Health records API

**User Story:** As an owner, I want to add, edit and delete health records, so that the record stays correct over time.

#### Acceptance Criteria

1. WHEN a valid body is posted to `/api/pets/:id/vaccinations`, `/api/pets/:id/medications` or `/api/pets/:id/conditions`, THE System SHALL store the record with the pet id, the signed-in user as author and the creation time, and respond 201 with the stored row. (`src/server/routes/health.test.ts`)
2. WHEN a valid body is sent with PUT to `/api/vaccinations/:id`, `/api/medications/:id` or `/api/conditions/:id`, THE System SHALL replace every editable field, keep the record on its pet, and respond 200 with the updated row. (`src/server/routes/health.test.ts`)
3. WHEN DELETE is sent to one of those record paths, THE System SHALL remove the record and respond 204. (`src/server/routes/health.test.ts`)
4. IF the pet or record does not exist, or the id is not a positive integer, THEN THE System SHALL respond 404 with "Pet not found", "Vaccination not found", "Medication not found" or "Condition not found". (`src/server/routes/health.test.ts`)
5. IF a body fails its schema, THEN THE System SHALL respond 400 with a `fields` object keyed by field name (`src/server/routes/health.test.ts`); IF the body is not JSON, THEN THE System SHALL respond 400 "Request body must be JSON" (`parseJson` in `src/server/http.ts`).
6. WHEN `GET /api/pets/:id/health` is called, THE System SHALL return `vaccinations`, `medications` and `conditions`, each newest first by its own date (date given, start date, date) then by id descending, each row carrying its author's name, and each course carrying its Dose_Log as `doses` (newest first by date, then Dose_Time, then id descending) and its Supply_History as `supplies` (newest first by date then by id descending), each with its author's name, and its Interaction_Rules as `interactions`, each as the other course's `medicationId` and `drug` with `hoursApart`, in drug-name order. (`src/server/routes/health.test.ts`)
7. THE System SHALL wrap every health route in `authed()` and refuse unauthenticated calls with 401. (`src/server/app.test.ts`)
8. WHEN a pet is deleted, THE database SHALL remove its vaccinations, medications and conditions through `ON DELETE CASCADE` foreign keys; WHEN a course is deleted, on its own or with its pet, THE database SHALL remove its Dose_Log and its Supply_History the same way. (`src/server/routes/health.test.ts`)

9. WHEN `{ date, time, dose, notes }` is posted to `/api/medications/:id/doses` and breaks no Interaction_Rule (Requirement 18), THE System SHALL store a Given_Dose on that course with the signed-in user as author and respond 201 with the stored row, whether or not the course has a Repeat_Interval and however many Given_Doses already share the date. (`src/server/routes/health.test.ts`)
10. WHEN a valid body is sent with PUT to `/api/medication-doses/:id`, THE System SHALL replace the date, Dose_Time and notes, replace the Dose_Amount when the body has one and otherwise leave it, and keep the course and author; WHEN DELETE is sent there, THE System SHALL remove the Given_Dose and respond 204. IF the course or Given_Dose does not exist, THEN THE System SHALL respond 404 with "Medication not found" or "Dose not found". (`src/server/routes/health.test.ts`)

11. WHEN `{ kind, date, quantity }` is posted to `/api/medications/:id/supplies`, THE System SHALL store a Supply_Entry on that course with the signed-in user as author and respond 201 with the stored row. WHEN its kind is `refill` and the course has Refills_Remaining above 0, THE System SHALL lower them by one in the same transaction; a `count` changes nothing else, Refills_Remaining of 0 stay 0, and Refills_Remaining that are not kept stay empty. (`src/server/routes/health.test.ts`)
12. WHEN a valid body is sent with PUT to `/api/medication-supplies/:id`, THE System SHALL replace the kind, date and quantity and keep the course and author; WHEN DELETE is sent there, THE System SHALL remove the Supply_Entry and respond 204. Neither changes Refills_Remaining, which are corrected on the medication form. IF the course or Supply_Entry does not exist, THEN THE System SHALL respond 404 with "Medication not found" or "Supply entry not found". (`src/server/routes/health.test.ts`)
13. WHEN a body with `interactions` is posted to `/api/pets/:id/medications` or sent with PUT to `/api/medications/:id`, THE System SHALL, in one transaction with the course itself, set the course's Interaction_Rule with each medication listed (changing the pair's one row in place, whichever course it was entered from) or delete it where `remove` is true, and SHALL leave the course's rules with every medication not listed as they are, so that a save from a page that has not seen a newer rule cannot delete it; a PUT without `interactions` SHALL change no rule. IF a rule names the course itself, a course of another pet or one that does not exist, THEN THE System SHALL respond 400 with `fields.interactions` "Choose from this pet's other medications" and store nothing, not even a new course. (`src/server/routes/health.test.ts`)

### Requirement 4: Vaccine name matching

**User Story:** As an owner who types vaccine names inconsistently or in my own language, I want doses of the same vaccine grouped together, so that an old dose doesn't look overdue.

#### Acceptance Criteria

1. THE `vaccineKey()` function SHALL lowercase the name and drop everything that is not a Unicode letter or digit, so "FVRCP" matches "fvr-cp" and "Canine Influenza" matches "canine influenza ". (`src/shared/health.test.ts`)
2. THE `vaccineKey()` function SHALL keep letters of any script, so Cyrillic names match across case and two different Chinese names stay distinct. (`src/shared/health.test.ts`)
3. THE `vaccineKey()` function SHALL keep accented letters as distinct letters, so "Leucofeligen" and "Leucofeligén" do not match. (`src/shared/health.test.ts`)
4. IF a name has no letters or digits, THEN THE `vaccineKey()` function SHALL use the trimmed, lowercased name as typed, so "???" and "!!!" stay distinct. (`src/shared/health.test.ts`)

### Requirement 5: Vaccine due status

**User Story:** As an owner, I want to know which vaccines are overdue or coming up, based only on the due dates I entered.

#### Acceptance Criteria

1. THE `vaccineStatus()` function SHALL return one entry per Vaccine_Key, holding its Latest_Dose, sorted by vaccine name. (`src/shared/health.test.ts`)
2. WHEN the Latest_Dose's due date is before Local_Today, THE function SHALL mark it `overdue`. (`src/shared/health.test.ts`)
3. WHEN the Latest_Dose's due date is from Local_Today to Local_Today plus 30 days inclusive, THE function SHALL mark it `due-soon`. (`src/shared/health.test.ts`)
4. WHEN the due date is more than 30 days away, or the dose has no due date, THE function SHALL give it no Due_Status. (`src/shared/health.test.ts`)
5. THE function SHALL never give a Due_Status to a dose superseded by a newer dose of the same Vaccine_Key, however overdue its own due date. (`src/shared/health.test.ts`)
6. WHILE the pet is a Deceased_Pet, THE function SHALL give no dose a Due_Status. (`src/shared/health.test.ts`)

### Requirement 6: Medication state and condition activity

**User Story:** As an owner, I want courses and conditions sorted into what is happening now and what is history.

#### Acceptance Criteria

1. THE `medicationState()` function SHALL return `past` when the end date is before Local_Today, or when the pet is a Deceased_Pet — any set date of passing counts, even one after Local_Today, the same rule `vaccineStatus()` and `petAlerts()` use. (`src/shared/health.test.ts`)
2. OTHERWISE, THE function SHALL return `upcoming` when the start date is after Local_Today, and `current` when it is not; a course on its end date is still `current`. (`src/shared/health.test.ts`)
3. THE `isActiveCondition()` function SHALL treat a condition as active when it has no resolved date or the resolved date is after Local_Today; a condition resolved today is not active. (`src/shared/health.test.ts`)

### Requirement 7: Health tab

**User Story:** As an owner, I want one screen with the pet's vaccines, current medications and active conditions, so that I can answer a vet's questions quickly.

#### Acceptance Criteria

1. THE Health tab SHALL compute every status from Local_Today and the pet's `deceasedOn`. (manual)
2. THE Vaccinations section SHALL list one row per Latest_Dose in vaccine-name order, showing the name, "Overdue since {date}" (danger badge) or "Due {date}" (warning badge) by Due_Status, otherwise "Next due {date}" as plain text when a due date exists — never for a Deceased_Pet, which shows no due dates at all — then "Given {date}", the vet (a link to the vet's page) and lot, notes as typed, and "Added by {author}". (manual)
3. THE Vaccinations section SHALL list each earlier dose of the same Vaccine_Key, muted, beneath its Latest_Dose as "Earlier dose · {date}" with the vet, newest first; with no doses it SHALL show "No vaccinations recorded." (manual)
4. THE Medications section SHALL list current and upcoming courses, with what Requirement 13 adds for a Repeating_Medication and Requirement 14 for a Fixed_Course or a course with Doses_Per_Day; an upcoming one SHALL carry a "Starts {date}" badge and read "From {date}", a current one "Since {date}", each with "until {end}" when an end date exists, plus Usual_Dose and strength (Requirement 20.5), frequency, reason, notes and author; with none it SHALL show "None current." (manual)
5. THE Conditions section SHALL list Active_Conditions with their kind badge and "Since {date}"; with none it SHALL show "None recorded." (manual)
6. WHEN past courses or resolved conditions exist, THE tab SHALL show a muted History section listing them as "Medication · {start} to {end}" (with the doses given, Requirement 14.7) and "{Kind} · {date} to {resolved}"; otherwise it SHALL hide that section. (manual)
7. THE tab SHALL give every row an edit button labelled "Edit {what}", 44 px square on phones and 36 px from the `md` breakpoint, that opens the record's edit form. (manual)
8. THE tab SHALL lay out in one column, and in two columns when the main content area is wide (`@5xl/main`), working at desktop and phone widths. (manual)

### Requirement 8: Health forms

**User Story:** As an owner, I want quick forms that catch mistakes before saving and never fill in medical facts for me.

#### Acceptance Criteria

1. THE "Add record" chooser SHALL offer Vaccination, Medication and Condition, opening dialogs titled "Add vaccination", "Add medication" and "Add condition"; editing SHALL use "Edit …" titles. (manual)
2. WHEN a form opens for a new record, THE form SHALL prefill its date (date given, started, or date) with Local_Today and leave every other field empty, with kind Diagnosis for a condition. (manual)
3. THE Vaccine field SHALL be free text with the `VACCINE_SUGGESTIONS` offered through a datalist, and the Next due field SHALL be empty unless typed, with the hint "From the certificate or the clinic's reminder." (manual)
4. WHEN the user saves, THE form SHALL validate with the same shared schema the server uses and mark each failing field, with "Check the highlighted fields." beside the actions; field errors the server returns SHALL be shown the same way. (manual)
5. IF a vaccination's date given, or a condition's date or resolved date, is after Local_Today, THEN THE form SHALL refuse it with "Can't be in the future" (a stricter bound than the shared schema's own tomorrow-in-UTC one), and those date inputs SHALL carry `max` = Local_Today. (manual)
6. THE medication form SHALL accept start and end dates in the future, so a course can be entered ahead of time. (manual)
7. WHEN editing, THE form SHALL offer Delete, which turns into "Confirm delete" on the first press, deletes on the second, and disarms when it loses focus. (manual)
8. WHEN a save or delete succeeds, THE form SHALL refresh the pet's cached queries and the pet list, wait for them, then close. IF the form was cancelled meanwhile, THEN a form opened since SHALL stay open. (`src/web/routes/forms.test.tsx`)
9. IF an optional date, time or number is half typed or doesn't exist when the user saves, THEN THE form SHALL mark it "Finish or clear this date" (or time, or number) and save nothing, rather than store it as empty; a required one is refused with its own error. (`src/web/routes/forms.test.tsx`)

### Requirement 9: Dashboard alerts

**User Story:** As an owner with several pets, I want each pet's card to say which vaccines need booking and whether the latest blood work had anything out of range.

#### Acceptance Criteria

1. THE `petAlerts()` function SHALL return as `due` every Latest_Dose with a Due_Status, overdue ones first, each group in vaccine-name order. (`src/web/lib/alerts.test.ts`)
2. THE `petAlerts()` function SHALL return the pet's latest lab report as `lab` only when it has at least one Flagged_Result, otherwise null. (`src/web/lib/alerts.test.ts`)
3. WHILE the pet is a Deceased_Pet, THE `petAlerts()` function SHALL return no due vaccines, no due doses, no courses, no low supplies and no lab alert. (`src/web/lib/alerts.test.ts`)
4. THE dashboard SHALL call `petAlerts()` with Local_Today, read again each minute and whenever the tab is shown again, so that a dashboard left open over midnight moves on to the new day (`src/web/routes/doses.test.tsx`), and, when there is nothing to show, render no alert block (manual).
5. THE dashboard SHALL render due vaccines as a list labelled "Vaccines due", each badge reading "{vaccine} overdue" (danger) or "{vaccine} due {date}" (warning). (manual)
6. THE dashboard SHALL render the lab alert as "Out of range on the labs of {date}" followed by one badge per Flagged_Result showing code, value as printed, and "High" (danger) or "Low" (warning), with the analyte name as its tooltip. (manual)

7. THE `petAlerts()` function SHALL return as `doses` every Repeating_Medication whose Next_Dose has a Due_Status, with that date, overdue ones first, each group in drug-name order. (`src/web/lib/alerts.test.ts`)
8. THE dashboard SHALL render them as a list labelled "Medications due", each a badge reading "{drug} overdue" (danger) or "{drug} due {date}" (warning) beside a **Mark as given** button (Requirement 13), placed in the pet's card but outside its link. (`src/web/routes/doses.test.tsx`)

9. THE `petAlerts()` function SHALL return as `courses` every course with a Course_Status and no Repeat_Interval, each with that status, in drug-name order, and none of them in `doses`; a Repeating_Medication is listed by its Next_Dose only, even when it has an end date. (`src/web/lib/alerts.test.ts`)
10. THE dashboard SHALL render them as a list labelled "Medications in progress", each with the drug and the Course_Status badges of Requirement 14.4, and **Mark as given** while today's doses are fewer than Doses_Per_Day, placed in the pet's card but outside its link. (`src/web/routes/doses.test.tsx`)

11. THE `petAlerts()` function SHALL return as `supplies` every course whose Supply_Status is `low`, each with that status, those that are `out` first, each group in drug-name order. (`src/web/lib/alerts.test.ts`)
12. THE dashboard SHALL render them in the alert block as a list labelled "Medications running low", each a badge reading "{drug} running low · runs out {date}" (warning) or "{drug} ran out {date}" (danger), followed by " · prescription needs renewing" when the status says `renew`. (`src/web/routes/doses.test.tsx`)

### Requirement 10: Pet summary fields for alerts

**User Story:** As the browser, I need each pet's raw doses and its latest flagged lab results in the pet list, so that I can judge what is due from the user's own date.

#### Acceptance Criteria

1. THE `GET /api/pets` response SHALL give each Pet_Summary a `vaccinations` array of every dose's `id`, `vaccine`, `dateGiven` and `dueDate`, newest first by date given then id, empty for a pet with none. (`src/server/routes/health.test.ts`)
2. THE health and pet-list APIs SHALL return vaccine doses without a Due_Status (pet list: `src/server/routes/health.test.ts`; health API: manual), and the server SHALL NOT use its own clock to compute one (manual); the browser computes it, and the PDF report computes it from the `today` the browser sends (`src/server/report/model.test.ts`).
3. THE Pet_Summary SHALL carry `latestLab` as the pet's report with the latest sample date, ties broken by the higher id (the one added last), or null when the pet has no reports. (`src/server/routes/labs.test.ts`)
4. THE `latestLab.flagged` list SHALL hold only results `flagResult()` marks `high` or `low`, each as code, name, value text, unit and flag, in analyte catalog order; in-range, unranged and undecidable results SHALL be left out. (`src/server/routes/labs.test.ts`)

5. THE Pet_Summary SHALL carry `medications`: the `id`, `drug`, `startDate`, `endDate`, `repeatEvery`, `repeatUnit`, `dosesPerDay`, `asNeeded`, `amountPerDose`, `refillsRemaining`, `supplyWarnDays` and `supplyWarnDoses` of every course that has a Repeat_Interval, an end date or Doses_Per_Day or is As_Needed, with its Last_Dose as `lastDose`, its Quantity_On_Hand as `supply` (`{ date, quantity, dosesSince }`, `dosesSince` being the Doses_Since of an As_Needed course and 0 for any other, or null with no Supply_Entry) and, as `doseDates`, the date of every Given_Dose of a course with Doses_Per_Day, oldest first (empty for any other course), in drug-name order, empty for a pet with none, and with no Next_Dose, Due_Status, Course_Status or Run_Out_Date. (`src/server/routes/health.test.ts`)

### Requirement 11: Timeline rows

**User Story:** As an owner, I want health records and lab reports on the pet's timeline alongside visits, so that I can see the whole history in date order.

#### Acceptance Criteria

1. THE `timelineItems()` function SHALL place a lab report by its sample date, a dose by its date given, a course by its start date and a condition by its date, sorted newest day first and newest added first within a day. (`src/web/lib/timeline-items.test.ts`)
2. THE timeline SHALL show a lab report as a link to its report page with the date, the lab name (or source label), the result count and codes, and "{n} high", "{n} low" or "In range" badges. (manual)
3. THE timeline SHALL show a dose with a syringe icon, its name and "Vaccinated {date}", the vet when set (a link to the vet's page), and the author. (manual)
4. THE timeline SHALL show a course with a pill icon, drug, Usual_Dose and strength (Requirement 20.5), and `medicationDates()` wording from its Medication_State: "Starts {date}" while `upcoming`, else "Started {date}", then ", stopped {end}" once the course is `past` (ended, or the pet is a Deceased_Pet) or ", until {end}" otherwise. (`src/web/lib/timeline-items.test.ts`)
5. THE timeline SHALL show a condition with a heart-pulse icon, title, kind badge and "{date}", adding ", resolved {date}" when resolved. (manual)
6. THE dose, course and condition rows SHALL each have an edit button opening the same form as the Health tab. (manual)
7. THE `timelineItems()` function SHALL return one item for each day that has doses in the Dose_Log of a medication whose `dosesOnTimeline` is set, holding every such dose given that day, earliest first with an untimed dose before the timed ones, placed among the day's records by its newest dose. (`src/web/lib/timeline-items.test.ts`)
8. THE timeline SHALL show that item as "Doses given" with the date and, for each dose, the drug, the amount given, the Dose_Time, the author and its notes, each with an edit button opening the dose form. (manual)
9. THE `medicationInput` schema SHALL accept `dosesOnTimeline`, true or false, false when left out, stored on the medication, and THE medication form SHALL offer it as a tick box, "Show doses given on the timeline", unticked on a new medication: it is for a treatment given now and then, such as a flea treatment, and a daily medication's doses would fill the timeline. A medication that had a Repeat_Interval when the setting was introduced had it set. (`src/web/routes/doses.test.tsx`)

### Requirement 12: Next dose of a repeating medication

**User Story:** As an owner, I want to know when the next flea or worming treatment is due from when I last gave it, so that I don't have to count the weeks myself.

#### Acceptance Criteria

1. THE `addInterval()` function in `src/shared/dates.ts` SHALL return the date a number of days, weeks or months after a date; a step in months SHALL keep the day of the month, clamped to the last day of a shorter month, so 31 Jan plus 1 month is 28 Feb, or 29 Feb in a leap year. (`src/shared/dates.test.ts`)
2. THE `nextDoseDue()` function SHALL return the Last_Dose plus the Repeat_Interval, or the course's start date while its Dose_Log is empty. (`src/shared/health.test.ts`)
3. THE function SHALL return nothing for a course with no Repeat_Interval, and nothing when the date would fall after the course's end date. (`src/shared/health.test.ts`)
4. THE `doseDue()` function SHALL give the Next_Dose the Due_Status a vaccine's due date would have (Requirement 5.2 to 5.4): `overdue` before Local_Today, `due-soon` from Local_Today to Local_Today plus 30 days inclusive, otherwise none. (`src/shared/health.test.ts`)
5. THE `doseDue()` function SHALL return nothing once the course is `past`: its end date is before Local_Today, or the pet is a Deceased_Pet. (`src/shared/health.test.ts`)
6. THE server SHALL NOT compute a Next_Dose or its Due_Status; it returns the Repeat_Interval and the Dose_Log or Last_Dose, and the browser computes both. (`src/server/routes/health.test.ts` for the bodies; the clock is manual)

### Requirement 13: Marking a dose as given and the dose log

**User Story:** As an owner who has just given the treatment, I want to record it in one tap and fix it later if I got the day wrong.

#### Acceptance Criteria

1. THE medication form SHALL offer "Repeats every", once "On an interval" is chosen under "How it is given" (Requirement 21.1), as a number and a unit (days, weeks, months), the number empty unless typed, and SHALL send no Repeat_Interval while the number is empty. (`src/web/routes/doses.test.tsx`)
2. THE Health tab SHALL show, for a current or upcoming Repeating_Medication, its Next_Dose as "Overdue since {date}" (danger badge), "Due {date}" (warning badge) or "Next due {date}" by Due_Status, and the interval as "Every {n} {unit}s" ("Every month" for one), with "last given {date}" once a dose is logged. (`src/web/routes/doses.test.tsx`)
3. THE Health tab SHALL offer **Mark as given** on each such course that has a Next_Dose, and the dashboard on each course it lists as due. WHEN it is pressed and no Interaction_Rule is broken (Requirement 18), THE System SHALL log a Given_Dose dated Local_Today, with the browser's clock time as its Dose_Time, the course's Usual_Dose as its Dose_Amount (Requirement 19.9) and no notes, in that one press; without a connection the press SHALL fail at once with an error and log nothing later; and both screens and the Calendar SHALL show the new Next_Dose without a reload. (`src/web/routes/doses.test.tsx`; the Calendar is manual)
4. THE Health tab SHALL list a course's Dose_Log under "Doses given ({n})", closed until opened, newest first, each with its date, its Dose_Time when it has one ("{date} at {time}"), its Dose_Amount when it has one, author and notes, for current, upcoming and past courses alike, and show nothing for a course with no Given_Dose. (`src/web/routes/doses.test.tsx` for a current course; the rest is manual)
5. THE Dose_Log SHALL give each Given_Dose an edit button opening a dialog titled "Edit dose" with its date, time, Dose_Amount and notes, Save, and Delete with a second, confirming press; a date after Local_Today SHALL be refused with "Can't be in the future". (`src/web/routes/doses.test.tsx`)
6. A course with neither a Repeat_Interval nor Doses_Per_Day SHALL show no Next_Dose and, while it is `current`, **Mark as given** on the Health tab, so that a dose of any medication being given can be logged; the button SHALL be offered nowhere else (the panel of Requirement 19 takes any course) and never withdrawn for the day, there being no number of doses to reach. (`src/web/routes/doses.test.tsx`)

### Requirement 14: Short courses

**User Story:** As an owner back from the vet with ten days of antibiotics, I want to see how far through the course we are and whether today's doses were given, so that the course is finished properly.

#### Acceptance Criteria

1. THE medication form SHALL offer "Course length" in days beside the stop date. WHEN a whole number from 1 to 9999 is typed there, THE form SHALL set the stop date to the start date plus that many days less one (`courseEndDate()`), so a 10-day course from 20 Nov stops on 29 Nov; WHEN it is emptied, THE form SHALL empty the stop date. IF anything else is typed there, THEN THE form SHALL leave the stop date as it is, say "Use a whole number of days from 1 to 9999" and refuse to save until it is corrected. WHEN the start and stop dates are both set, THE field SHALL read their Course_Length (`courseDays()`). The length is never sent or stored: a course entered either way is saved as a start and an end date. (`src/web/routes/doses.test.tsx`; the arithmetic in `src/shared/health.test.ts`)
2. THE medication form SHALL offer "Doses per day", once "Every day" is chosen under "How it is given" (Requirement 21.1), as a number, empty unless typed, and SHALL send none while it is empty. (`src/web/routes/doses.test.tsx`)
3. THE `courseStatus()` function SHALL return, for a `current` course that has an end date or Doses_Per_Day: `progress` as the day the course is on and its Course_Length, the start date being day 1, or nothing without an end date; `doses` as the Given_Doses dated Local_Today and the Doses_Per_Day, or nothing without Doses_Per_Day; and `missed`, the doses missed from the start date to the day before Local_Today (criterion 6). It SHALL return nothing for a course that is `upcoming` or `past`, for one with neither an end date nor Doses_Per_Day, and for a Deceased_Pet. (`src/shared/health.test.ts`)
4. THE Health tab SHALL show a course's Course_Status beside its name: "Day {n} of {length}" (info badge), "{given} of {perDay} given today" (success badge once all are given) and, when any were missed, "{n} doses missed" or "1 dose missed" (danger badge); and SHALL show a course's Doses_Per_Day as "{n} doses a day" ("1 dose a day"). (`src/web/routes/doses.test.tsx`)
5. THE Health tab and the dashboard SHALL offer **Mark as given** (Requirement 13.3) on a course whose Course_Status has fewer doses given today than its Doses_Per_Day, and SHALL withdraw it once today's doses are all given; a dose logged by mistake is corrected or removed from the Dose_Log (Requirement 13.5). (`src/web/routes/doses.test.tsx`)
6. THE `courseDoses()` function SHALL count, for a Fixed_Course with Doses_Per_Day, from its start date through a given day or its end date, whichever comes first: `given`, the Given_Doses dated on those days; `expected`, those days times the Doses_Per_Day; and `missed`, for each of those days the doses by which it fell short, so a day with more doses than expected never makes up for another day. It SHALL return nothing for a course with no end date or no Doses_Per_Day, and for a Deceased_Pet. (`src/shared/health.test.ts`)
7. WHEN a Fixed_Course with Doses_Per_Day has ended, THE History section SHALL add "{given} of {expected} doses given" to its line, counted over the whole course; every other past course SHALL read as it did, and a Deceased_Pet's courses SHALL carry no such count. (`src/web/routes/doses.test.tsx` for the count; a Deceased_Pet in `src/shared/health.test.ts`)
8. THE `nextDailyDose()` function SHALL return, for a course with Doses_Per_Day, the day its next dose is due: the Last_Dose while fewer than Doses_Per_Day are logged on it, the day after once they all are, and the start date while none is logged on or after it; and nothing when that day is after the course's end date, or without Doses_Per_Day. Days skipped before the Last_Dose are missed, not due. It is the Calendar's dose event for such a course (calendar spec, Requirement 4.9). (`src/shared/health.test.ts`)
9. A course with an end date and no Doses_Per_Day SHALL show its day count and no count of the day's doses; a course with neither SHALL show no Course_Status. (`src/web/routes/doses.test.tsx`)

### Requirement 15: Estimating when a supply runs out

**User Story:** As an owner of a cat on a daily prescription, I want the app to work out from my own numbers when the tablets run out, so that I renew before a dose is missed.

#### Acceptance Criteria

1. THE `runOutDate()` function SHALL return, for a course with Doses_Per_Day, an Amount_Per_Dose and a Quantity_On_Hand, the first day the supply no longer covers every dose: the date of the Quantity_On_Hand, or the course's start date when that is later, plus the whole days of doses the quantity holds (the quantity divided by Amount_Per_Dose times Doses_Per_Day, rounded down). The day of the count takes its doses from the quantity, so 30 tablets counted on 1 Nov at half a tablet twice a day run out on 1 Dec. (`src/shared/supply.test.ts`)
2. THE function SHALL do that division in whole thousandths, so that fractions give exact days: 0.9 on hand at 0.1 three times a day is three days, not two. (`src/shared/supply.test.ts`)
3. THE function SHALL return nothing for a course without Doses_Per_Day, without an Amount_Per_Dose or without a Supply_Entry, and for a quantity that would last more than 36,500 days (a hundred years: a mistyped figure, and a date the Calendar could not hold). A Repeating_Medication therefore has no Run_Out_Date. (`src/shared/supply.test.ts`)
4. THE function SHALL read the schedule and not the Dose_Log: the estimate assumes every dose from the Quantity_On_Hand's date is given. (by construction: the function is not given the Dose_Log)
5. THE `supplyStatus()` function SHALL return the Run_Out_Date with `out` true from that date on, `low` true when Warning_Days are set and the Run_Out_Date is no more than that many days after Local_Today (so it stays true once `out`), and `renew` true exactly when Refills_Remaining are 0. Without Warning_Days `low` is never true. (`src/shared/supply.test.ts`)
6. THE `supplyStatus()` function SHALL return nothing when there is no Run_Out_Date, when the course is `past` (ended, or the pet is a Deceased_Pet), and when the course has an end date that the supply lasts through (the Run_Out_Date is after it). (`src/shared/supply.test.ts`)
7. THE server SHALL NOT compute a Run_Out_Date or a Supply_Status; it returns the entered figures and the Supply_Entries, and the browser computes both. (`src/server/routes/health.test.ts` for the bodies; the clock is manual)

### Requirement 16: Supply on the Health tab

**User Story:** As an owner, I want to see what is left beside the medication and record a refill or a count where I see it.

#### Acceptance Criteria

1. THE medication form SHALL offer "Usual dose" (Requirement 20), and "Refills remaining" and, for a medication given every day, "Warn when supply is under" (in days) as numbers, each empty unless entered, and SHALL send none for one that is empty. (`src/web/routes/doses.test.tsx`)
2. THE Health tab SHALL show, for a current or upcoming course with a Supply_Status, beside its name: "Runs out {date}" as plain text ("Ran out {date}" once `out`) while the supply is not `low`; a warning badge "Running low · runs out {date}" when `low`; a danger badge "Ran out {date}" when `low` and `out`; each badge followed by " · prescription needs renewing" when `renew`. (`src/web/routes/doses.test.tsx`)
3. THE Health tab SHALL show, for a current or upcoming course with an Amount_Per_Dose that has Doses_Per_Day or is As_Needed, the line "{quantity} on hand on {date} · {amount} a dose", with " · about {n} left" after the date for a course with Doses_Per_Day whose Expected_On_Hand differs from the quantity, the amount as the Usual_Dose ("1/2 pill a dose") or, with no measured Dose_Unit, as its number, or "Supply not counted yet" in place of its first part while the course has no Supply_Entry, followed by "{n} refills left", "1 refill left" or "no refills left" when Refills_Remaining are kept; and an **Update supply** button. (`src/web/routes/doses.test.tsx`)
4. WHEN **Update supply** is pressed, THE tab SHALL open a dialog titled "Update {drug} supply" with the entry's kind (Refill, or Count of what is left; Refill first), the quantity on hand (empty) and the date (Local_Today); once Count is chosen for a course with an Expected_On_Hand, the quantity's hint SHALL begin "About {n} should be left by the last entry.", so that a count is checked against it. WHEN it is saved, THE Health tab SHALL show the new estimate, and the refills left after a refill, without a reload. (`src/web/routes/doses.test.tsx`)
5. THE Health tab SHALL list a course's Supply_History under "Refills and counts ({n})", closed until opened, newest first, each with its kind, quantity, date and author, for current, upcoming and past courses alike, and nothing for a course with no Supply_Entry. Each entry SHALL have an edit button opening a dialog titled "Edit supply entry" with Save, and Delete with a second, confirming press; a date after Local_Today SHALL be refused with "Can't be in the future". (`src/web/routes/doses.test.tsx` for a current course; the rest is manual)
### Requirement 17: Dose times

**User Story:** As one of several people who give the cat her medicine, I want to see what has been given today, when and by whom, so that a dose is neither given twice nor left to someone else.

#### Acceptance Criteria

1. THE `localTime()` function in `src/shared/dates.ts` SHALL return the browser's clock time as `HH:MM`, 24-hour, and `formatTime()` SHALL show a Dose_Time in the reader's own format. (`src/shared/dates.test.ts`)
2. THE database SHALL keep a Given_Dose's Dose_Time in `medication_doses.time`, empty for every dose logged before the column existed and for a dose sent without one. (`src/server/routes/health.test.ts`)
3. THE Health tab SHALL show, on each current or upcoming course with a Given_Dose dated Local_Today, the line "Given today at {time} by {author}", one entry for each of today's doses, earliest first, separated by commas, an entry without a Dose_Time reading "by {author}". (`src/web/routes/doses.test.tsx`)
4. THE server SHALL NOT read its own clock for a Dose_Time; it stores the one the browser sends. (by construction: `src/server/routes/health.ts` takes the time from the body)

### Requirement 18: Interaction rules and warnings

**User Story:** As an owner whose vet said two medicines must be kept apart, I want to enter that once and be warned whoever gives the next dose, so that nobody has to remember it.

#### Acceptance Criteria

1. THE database SHALL hold an Interaction_Rule as one row naming both courses, and SHALL refuse: a row whose courses do not both exist on the row's pet (composite foreign keys onto `medications (pet_id, id)`), a row whose first course id is not lower than its second (so a course has no rule with itself and a pair has one order), a second row for the same pair (a unique index), and hours outside 1 to 720. WHEN either course is deleted, on its own or with its pet, THE database SHALL delete the rule. (`src/server/routes/health.test.ts`)
2. THE medication form SHALL list, under "Interactions with other medications", each of the pet's other courses that has not ended before Local_Today or already has a rule with this one, by drug, each with a choice of "No rule", "Do not give together" or "Keep hours apart", the last with a number of hours that is empty unless typed; it SHALL show the rules as saved, whichever course they were entered from, send as `interactions` only the rules changed in the form ("No rule" as `remove`), and refuse hours that are empty or not a whole number from 1 to 720 with "Use a whole number of hours from 1 to 720". With no other course to list, the form SHALL show no such section. (`src/web/routes/doses.test.tsx`)
3. THE Health tab SHALL show each current or upcoming course's Interaction_Rules as `ruleLabel()` gives them, "Keep {n} hours apart from {drug}" ("1 hour") or "Not to be given with {drug}", on both courses of the pair: a Never_Rule as a warning badge beside the name while both courses are `current`, every other rule in one muted line. (`src/web/routes/doses.test.tsx`; the wording in `src/shared/interactions.test.ts`)
4. THE `minutesApart()` function SHALL return the minutes between two doses by date and Dose_Time, in either order and across midnight, taking a dose with no Dose_Time as any minute of its day, so that the result is the least the gap could be. (`src/shared/interactions.test.ts`)
5. THE `doseConflicts()` function SHALL return, for a dose at a date and Dose_Time and a course's rules, one Dose_Conflict for each rule broken, with the nearest of the other course's doses that break it: an Hours_Rule is broken by a dose less than that many hours before or after, and not by one exactly that far; a Never_Rule by a dose dated the same day, whatever the time, and by no other day's. (`src/shared/interactions.test.ts`)
6. WHEN a dose posted to `/api/medications/:id/doses` has a Dose_Conflict and `override` is not true, THE System SHALL store nothing and respond 409 with `error` "This dose breaks a rule with another medication" and `conflicts`, the Dose_Conflicts, judged from the date and time in the body against the doses in the database at that moment; with `override` true it SHALL store the dose. A PUT to `/api/medication-doses/:id` that changes the date or Dose_Time SHALL be judged the same way; one that changes only the Dose_Amount or notes SHALL NOT. (`src/server/routes/health.test.ts`)
7. WHEN **Mark as given** is answered with Dose_Conflicts, on the Health tab or the dashboard, THE button SHALL give way to an alert reading "{drug} was not marked as given" with one line for each conflict, "{rule}, which {author} gave on {date} at {time}." (no time for a dose without one), and the buttons **Give anyway**, which logs the dose with `override` at the time of that press, and **Cancel**, which logs nothing and brings **Mark as given** back. (`src/web/routes/doses.test.tsx` on the Health tab; the dashboard uses the same component)
8. WHEN saving the "Edit dose" dialog is answered with Dose_Conflicts, THE dialog SHALL stay open and list them with "Save again to keep the dose as it is."; saving again unchanged SHALL send `override`, and a dose that differs in any field from the one refused, changed before or after the answer came, SHALL be judged again. (`src/web/routes/doses.test.tsx`)

### Requirement 19: Logging a dose from any screen

**User Story:** As someone who has just given a pet its medicine, I want to note the pet, the drug, the dose and the time from wherever I am in the app, so that it is recorded before I forget.

#### Acceptance Criteria

1. THE app SHALL offer **Log a dose** on every screen, in the sidebar on wide screens and in the top bar, which stays in view, on phones. WHEN it is pressed, THE System SHALL open a panel titled "Log a dose" down the right edge, full-screen on phones. (`src/web/routes/doses.test.tsx`; the layout is manual)
2. THE panel SHALL offer the living pets, starting on the only one, or on the one whose page is open, and otherwise on none. (`src/web/routes/doses.test.tsx`)
3. THE panel SHALL offer the pet's courses by name, the `current` ones first and the others under "Not being given now", starting on the only `current` course and otherwise on none; IF the pet has no course, it SHALL link to the pet's page to add one. (`src/web/routes/doses.test.tsx`)
4. THE panel SHALL offer as the dose the amounts of the course's Dose_Unit (Requirement 20), or its strength text when it is not measured, then other Dose_Amounts in its Dose_Log, and "Another amount…" to type one. The Usual_Dose SHALL be marked "(usual)" and picked to begin with; a measured course without one SHALL start on none and be refused with "Choose the dose" until one is picked. A typed amount SHALL be a number above 0 for a measured course ("Enter a number above 0"), kept as typed and never rounded, and may be left empty for any other. Picking another dose SHALL leave the Usual_Dose as it is. (`src/web/routes/doses.test.tsx`)
5. THE panel SHALL offer as the time "Now", picked to begin with, a few times ago, (15 and 30 minutes, 1, 2 and 4 hours), and "Another time…" with a date and a time. "Now" and the times ago SHALL be counted from the press of **Log dose**, not from when the panel was opened, and a date after Local_Today SHALL be refused with "Can't be in the future". (`src/web/routes/doses.test.tsx`)
6. WHEN **Log dose** is pressed, THE System SHALL log the Given_Dose (without a connection it SHALL fail at once with an error and log nothing later), say what was logged, and leave the panel open on the same pet with no medication picked, so that a second press logs nothing. (`src/web/routes/doses.test.tsx`)
7. IF the dose has Dose_Conflicts (Requirement 18), THEN nothing SHALL be logged and THE panel SHALL show them with **Give anyway** and **Cancel**; changing any pick SHALL withdraw the warning. (`src/web/routes/doses.test.tsx`)
8. THE panel SHALL list the pet's Given_Doses of the last 24 hours, newest first, with drug, Dose_Amount, time and author, "Yesterday" marking one from before midnight (its date, should a day back reach further, as after the clocks go forward), and SHALL say when the picked course's Doses_Per_Day are already logged today. A dose without a Dose_Time SHALL be listed only when dated Local_Today. (`src/web/routes/doses.test.tsx`)
9. WHEN a dose is logged without saying how much, as **Mark as given** does, THE server SHALL store the course's Usual_Dose as its Dose_Amount, so that changing the course later does not change what was given; an explicit null SHALL be stored as none. (`src/server/routes/health.test.ts`)

### Requirement 20: What a dose is measured in

**User Story:** As someone adding a medication, I want to say whether it is given in pills, millilitres or something else and how much is usual, so that logging a dose is a pick and I only change it when I stray from the usual.

#### Acceptance Criteria

1. THE medication form SHALL ask "Measured in" with the Dose_Units, and SHALL refuse a new course without one with "Choose how a dose is measured"; a course added before units were kept SHALL read "Not set" and be saved without one if left so. THE API SHALL accept a body that leaves it out, as every body did before it existed, as none. (`src/web/routes/doses.test.tsx`, `src/server/routes/health.test.ts`)
2. THE form SHALL offer as "Usual dose", for a measured Dose_Unit, "Not set", the amounts of `doseAmounts()` and "Another amount…" to type a number; for any other it SHALL take a number. Changing from one Dose_Unit to another SHALL clear it. (`src/web/routes/doses.test.tsx`)
3. THE `doseAmounts()` function SHALL return 1/4, 1/2, 3/4, 1, 1 1/2, 2, 3 and 4 for pills, 0.25 to 5 in steps of 0.25 for ml, 1 to 10 for drops, 1 to 4 for applications and none for `other`, with the course's own amount among them in order. (`src/shared/dosing.test.ts`)
4. THE `doseText()` function SHALL write quarters of a pill as fractions ("1 1/2 pills") and any other amount as its number and unit. (`src/shared/dosing.test.ts`)
5. THE Health tab, the timeline and the PDF report SHALL show a course's Usual_Dose with its strength in brackets ("1/2 pill (2.5 mg)"), or whichever of the two it has. (`src/shared/dosing.test.ts`; the timeline and the report are manual)

### Requirement 21: Medications given as needed, and what should be left

**User Story:** As an owner with a medication I give only when it is needed, I want to say so, enter what I have as I add it, and see what is left go down as I log doses, so that I know when to get more and can put the figure right when the bottle disagrees.

#### Acceptance Criteria

1. THE medication form SHALL ask "How it is given": "No schedule kept" (the choice of a new course), "Every day", "On an interval" or "As needed", reading an existing course as As_Needed, else by its Repeat_Interval, else by its Doses_Per_Day. It SHALL offer only the chosen way's fields and send only those, so that a schedule typed and then switched away from is cleared: Doses_Per_Day and Warning_Days for "Every day", the Repeat_Interval for "On an interval", `asNeeded` and the Warning_Doses ("Warn when supply is under", in doses left) for "As needed". (`src/web/routes/doses.test.tsx`)
2. THE form for a new course given every day or as needed SHALL offer "Quantity on hand", empty unless typed, and send what is typed as `supply` dated Local_Today, showing an error for it under the field whether the schema or an unfinished number raised it; the form for an existing course SHALL NOT offer it, **Update supply** being where a later quantity goes. (`src/web/routes/doses.test.tsx`; `src/web/routes/forms.test.tsx` for the unfinished number)
3. THE `dosesSince()` function SHALL count the doses dated after a Supply_Entry's date, and those dated on it whose `createdAt` is later than the entry's: a dose given earlier on the day of a count was already missing from what was counted. (`src/shared/supply.test.ts`)
4. THE `onHand()` function SHALL return the Expected_On_Hand, never below zero and computed in whole thousandths: for a course with Doses_Per_Day, the quantity less Amount_Per_Dose times Doses_Per_Day for each day from the Quantity_On_Hand's date (or the start date, when later) to the day before Local_Today or the end date, whichever comes first; for an As_Needed course, the quantity less Amount_Per_Dose for each of the Doses_Since. It SHALL return nothing without a Supply_Entry or an Amount_Per_Dose, and for a course that has neither Doses_Per_Day nor As_Needed. (`src/shared/supply.test.ts`)
5. THE `supplyStatus()` function SHALL return, for an As_Needed course with an Expected_On_Hand, no Run_Out_Date and: `left`, the Expected_On_Hand; `doses`, the whole Amount_Per_Doses in it; `out`, true when `doses` is 0; `low`, true when Warning_Doses are set and `doses` is no more than them; and `renew` as for any course. It SHALL return nothing for one that is `past` or has no Expected_On_Hand. Warning_Days SHALL have no effect on it. (`src/shared/supply.test.ts`)
6. THE Health tab SHALL show "Given as needed" on an As_Needed course, with "last given {date}" once a dose is logged, and beside its name "{left} left" as plain text ("None left" once `out`) while the supply is not `low`, a warning badge "Running low · {left} left" when `low`, each followed by " · {n} doses" ("1 dose") where a dose is not one of what is counted, and a danger badge "None left" when `low` and `out`, each badge followed by " · prescription needs renewing" when `renew`. **Mark as given** SHALL stay offered on a current one (Requirement 13.6), and each dose it logs SHALL lower what is left without a reload. (`src/web/routes/doses.test.tsx`)
7. THE `petAlerts()` function SHALL list an As_Needed course whose Supply_Status is `low` among `supplies` (Requirement 9.11), and the dashboard SHALL show it as "{drug} running low · {left} left" or "{drug} none left". (`src/web/lib/alerts.test.ts`, `src/web/routes/doses.test.tsx`)
8. THE Calendar SHALL show no `supply` event for an As_Needed course, which has no day it runs out, and no reminder is sent for one. (`src/shared/supply.test.ts` for the absent date)
9. THE server SHALL NOT compute an Expected_On_Hand or a Supply_Status for the browser; it returns the Supply_Entries, the Dose_Log and, on the Pet_Summary and the Calendar_Data, the Doses_Since. (`src/server/routes/health.test.ts`)
10. THE `medicationInput` schema SHALL accept `asNeeded`, true or false, false when left out, and Warning_Doses as `supplyWarnDoses` ("Use a whole number of doses from 1 to 9999"), none when left out. IF a body sets `asNeeded` with `dosesPerDay` or a Repeat_Interval, THEN THE schema SHALL reject it on `asNeeded` with "A medication given as needed has no doses per day and no interval". It SHALL accept an optional `supply` of `{ date, quantity }`, each as a Supply_Entry's (criterion 10), for what is on hand as a course is added. IF a body carries a `supply` or Warning_Doses and no `amountPerDose`, THEN THE schema SHALL reject it on `amountPerDose` with "Enter the usual dose, which the supply is counted by", and the form SHALL show that under "Usual dose". (`src/shared/health.test.ts`; the API's answer in `src/server/routes/health.test.ts`)
11. WHEN a course is posted to `/api/pets/:id/medications` with a `supply`, THE System SHALL store, in the same transaction, a Supply_Entry of kind `count` on the new course with that date and quantity and the signed-in user as author, leaving Refills_Remaining as sent. A `supply` sent with PUT to `/api/medications/:id` SHALL be ignored. (`src/server/routes/health.test.ts`)

## Diagrams

### Component Diagram

```mermaid
graph TD
    shared["src/shared/health.ts, supply.ts, interactions.ts, dosing.ts<br/>schemas, status rules, run-out estimate, dose conflicts,<br/>dose units and amounts"]
    api["src/server/routes/health.ts"]
    pets["src/server/routes/pets.ts<br/>PetSummary"]
    db[("SQLite: vaccinations,<br/>medications, medication_doses,<br/>medication_supplies,<br/>medication_interactions, conditions")]
    tab["health-tab.tsx"]
    forms["health-forms.tsx"]
    panel["dose-panel.tsx<br/>opened from app-shell.tsx"]
    alerts["lib/alerts.ts petAlerts"]
    dash["routes/dashboard.tsx"]
    tl["timeline.tsx and<br/>lib/timeline-items.ts"]
    report["PDF report model<br/>(own spec)"]
    api --> shared
    api --> db
    pets --> db
    forms --> shared
    forms --> api
    tab --> shared
    panel --> shared
    panel --> api
    panel --> pets
    alerts --> shared
    dash --> alerts
    dash --> pets
    tl --> api
    report --> shared
```

### Data Flow

```mermaid
flowchart LR
    user["Owner types dates<br/>from certificate"] --> form["Form validates<br/>shared schema"]
    form --> server["API validates again<br/>and stores"]
    server --> list["GET /api/pets<br/>raw doses, latestLab"]
    list --> browser["Browser: localToday"]
    browser --> status["vaccineStatus and<br/>petAlerts"]
    status --> card["Dashboard card"]
```

### State Machine: Medication_State

```mermaid
stateDiagram-v2
    [*] --> Upcoming: start date after today
    [*] --> Current: start date on or before today
    Upcoming --> Current: today reaches start date
    Current --> Past: today passes end date
    Upcoming --> Past: pet passes away
    Current --> Past: pet passes away
    Past --> [*]
```

A Course_Status exists only in `Current`; in `Past`, a Fixed_Course with Doses_Per_Day carries its doses given out of those expected.

### State Machine: Due_Status of a dose

```mermaid
stateDiagram-v2
    [*] --> NoStatus: no due date, or pet deceased
    [*] --> Fine: due more than 30 days away
    Fine --> DueSoon: due date within 30 days
    DueSoon --> Overdue: today passes due date
    Fine --> Superseded: newer dose recorded
    DueSoon --> Superseded: newer dose recorded
    Overdue --> Superseded: newer dose recorded
    Superseded --> [*]
```

## Constraints

- The app never invents medical facts: no vaccine schedules, booster intervals, doses or drug data. Due dates, doses, frequencies and repeat intervals are only what the user typed. A Next_Dose is arithmetic on two of those facts, the interval entered and the last dose logged.
- Every status is computed from the user's date by the shared functions in `src/shared/health.ts`. The server runs in UTC, so the API returns raw rows and never reads its own clock to decide what is due; the PDF report uses the `today` the browser sends with the request.
- Validation lives in the shared Zod schemas and runs in both the form and the API.
- Records live in the `vaccinations`, `medications` and `conditions` tables (`src/server/db/schema.ts`), each with a `pet_id` foreign key that cascades on delete and a `created_by` reference to `users`. Rows carry `createdAt` only; there is no edit history.
- The Dose_Log lives in `medication_doses` (`medication_id` cascading on delete, `date`, `time`, `dose`, `notes`, `created_by`, `created_at`). It has no uniqueness rule and does not depend on the Repeat_Interval: any course can have Given_Doses, several on one day, so features that count doses (a short course, a prescription's supply) can use the same log.
- A Dose_Amount is the text of what was given ("1/2 pill"), copied when the dose is logged, not a link to the course's Usual_Dose: a course whose unit or usual dose changes later still shows what was given before. It is empty for doses logged before amounts were kept.
- The Dose_Unit lives in `medications.dose_unit` and the usual amount in `medications.amount_per_dose`, the one number behind both the Usual_Dose and the supply estimate. The strength stays apart in `medications.dose`: half a 2.5 mg pill needs both, and the app never works one out from the other.
- The amounts offered for a unit are the steps it divides into, in `src/shared/dosing.ts`. None is picked unless the household set it as the Usual_Dose or, for a course with no measured unit, gave it before.
- A Dose_Time is a clock time beside the date, as an appointment's time is, not a timestamp: the server runs in UTC and never converts it. Gaps between doses are counted on the clock as written, so a household spread over time zones, or a night the clocks change, can be an hour out; the rules are in whole hours and the warning can be overruled.
- Interaction_Rules live in `medication_interactions` (`pet_id`, `medication_a_id`, `medication_b_id`, `hours_apart`, `created_by`, `created_at`). The pair is stored once with the lower course id first, so a rule cannot disagree with itself from the other side; `medications` has a unique index on `(pet_id, id)` only so that the rule's two foreign keys can tie both courses to one pet.
- A rule joins two courses, not two drug names: the app has no drug catalog, and a new course of the same drug is a new row whose rules are entered with it.
- A broken rule is a warning, never a refusal that cannot be passed: the vet may have said otherwise for one dose, and a dose that was given must be recordable. The server makes the check, on every dose logged or moved, so that it sees a dose another household member logged a moment ago, which the browser's copy of the page might not.
- A Never_Rule is judged by the day (a dose of the other course dated the same day), because "together" has no number of hours unless the household enters one; a pair that needs a stated gap is an Hours_Rule. While both courses are being given the Health tab shows the rule as a standing warning on each.
- Doses_Per_Day lives in `medications.doses_per_day`, on its own: it needs no end date, so a medication with no stop date can have its daily doses ticked off too, and a feature that estimates when a supply runs out can read the same column. Missed doses are counted only for a Fixed_Course, so an open-ended medication never gathers a growing count.
- The Supply_History lives in `medication_supplies` (`medication_id` cascading on delete, `kind`, `date`, `quantity`, `created_by`, `created_at`). The quantity on hand is not a column on the course: it is the latest entry, so recording a refill or a count is one insert and the history is kept by construction. A mistaken entry is corrected or removed, or simply followed by a new count.
- A quantity is everything on hand after the refill or the count, not the amount dispensed: the household adds what was left over themselves, and the estimate needs no running total.
- The Run_Out_Date counts by schedule from the Quantity_On_Hand's date (quantity, Amount_Per_Dose, Doses_Per_Day) and does not subtract logged doses, so it works for a household that never ticks doses off. A missed dose makes the supply last longer than estimated, never shorter; a count corrects it. The count day's own doses are taken from the quantity, so a count made after that day's doses reads one day early at most.
- An As_Needed course is the one place the Dose_Log is subtracted, because it has no schedule to count by: each of the Doses_Since takes one Amount_Per_Dose, whatever amount that dose was logged with, as a daily course's estimate takes the usual one for each scheduled dose. A dose counts when it was given after the entry was made (a later day, or the same day and logged later), so a count made in the evening is not charged for the morning's dose. A count puts right whatever has drifted: it replaces the figure, and nothing before it is read again.
- `asNeeded` is a column of its own rather than "neither an interval nor doses per day": a course from before it existed has neither and may well be given twice a day, with only the frequency text to say so.
- The quantity on hand taken with a new course is stored as an ordinary Supply_Entry of kind `count`, so it shows in the Supply_History, can be corrected there, and uses no refill.
- A Run_Out_Date is estimated only for a course with Doses_Per_Day; an As_Needed course is counted by its doses and has none. A Repeating_Medication (one pipette a month) has no Run_Out_Date: its doses follow the Dose_Log, not the calendar. It can still have an Amount_Per_Dose, as its Usual_Dose.
- Amounts and quantities are stored as SQLite reals with at most three decimals (validated), and `runOutDate()` converts them to whole thousandths before dividing, so half and quarter tablets never drift.
- A course's length is not a column. The form turns a length into a stop date; changing the start date afterwards leaves the stop date as it is.
- Missed doses are counted from the course's start date. Entering Doses_Per_Day part-way through a course counts the earlier days with no dose logged as missed, because nothing else was recorded for them.
- A Next_Dose always counts from the Last_Dose, not from a fixed schedule: a dose given late moves every later one, and a month step from the 31st that lands on the 28th continues from the 28th.
- Because the due-soon window is the vaccines' 30 days, a medication that repeats every month or more often reads "Due {date}" from the day a dose is given until the next.
- Every `/api/*` handler is wrapped in `authed()` and listed in the 401 checks in `src/server/app.test.ts`. Any signed-in user can read and change any pet's records.
- "Can't be in the future" is checked twice: the shared schemas refuse a date later than tomorrow in UTC (`isFutureDate`, `src/shared/dates.ts` — the server doesn't know the browser's time zone, and tomorrow in UTC covers every zone's today), and the forms refuse anything after the user's own local today first.
- Every screen works at desktop and phone widths; layout follows the main content width (`@container` queries), not the viewport.

## Correctness Properties

### Property 1: Only the latest dose can alert

*For any* list of doses and any today, every entry returned by `vaccineStatus()` holds the Latest_Dose of its Vaccine_Key, and no two entries share a Vaccine_Key.

**Validates: Requirements 4.1, 5.1, 5.5**

### Property 2: Due status follows the typed due date

*For any* Latest_Dose with due date D and today T on a living pet, the status is `overdue` exactly when D is before T, `due-soon` exactly when T ≤ D ≤ T + 30 days, and none otherwise; a dose with no due date has no status.

**Validates: Requirements 5.2, 5.3, 5.4**

### Property 3: Nothing is due for a pet that has passed away

*For any* doses and any non-null `deceasedOn`, `vaccineStatus()` returns no status and `petAlerts()` returns no due vaccines and no lab alert.

**Validates: Requirements 5.6, 9.3**

### Property 4: Medication state partitions courses

*For any* course and today, `medicationState()` returns exactly one of `current`, `upcoming` and `past`, and the Health tab shows the course in the Medications section exactly when it is not `past`.

**Validates: Requirements 6.1, 6.2, 7.4, 7.6**

### Property 5: Date order is enforced

*For any* input whose due, end or resolved date is before its own start date, the matching schema rejects it on that field, in the form and in the API alike.

**Validates: Requirements 1.3, 2.2, 2.4, 8.4**

### Property 6: Name matching ignores case and punctuation only

*For any* two names that differ only in letter case, spacing or punctuation, `vaccineKey()` returns the same key; *for any* two names whose letters or digits differ, including accents and non-Latin scripts, it returns different keys.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4**

### Property 7: Deleting a pet leaves no health rows

*For any* pet with vaccinations, medications and conditions, deleting the pet leaves no row in those tables referring to it.

**Validates: Requirements 3.8**

### Property 8: Lab alerts show only out-of-range results from the latest report

*For any* set of lab reports for a pet, `latestLab` is the report with the greatest (sample date, id), and every entry in `flagged` is `high` or `low` on that report.

**Validates: Requirements 10.3, 10.4, 9.2**

### Property 9: The next dose is the interval after the last dose

*For any* Repeating_Medication with interval I and Last_Dose L, `nextDoseDue()` is `addInterval(L, I)` unless that is after the end date; with an empty Dose_Log it is the start date. *For any* date D and count n, `addInterval(D, n, "month")` falls in the month n after D's, on D's day of the month or that month's last day, whichever is earlier.

**Validates: Requirements 12.1, 12.2, 12.3**

### Property 10: Nothing is due for an ended course or a pet that has passed away

*For any* Repeating_Medication, `doseDue()` returns nothing when the course's end date is before today or `deceasedOn` is set, and `petAlerts()` returns no `doses` for a Deceased_Pet.

**Validates: Requirements 12.5, 9.3**

### Property 11: A course's length and its dates agree

*For any* start date S and whole number of days n ≥ 1, `courseDays(S, courseEndDate(S, n))` is n; *for any* `current` Fixed_Course, the day `courseStatus()` reports is between 1 and its Course_Length.

**Validates: Requirements 14.1, 14.3**

### Property 12: Missed doses are the shortfall of each day

*For any* Fixed_Course with Doses_Per_Day p over d counted days, `courseDoses()` returns `expected` = d × p and `missed` between 0 and `expected`; logging one more dose on a counted day lowers `missed` by one while that day is short, and leaves it unchanged otherwise.

**Validates: Requirements 14.6**

### Property 13: Nothing about a course shows for a pet that has passed away

*For any* course and any non-null `deceasedOn`, `courseStatus()` and `courseDoses()` return nothing, and `petAlerts()` returns no `courses`.

**Validates: Requirements 14.3, 14.6, 14.7, 9.3**

### Property 14: The supply covers every day before the run-out date and not that day

*For any* quantity q, Amount_Per_Dose a and Doses_Per_Day p, each with at most three decimals, counted on day D of a course already started, `runOutDate()` is D + n days where n is the largest whole number with n × a × p ≤ q, computed exactly.

**Validates: Requirements 15.1, 15.2**

### Property 15: Nothing warns for an ended course or a pet that has passed away

*For any* course whose end date is before today, or any non-null `deceasedOn`, `supplyStatus()` returns nothing, `petAlerts()` returns no `supplies`, and the Calendar has no `supply` event.

**Validates: Requirements 15.6, 9.3**

### Property 20: What is left is never negative and never more than was counted

*For any* quantity q, Amount_Per_Dose a, Doses_Per_Day p or number of Doses_Since n, `onHand()` is between 0 and q, equals q on the day of the count with no dose logged since, and for an As_Needed course is q − n × a wherever that is not negative, computed exactly.

**Validates: Requirements 21.4**
### Property 16: A rule reads the same from both medications

*For any* two courses A and B of one pet with an Interaction_Rule, the rule is one row, `GET /api/pets/:id/health` lists it under A naming B and under B naming A with the same hours, and a dose of A at time T against a dose of B at time U has a Dose_Conflict exactly when a dose of B at U against a dose of A at T does.

**Validates: Requirements 3.6, 18.1, 18.5**

### Property 17: An untimed dose never hides a conflict

*For any* two doses, `minutesApart()` with either Dose_Time removed is no greater than with it present, so removing a time can add a Dose_Conflict and never take one away.

**Validates: Requirements 18.4, 18.5**

### Property 18: What was given is never rewritten

*For any* Given_Dose and any later change to its course's Dose_Unit, Amount_Per_Dose or strength, its Dose_Amount is unchanged.

**Validates: Requirements 19.9**

### Property 19: The usual amount is always among those offered

*For any* Dose_Unit and Amount_Per_Dose, `doseAmounts()` is in ascending order with no amount twice, and contains the Amount_Per_Dose.

**Validates: Requirements 20.3**

## Out of Scope

- Vaccine schedules, booster intervals, suggested due dates or built-in repeat intervals; the only computed dates are the 30-day due-soon window, a Next_Dose from an entered interval, a stop date from an entered length, the next daily dose from the Doses_Per_Day and the Dose_Log, and a Run_Out_Date from the quantity, amount and doses per day entered.
- A supply estimate for a Repeating_Medication or for a course with no schedule kept, one that subtracts the doses logged for a course with Doses_Per_Day, a Run_Out_Date, Calendar event or reminder for an As_Needed course, a default or suggested number of warning days, pack sizes, and units for a quantity (it is a plain number in whatever unit the Amount_Per_Dose uses).
- Giving a refill back when its Supply_Entry is deleted or changed to a count; Refills_Remaining are corrected on the medication form.
- Supply of food or of anything that is not a medication (the food-and-diet spec decides that separately), and supply in the PDF report or on the timeline.
- Scheduled times of day for a day's doses (a Dose_Time records when a dose was given, not when one is due), a dose that is due on some days only, and a course length in weeks; Doses_Per_Day is one number for every day of the course.
- Doses on the timeline for a medication not set to show them (the Health tab and the Calendar list every dose), doses in the PDF report, logging a dose of a drug that is not one of the pet's courses, and logging one dose for several pets at once.
- Changing the supply estimate for a dose that strayed from the Usual_Dose: it counts by schedule (Requirement 15.4) or by the number of doses (Requirement 21.4), each at the Usual_Dose, and a new count corrects it.
- Dose calculation, drug catalogs, built-in or suggested drug interactions, converting between a strength and an amount, and a structured frequency; strength and frequency are free text, and the only interactions are the Interaction_Rules the household enters.
- Interaction rules between drug names or across pets, rules with food or conditions, notes on a rule, a rule that refuses a dose outright, a countdown to when a dose may next be given, and interaction warnings on the Calendar, in reminders or in the PDF report.
- Reminders or notifications outside the app (email, push); a Next_Dose and a Run_Out_Date are Calendar events (calendar spec), which is what a reminder feature reads.
- Dashboard alerts for conditions or for medications with no Repeat_Interval, end date or Doses_Per_Day that are not As_Needed; the dashboard shows only vaccines due, the next dose of a Repeating_Medication, courses in progress, supplies running low and the latest lab report.
- Matching vaccine names beyond `vaccineKey()`: no synonyms, abbreviation expansion or accent folding.
- Per-pet or per-user permissions, edit history, undo after delete, and moving a record to another pet.
- Lab result entry, flagging rules and report pages (lab-results spec), the PDF report's health sections (pdf-health-reports spec), and visits, weights and files on the timeline (visits-and-files spec).
