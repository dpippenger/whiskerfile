# Requirements Document: Food and Diet

## Introduction

The household wants each pet's food on record: what it is fed now and what it was fed before, which foods and treats are its favourites, what it refuses, and whether a diet was prescribed by a vet. Today that lives in the pet's free-form notes or in someone's head, so a vet's "what does she eat, and since when?" is answered from memory, and a weight change cannot be read against the day the food changed.

This spec proposes the smallest version that answers those questions. It adds one record type, the food: a name as typed, whether it is a food or a treat, an optional preference (favourite or refuses), whether a vet prescribed it, free-text feeding instructions, and the optional days it was started and stopped. Foods get their own tab on the pet's page, a row on the timeline, marks on the Weight tab's chart, one line on the dashboard card for a prescription diet, and a section in the PDF health report.

Three decisions shape the feature:

- The app never invents medical facts, and it gives no nutrition advice. It has no food catalog, no ingredients, no calories, no portion sizes and no opinion on what a pet should eat. A food's name, how much is fed and why are whatever the household typed, from the bag or the vet's instructions. A date nobody knows stays empty: the app never fills one in.
- Allergies and intolerances stay where they are, as conditions of kind Allergy (health-records spec). "Refuses" is a preference, not a medical fact. The Food tab shows the pet's allergies beside its food but never stores one.
- A prescription diet is a food marked as prescribed, not a medication. It has no drug, dose or supply, and the Medications list stays a list of drugs. Supplements and anything given as a dose are medications.

Like every other status in the app, where a food stands (fed now, or history) depends on today's date, and the server runs in UTC. The API returns raw rows and the browser works out each Food_Group from `localToday()`; the PDF report uses the `today` the browser sends.

**Status: proposed.** Nothing in this spec is built. Where a criterion names a test file, that is the test that is to prove it; criteria marked "(manual)" are to be checked by hand in a browser. The choices that are the household's to make are listed under "Open Questions for Agreement" at the end, each with the default this spec assumes. Health records, pet profiles, visits and weights, trends, the calendar and PDF reports have their own specs and appear here only where food meets them.

## Glossary

- **Food**: a row in `foods`: a pet, a Food_Kind, a name, and optionally a Food_Opinion, a prescribed mark, feeding text, a reason, a start date, an end date and notes.
- **Food_Kind**: `food` or `treat`, labelled Food and Treat.
- **Food_Opinion**: `favorite` or `refuses`, labelled Favourite and Refuses, or none.
- **Prescribed_Food**: a Food whose `prescribed` is true: a diet a vet told the household to feed.
- **Feeding_Text**: `feeding`, free text on how much and how often, as fed or as instructed, such as "40 g twice a day".
- **Start_Date**, **End_Date**: `startDate` and `endDate`, the first and last day the food was fed. Each is optional; an unknown day is left empty.
- **Food_Group**: `refused`, `current` or `past`, computed for a Food by `foodGroup()` in `src/shared/foods.ts`.
- **Diet_Mark**: a dated label ("Started {name}" or "Stopped {name}") computed by `dietMarks()` for the weight chart.
- **Food tab**: the Food tab of a pet's page, at `/pets/:id/food`.
- **Local_Today**, **Deceased_Pet**, **Active_Condition**, **Condition_Kind**, **Pet_Summary**: as in `docs/specs/health-records/spec.md`.
- **Reader_Date**, **Report_Period**, **Report_Model**, **Report_Page**: as in `docs/specs/pdf-health-reports/spec.md`.

## Requirements

### Requirement 1: Food validation

**User Story:** As a household member, I want to record a food with only what I know, so that a favourite treat takes a moment to enter and nothing is made up to fill a gap.

#### Acceptance Criteria

1. THE `foodInput` schema in `src/shared/foods.ts` SHALL require a name of 1 to 120 characters after trimming, with the message "Enter the food", and a `kind` that is a Food_Kind. (`src/shared/foods.test.ts`)
2. THE schema SHALL accept an `opinion` that is a Food_Opinion, storing an empty or null one as no opinion, and SHALL require a boolean `prescribed`. (`src/shared/foods.test.ts`)
3. THE schema SHALL accept optional `feeding` (up to 120 characters), `reason` (120) and `notes` (2,000) as free text, trimming each and storing a blank one as null. (`src/shared/foods.test.ts`)
4. THE schema SHALL accept `startDate` and `endDate` each as a real calendar date in `YYYY-MM-DD` form, an empty string or null, storing empty as null; an invalid one is refused with "Use a valid date", and one later than tomorrow in UTC with "Can't be in the future" (`isFutureDate`, `src/shared/dates.ts`). (`src/shared/foods.test.ts`)
5. IF both dates are set and `endDate` is before `startDate`, THEN THE schema SHALL reject the food on `endDate` with "Must be on or after the start date"; the same day is accepted, and so is an End_Date with no Start_Date. (`src/shared/foods.test.ts`)
6. THE System SHALL accept any name the user types and SHALL offer no built-in list of foods, brands, flavours or amounts. (manual)

### Requirement 2: Foods API

**User Story:** As a household member, I want to add, change and delete a pet's foods, so that the record follows what the pet really eats.

#### Acceptance Criteria

1. WHEN a valid body is posted to `/api/pets/:id/foods`, THE System SHALL store the Food with the pet id, the signed-in user as author and the creation time, and respond 201 with the stored row. (`src/server/routes/foods.test.ts`)
2. WHEN a valid body is sent with PUT to `/api/foods/:id`, THE System SHALL replace every editable field, keep the Food on its pet, and respond 200 with the updated row. (`src/server/routes/foods.test.ts`)
3. WHEN DELETE is sent to `/api/foods/:id`, THE System SHALL remove the Food and respond 204. (`src/server/routes/foods.test.ts`)
4. WHEN `GET /api/pets/:id/foods` is called, THE System SHALL return the pet's Foods in case-insensitive name order, then by id, each row carrying its author's name, with no Food_Group and no computed date. (`src/server/routes/foods.test.ts`)
5. IF the pet or Food does not exist, or the id is not a positive integer, THEN THE System SHALL respond 404 with "Pet not found" or "Food not found". (`src/server/routes/foods.test.ts`)
6. IF a body fails the schema, THEN THE System SHALL respond 400 with a `fields` object keyed by field name and write nothing. (`src/server/routes/foods.test.ts`)
7. THE System SHALL wrap every route in this spec in `authed()` and refuse unauthenticated calls with 401. (`src/server/app.test.ts`)
8. WHEN a pet is deleted, THE database SHALL remove its Foods through an `ON DELETE CASCADE` foreign key. (`src/server/routes/foods.test.ts`)

### Requirement 3: Food groups and wording

**User Story:** As a household member, I want foods sorted into what is fed now, what is refused and what is history, judged from my own date.

#### Acceptance Criteria

1. THE `foodGroup()` function SHALL return `refused` for a Food whose opinion is `refuses`, whatever its dates and whether or not the pet is a Deceased_Pet. (`src/shared/foods.test.ts`)
2. OTHERWISE, THE function SHALL return `past` when the End_Date is before the `today` it is given, or when the pet is a Deceased_Pet (any set date of passing counts, even one after that day, the rule `medicationState()` uses). (`src/shared/foods.test.ts`)
3. OTHERWISE, THE function SHALL return `current`; a Food on its End_Date is still `current`, and so is one with no dates at all. (`src/shared/foods.test.ts`)
4. THE `foodDates()` function SHALL word a Food's dates as "Started {start}, stopped {end}", "Started {start}" or "Stopped {end}", and return an empty string when it has neither date. (`src/shared/foods.test.ts`)
5. THE `prescribedDiet()` function SHALL return the names of the Prescribed_Foods whose Food_Group is `current`, in name order, and so none for a Deceased_Pet. (`src/shared/foods.test.ts`)

### Requirement 4: Food tab

**User Story:** As a household member, I want one screen with what the pet eats, loves and refuses, so that anyone feeding it or answering a vet has the same answer.

#### Acceptance Criteria

1. THE pet's page SHALL offer a **Food** tab after Health, at `/pets/:id/food`, and the tab SHALL compute every Food_Group from Local_Today and the pet's `deceasedOn`. (manual)
2. THE Diet section SHALL list the `current` Foods of kind `food`, and the Treats section the `current` Foods of kind `treat`, each in name order; with none, each SHALL show "None current." (manual)
3. THE Diet and Treats sections SHALL show each Food with its name, a "Prescribed" badge for a Prescribed_Food, a "Favourite" badge for a `favorite`, its Feeding_Text, its `foodDates()` wording when not empty, its reason, its notes as typed and "Added by {author}". (manual)
4. WHEN any Food is `refused`, THE tab SHALL list those Foods under "Refuses" in name order, each with its name, a "Treat" badge for a treat, a "Prescribed" badge for a Prescribed_Food, its `foodDates()` wording when not empty, notes and author; with none it SHALL show no such section. (manual)
5. WHEN any Food is `past`, THE tab SHALL list those Foods, muted, under "History" as "{Food or Treat} · {foodDates() wording}", newest End_Date first and those without one last; with none it SHALL show no such section. (manual)
6. THE tab SHALL give every Food an edit button labelled "Edit {name}", 44 px square on phones and 36 px from the `md` breakpoint, that opens the Food form. (manual)
7. THE tab SHALL lay out in one column, and in two columns when the main content area is wide (`@5xl/main`), and work at 360 px and 1440 px wide. (manual)

### Requirement 5: Food form

**User Story:** As a household member, I want a quick form that catches mistakes and never fills in facts for me.

#### Acceptance Criteria

1. THE "Add record" chooser SHALL offer **Food** with the hint "A food or treat, and what your pet makes of it", opening a dialog titled "Add food"; editing SHALL use "Edit food". (manual)
2. THE form SHALL offer the kind (Food or Treat), the name, a preference (No preference noted, Favourite, Refuses), a "Prescribed by a vet" checkbox, "How much and how often", Reason, Started, Stopped and Notes. (manual)
3. WHEN the form opens for a new Food, THE form SHALL select Food and "No preference noted", leave the checkbox clear and leave every other field empty, the dates included, with the hint "Leave a date empty if you don't know it." (manual)
4. THE "How much and how often" field SHALL be free text with the hint "As you feed it, or as the vet or the label says." and no suggested value. (manual)
5. WHEN the user saves, THE form SHALL validate with the `foodInput` schema the server uses and mark each failing field, with "Check the highlighted fields." beside the actions; field errors the server returns SHALL be shown the same way. (manual)
6. IF Started or Stopped is after Local_Today, THEN THE form SHALL refuse it with "Can't be in the future" (a stricter bound than the shared schema's tomorrow-in-UTC one), and both date inputs SHALL carry `max` = Local_Today. (manual)
7. WHEN editing, THE form SHALL offer Delete, which turns into "Confirm delete" on the first press, deletes on the second, and disarms when it loses focus. (manual)
8. WHEN a save or delete succeeds, THE form SHALL refresh the pet's cached queries and the pet list, then close. (manual)

### Requirement 6: Allergies stay conditions

**User Story:** As a household member deciding what to feed, I want the pet's allergies in front of me without recording them twice.

#### Acceptance Criteria

1. WHEN the pet has an Active_Condition of Condition_Kind `allergy`, THE Food tab SHALL list each one's title under "Allergies", with a link to the pet's Health tab; with none it SHALL show no such section. (manual)
2. THE System SHALL NOT create, change or delete a condition from a Food, and SHALL NOT store an allergy or intolerance on a Food. (`src/server/routes/foods.test.ts`)
3. THE Food form SHALL say beneath the preference "For an allergy or intolerance, add a Condition instead." (manual)

### Requirement 7: Timeline rows

**User Story:** As a household member, I want a change of food on the pet's timeline alongside visits and weigh-ins, so that I can see what else happened around it.

#### Acceptance Criteria

1. THE `timelineItems()` function SHALL place each Food that has a Start_Date on that date, sorted with the other items newest day first and newest added first within a day, and SHALL leave out a Food with no Start_Date. (`src/web/lib/timeline-items.test.ts`)
2. THE timeline SHALL show a Food with a utensils icon, its name, a "Treat" badge for a treat, a "Prescribed" badge for a Prescribed_Food, a "Favourite" or "Refuses" badge for its Food_Opinion, its `foodDates()` wording, its Feeding_Text and the author. (manual)
3. THE Food row SHALL have an edit button opening the same form as the Food tab. (manual)

### Requirement 8: Diet changes on the weight chart

**User Story:** As a household member, I want to see when the food changed on the weight chart, so that I can read a gain or loss against it.

#### Acceptance Criteria

1. THE `dietMarks()` function in `src/shared/foods.ts` SHALL return, for each Food of kind `food`, one Diet_Mark "Started {name}" on its Start_Date and one "Stopped {name}" on its End_Date, for whichever of the two it has, whatever its Food_Opinion; a treat and a Food with no dates produce none. (`src/shared/foods.test.ts`)
2. THE function SHALL order Diet_Marks by date, then by label. (`src/shared/foods.test.ts`)
3. THE `weightTrendOption()` function SHALL accept optional Diet_Marks and draw a dashed vertical line, in the theme's grid colour and not the pet's chart colour, at each one dated from the first weight to the last weight inclusive; with no marks given, the option SHALL equal the one built today. (`src/shared/trend-options.test.ts`)
4. THE Weight tab SHALL pass the pet's Diet_Marks to its chart and list the marks the chart draws beneath it under "Diet changes", newest first, each as "{date} · {label}"; with none drawn it SHALL show no such list. (manual)
5. THE Trends tab, the Compare page and the PDF report SHALL draw their weight charts without Diet_Marks. (manual)

### Requirement 9: Prescription diet on the dashboard

**User Story:** As a household member about to feed several pets, I want each card to say which pet is on a prescribed diet, so that nobody gives it the wrong bowl.

#### Acceptance Criteria

1. THE `GET /api/pets` response SHALL give each Pet_Summary a `prescribedFoods` array of every Prescribed_Food's `id`, `kind`, `name`, `opinion`, `startDate` and `endDate`, in name order, empty for a pet with none, and the server SHALL NOT use its own clock to choose them. (`src/server/routes/foods.test.ts`)
2. WHEN `prescribedDiet()`, called with Local_Today and the pet's `deceasedOn`, returns at least one name, THE dashboard card SHALL show "Prescription diet: {names}", the names separated by commas; otherwise it SHALL show no such line. (manual)
3. THE dashboard SHALL show nothing else about food: no favourites, treats, refusals or alerts. (manual)

### Requirement 10: Diet in the PDF health report

**User Story:** As a vet, I want the pet's diet in the report with the dates it changed, so that I can read it beside the weights and lab results.

#### Acceptance Criteria

1. THE Report_Model SHALL keep each Food that overlaps the Report_Period: one that started on or before `to` (if set) or has no Start_Date, and has no End_Date or ended on or after `from` (if set). WHILE no Report_Period is set, it SHALL keep every Food. (`src/server/report/model.test.ts`)
2. THE Report_Model SHALL give each kept Food its Food_Group from `foodGroup()` as of the Reader_Date and the pet's `deceasedOn`. (`src/server/report/model.test.ts`)
3. WHEN at least one Food is kept, THE Report_Page SHALL show a "Diet" section after Conditions, as a table in name order with the columns Food, Feeding, Dates and Reason; with none kept, the section SHALL be left out. (`src/server/routes/reports.test.ts` for the section and its absence; the layout is manual)
4. THE Food column SHALL show the name marked "treat", "prescribed", "favourite", "refuses" and "current" as each applies ("current" for the `current` Food_Group), with the notes printed beneath; the Dates column SHALL read "{start} to {end}", "{start} onwards", "Until {end}", or stay empty with neither date. (manual)
5. THE Report_Page SHALL escape every typed Food text, as it does all other typed text. (`src/server/routes/reports.test.ts`)

## Diagrams

### Data Model

```mermaid
erDiagram
    pets ||--o{ foods : "petId (cascade)"
    users ||--o{ foods : createdBy
    foods {
        integer id PK
        integer petId FK
        text kind
        text name
        text opinion
        integer prescribed
        text feeding
        text reason
        text startDate
        text endDate
        text notes
        integer createdBy FK
        integer createdAt
    }
```

### Component Diagram

```mermaid
graph TD
    shared["src/shared/foods.ts<br/>schema, groups, marks"]
    api["src/server/routes/foods.ts"]
    pets["src/server/routes/pets.ts<br/>prescribedFoods"]
    db[("SQLite: foods")]
    tab["Food tab"]
    form["Food form"]
    tl["Timeline"]
    weight["Weight tab chart"]
    dash["Dashboard card"]
    report["PDF report model"]
    conditions["Conditions of kind allergy<br/>(health-records spec)"]
    api --> shared
    api --> db
    pets --> db
    form --> shared
    form --> api
    tab --> shared
    tab --> api
    tab --> conditions
    tl --> api
    weight --> shared
    dash --> shared
    dash --> pets
    report --> shared
```

### Data Flow

```mermaid
flowchart LR
    user["Household types name,<br/>feeding and known dates"] --> form["Form validates<br/>foodInput"]
    form --> server["API validates again<br/>and stores"]
    server --> rows["Raw rows:<br/>no group, no computed date"]
    rows --> browser["Browser: localToday"]
    browser --> group["foodGroup, dietMarks,<br/>prescribedDiet"]
    group --> screens["Food tab, timeline,<br/>weight chart, dashboard"]
    rows --> pdf["PDF report:<br/>today sent by the browser"]
```

### Food_Group decision

```mermaid
flowchart TD
    start["A Food, today,<br/>the pet's deceasedOn"] --> refuses{"Opinion is refuses?"}
    refuses -->|Yes| refused["refused"]
    refuses -->|No| gone{"Pet has passed away?"}
    gone -->|Yes| past["past"]
    gone -->|No| ended{"End date before today?"}
    ended -->|Yes| past
    ended -->|No| current["current"]
```

## Constraints

- The app never invents medical facts and gives no nutrition advice: no food catalog, ingredients, calories, portions, schedules or suggested amounts. Every name, amount, reason and date is one the household typed, and an unknown date is stored as null.
- Every Food_Group is computed by `foodGroup()` in `src/shared/foods.ts` from the `today` it is given. The server runs in UTC, so the API returns raw rows and never reads its own clock to decide what is current; the PDF report uses the `today` the browser sends.
- Validation lives in the shared `foodInput` schema and runs in both the form and the API.
- Foods live in a new `foods` table (`src/server/db/schema.ts`, with a generated migration) with a `pet_id` foreign key that cascades on delete and a `created_by` reference to `users`. Rows carry `createdAt` only; there is no edit history. Nothing else in the schema changes: no column is added to `medications` or `conditions`.
- Allergies and intolerances are conditions of kind `allergy`; the Food tab reads them and never writes them.
- Every `/api/*` handler is wrapped in `authed()` and listed in the 401 checks in `src/server/app.test.ts`. Any signed-in user can read and change any pet's Foods.
- The weight chart option stays one shared function (`weightTrendOption` in `src/shared/trend-options.ts`); Diet_Marks are an optional argument, so charts that do not pass them are unchanged.
- No new dependency is needed. Every screen works at desktop and phone widths; layout follows the main content width (`@container` queries), not the viewport. The UI is dark only.

## Correctness Properties

### Property 1: Every food is in exactly one group

*For any* Food, any today and any `deceasedOn`, `foodGroup()` returns exactly one of `refused`, `current` and `past`, and the Food tab shows the Food in exactly one of Diet or Treats (`current`), Refuses (`refused`) and History (`past`).

**Validates: Requirements 3.1, 3.2, 3.3, 4.2, 4.4, 4.5**

### Property 2: Nothing is current for a pet that has passed away

*For any* Foods and any non-null `deceasedOn`, no Food's group is `current` and `prescribedDiet()` returns no names.

**Validates: Requirements 3.2, 3.5, 9.2**

### Property 3: Date order is enforced

*For any* input with both dates set and `endDate` before `startDate`, `foodInput` rejects it on `endDate`, in the form and in the API alike; *for any* input with at most one date set, the dates never cause a rejection unless one is invalid or in the future.

**Validates: Requirements 1.4, 1.5, 5.5**

### Property 4: No date is invented

*For any* Food stored with an empty Start_Date or End_Date, that date is null in the stored row and in every API response, the Food produces no timeline row without a Start_Date, and it produces no Diet_Mark for the missing date.

**Validates: Requirements 1.4, 2.4, 7.1, 8.1**

### Property 5: Marks come only from typed dates

*For any* list of Foods, every Diet_Mark's date equals the Start_Date or End_Date of a Food of kind `food`, and the number of marks equals the number of non-null dates on those Foods.

**Validates: Requirements 8.1, 8.2**

### Property 6: Marks never change the chart's range

*For any* weights and Diet_Marks, the option from `weightTrendOption()` has the same axes and weight series as the one built without marks, and draws a line only for marks dated from the first weight to the last.

**Validates: Requirements 8.3**

### Property 7: Deleting a pet leaves no foods

*For any* pet with Foods, deleting the pet leaves no row in `foods` referring to it.

**Validates: Requirements 2.8**

### Property 8: Report period membership

*For any* Foods and any Report_Period, every Food the Report_Model keeps overlaps the period as Requirement 10.1 defines it, and no Food that overlaps is dropped.

**Validates: Requirements 10.1**

## Out of Scope

- Nutrition advice of any kind: what or how much a pet should eat, calories, ingredients, a food catalog or database, barcode scanning, recall notices, and warnings that a food conflicts with an allergy or condition.
- Structured amounts and schedules: grams per meal, meals per day, feeding times, a per-meal feeding log, appetite or water-intake tracking. Feeding_Text is free text.
- Structured brand, product, flavour and texture fields; they are typed into the name or the notes.
- A shopping list, stock on hand, reorder or run-out warnings for food. The prescription-supply work (#55) is not built and its supply model belongs to medications; whether a food should reuse it is decided after it exists (Open Question 5).
- Reminders, notifications and Calendar events for food.
- Dates in the future: a planned change of diet is entered on the day it happens.
- Storing an allergy or intolerance on a Food, linking a Food to a condition, a vet or a visit, and photos or files on a Food.
- Name suggestions from foods already entered, copying a Food to another pet, and a household-wide food list.
- Diet_Marks on the Trends tab, the Compare page, lab trend charts and the PDF report's weight chart; food on the vet's page.
- A rating scale or a "likes" level between Favourite and no preference, and a history of how a preference changed; editing a Food replaces its opinion.
- Supplements and anything given as a dose; they are medications (health-records spec).
- Per-pet or per-user permissions, edit history, undo after delete, and moving a Food to another pet.

## Open Questions for Agreement

Each question is the household's to decide. The spec above assumes the recommended default; choosing the alternative changes only the requirements named.

1. **Where food lives on the pet's page.** Recommended: its own **Food** tab after Health (Requirement 4). Alternative: Diet, Treats and Refuses sections on the Health tab, with no new tab, which keeps everything a vet asks about on one screen but makes that screen long on a phone.
2. **How a prescription diet is recorded.** Recommended: a Food with "Prescribed by a vet" ticked (Requirements 1.2, 9), so the Medications list stays a list of drugs. Alternative: record it as a medication, with no prescribed mark on a Food; then it shows on the Health tab and the calendar like a course, but its dose and frequency fields do not fit a food and it is missing from the Food tab.
3. **Food on the dashboard.** Recommended: one line, "Prescription diet: {names}", on the card of a living pet that has one (Requirement 9). Alternative: nothing about food on the dashboard, which drops Requirement 9 and the `prescribedFoods` field.
4. **Diet changes on the weight chart.** Recommended: dashed marks on the Weight tab's chart with a "Diet changes" list beneath it (Requirement 8). Alternative: leave the chart alone in the first version and read diet against weight on the timeline, where both already sit in date order; this drops Requirement 8.
5. **Shopping and reorder.** Recommended: none in the first version; once the prescription-supply work (#55) is built, decide whether a Prescribed_Food should reuse its supply and run-out estimate. Alternative: plan supply tracking for food now, alongside #55, which needs the structured amounts of Question 6.
6. **How much and how often.** Recommended: one free-text field (Requirement 1.3), as medications keep dose and frequency. Alternative: a numeric amount with a unit and meals per day; needed only if a run-out estimate is wanted (Question 5), and it would be typed by the household, never suggested.
7. **Preferences.** Recommended: Favourite, Refuses or nothing noted (Requirement 1.2). Alternative: add a middle "Likes" level, or a 1 to 5 rating.
