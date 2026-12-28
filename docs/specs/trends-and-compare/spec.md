# Requirements Document: Trends and Compare

## Introduction

Whiskerfile charts a pet's numbers over time. The Trends tab on a pet's page draws a chart for each chosen metric: weight, and every lab test with a numeric result. The Weight tab draws the same weight chart above its table. The Compare page puts one metric for several pets on a single chart, against the date or against each pet's age. A test's row on a lab report opens into the same lab chart.

The charts are read by pointing at them. A crosshair finds the nearest reading from anywhere on the plot, a legend names every mark, and period buttons zoom to the latest months or years. On the Trends tab the charts act as one: they cover the same dates, zoom together, and pointing at a day in one shows that day's readings in all.

All of these charts are built the same way. Pure functions in `src/shared/series.ts` turn stored readings into series. Pure functions in `src/shared/trend-options.ts` turn those series into ECharts option objects. Both run without a browser and are unit tested. A small React component (`src/web/components/charts/echart.tsx`) draws an option with tree-shaken ECharts and its SVG renderer. Two API routes (`src/server/routes/series.ts`) feed the Compare page.

Dates are stored as `YYYY-MM-DD` text. Charts turn each date into midnight UTC and display in UTC, so a point stays on its own calendar day in any time zone. Lab results are plotted in one unit per chart. Anything that cannot be drawn (another unit, no number, no birth date) is counted or named, never dropped silently from the page.

The PDF health report reuses these chart options with a print theme; its layout is specified in `docs/specs/pdf-health-reports/spec.md`. Lab entry, flags and the analyte catalog, and weight entry have their own specs and appear here only as data sources.

## Glossary

- **Calendar_Date**: a date stored as `YYYY-MM-DD` text, with no time or zone.
- **Numeric_Result**: a lab result whose printed text parsed to a number (`value` not null), including limit values such as `<0.5`.
- **Limit_Value**: a Numeric_Result printed with a comparator (`<`, `<=`, `>`, `>=`).
- **Series_Unit**: the one unit a chart plots: the unit of the most recent Numeric_Result considered. A missing unit and an empty unit count as the same unit.
- **Lab_Series**: the output of `labSeries`: `unit`, `points`, `otherUnits` and `unread`.
- **Range_Band**: the shaded area under a lab chart showing each result's printed reference range.
- **Limit_Line**: a dashed line at a printed lower or upper reference limit, drawn for one-sided ranges too.
- **Zoom_Window**: the part of the x axis in view, as `[from, to]`, or null for all of it. The page holds it, not the chart.
- **Period**: a preset Zoom_Window counted back from the latest reading: 3M, 6M, 1Y, 2Y or 5Y.
- **Left_Out**: a pet missing from a comparison, with a reason: `no-data`, `other-unit`, `no-birth-date` or `before-birth`.
- **Screen_Theme**: `CHART_THEME`, the app's dark-theme chart colours, interactive.
- **Print_Theme**: `PRINT_THEME`, paper colours, not interactive.
- **Zoom_Slider**: the ECharts `slider` dataZoom under a chart.
- **Metric**: something that can be charted: weight, or one lab test (analyte).

## Requirements

### Requirement 1: Calendar dates stay on their day

**User Story:** As an owner in any time zone, I want each reading plotted on the date it was taken, so that a chart never shows a result a day early or late.

#### Acceptance Criteria

1. THE `dateToUtc` function SHALL return midnight UTC of a Calendar_Date in milliseconds (`Date.UTC(y, m - 1, d)`). (`src/shared/series.test.ts`)
2. THE lab, weight and compare chart options SHALL set `useUTC: true`. (`src/shared/trend-options.test.ts` checks the lab chart; the others share the same base)
3. THE lab and weight charts, and the Compare chart against date, SHALL use an x axis of type `time`. (`src/shared/trend-options.test.ts`)
4. WHEN a chart is viewed in a browser set to a time zone east or west of UTC, THE System SHALL show each point and its tooltip on its stored Calendar_Date. (manual)

### Requirement 2: One lab test as one series

**User Story:** As an owner, I want a test's history drawn in a single unit, so that a change of lab or unit never draws a false jump.

#### Acceptance Criteria

1. THE `labSeries` function SHALL order results oldest first by date, then by `order` (the report id) within a day. (`src/shared/series.test.ts`)
2. THE `labSeries` function SHALL set the Series_Unit to the unit of the most recent Numeric_Result, or null when that result has no unit. (`src/shared/series.test.ts`)
3. THE `labSeries` function SHALL plot only Numeric_Results in the Series_Unit. (`src/shared/series.test.ts`)
4. THE `labSeries` function SHALL count Numeric_Results in another unit as `otherUnits` and results without a number (such as `Negative`) as `unread`, without plotting them. (`src/shared/series.test.ts`)
5. THE `labSeries` function SHALL keep each point's printed text and comparator, and SHALL set its flag with `flagResult` from the shared lab rules. (`src/shared/series.test.ts`)

### Requirement 3: Reference range band

**User Story:** As an owner, I want each result's printed range shaded under the line, so that I can see at a glance when a value left its range.

#### Acceptance Criteria

1. THE `rangeBand` function SHALL return, per point, its x (`dateToUtc` of its date), `low` = `refLow` and `height` = `refHigh - refLow` WHEN both limits are present and `refHigh >= refLow`, with the printed `refLow` and `refHigh` themselves for the Limit_Lines. (`src/shared/series.test.ts`)
2. IF a point has only one limit, no limits, or `refHigh < refLow`, THE `rangeBand` function SHALL return null `low` and `height` for it, so the band breaks there. (`src/shared/series.test.ts`)
3. THE lab chart SHALL draw the band as two series, `range-low` and `range`, stacked in stack `range` with `stackStrategy: "all"`, so a range with a negative lower limit (such as -2 to 2) is drawn from that limit rather than from zero. (`src/shared/trend-options.test.ts`)
4. THE band and Limit_Line series SHALL be stepped (`step: "middle"`), silent, without symbols, and left out of the tooltip (`tooltip.show: false`), so the crosshair finds only results; the band series SHALL have no visible lines, with `connectNulls: false`, and only `range` SHALL be filled, in the theme's band colour. With `step: "middle"` the band splits at the midpoint between results, so each result — the latest included — sits over the range printed on its own report, and the band SHALL be stretched half a neighbouring gap past the first and last results (30 days either side when there is no gap, within the padded axis), so a single result shows its range. (`src/shared/trend-options.test.ts`)
5. THE lab chart SHALL draw every printed limit as a Limit_Line (`limit-low`, `limit-high`), so a one-sided range such as "≤ 14" shows although it has no band. (`src/shared/trend-options.test.ts`)
6. WHEN the `ranges` option is false, THE lab chart SHALL leave out the band and the Limit_Lines, so the y axis fits the results alone. (`src/shared/trend-options.test.ts`)

### Requirement 4: Ages and multi-pet comparison series

**User Story:** As an owner of several pets, I want one test for all of them on one chart, by date or by age, so that I can see how each compares at the same age.

#### Acceptance Criteria

1. THE `ageInYears` function SHALL return the age on a date as `years + months / 12 + days / 365.25`, counted from the birth date with the shared `elapsed` rule, and null IF the date is before the birth date or either date is invalid. (`src/shared/series.test.ts`)
2. WHEN a pet has no Numeric_Result, THE `compareSeries` function SHALL leave it out as `no-data`. (`src/shared/series.test.ts`)
3. WHEN the axis is `age` AND a pet has no birth date, THE `compareSeries` function SHALL leave it out as `no-birth-date`. (`src/shared/series.test.ts`)
4. WHEN the axis is `age`, THE `compareSeries` function SHALL drop results dated before the pet's birth date, and SHALL leave the pet out as `before-birth` IF none remain. (`src/shared/series.test.ts`)
5. THE `compareSeries` function SHALL set one Series_Unit from the latest remaining Numeric_Result across all pets (by date, then `order`), so results that cannot be placed never choose the unit. (`src/shared/series.test.ts`)
6. IF a placeable pet has no result in the Series_Unit, THE `compareSeries` function SHALL leave it out as `other-unit`. (`src/shared/series.test.ts`)
7. THE `compareSeries` function SHALL give each plotted pet its Series_Unit points, oldest first, with x = `dateToUtc(date)` on the date axis or `ageInYears(dob, date)` on the age axis, and SHALL keep plotted pets in input order. (`src/shared/series.test.ts`)
8. THE `compareSeries` function SHALL sort Left_Out pets by name (`localeCompare`). (`src/shared/series.test.ts`)
9. THE `compareSeries` function SHALL count, on each plotted pet, the results not drawn: `unread` (no number), `otherUnits` (another unit) and, on the age axis, `beforeBirth` (dated before the birth date). (`src/shared/series.test.ts`)

### Requirement 5: Chart layout, themes, padding and zoom

**User Story:** As an owner, I want charts that read well on screen and on paper, whether a pet has one reading or years of them.

#### Acceptance Criteria

1. THE chart option builders SHALL default to the Screen_Theme and accept the Print_Theme, which uses darker text, darker flag colours, a visible grid and band, and `interactive: false`. (`src/shared/trend-options.test.ts`)
2. WHILE the theme is not interactive, THE options SHALL set `animation: false`, `tooltip.show: false`, a grid bottom of 24, and SHALL have no `dataZoom` key at all. (`src/shared/trend-options.test.ts`)
3. THE `timePadding` function SHALL set the time axis `min` and `max` 3% of the span either side of the points, or 30 days either side WHEN every point falls within one day, and neither for no points. A `span` option SHALL replace these bounds, so a page's charts can share them. (`src/shared/trend-options.test.ts`)
4. THE Compare chart against age SHALL use no time padding and a `value` x axis named "Age (years)", with room for the name between the labels and the Zoom_Slider. (`src/shared/trend-options.test.ts`)
5. WHILE the theme is interactive, THE options SHALL include one Zoom_Slider (`filterMode: "none"`), shown WHEN a lab or weight chart has 8 or more points (on Compare: any one pet has 8 or more) and otherwise hidden, so every screen chart can be zoomed by the page. (`src/shared/trend-options.test.ts`)
6. THE time axis SHALL hide overlapping labels and name the month on day ticks (`{MMM} {d}`), and the y axis SHALL scale to the data rather than start at zero, with solid hairline gridlines. On screen the weight line SHALL have a wash of the pet's colour under it that fades out, never a solid block, as the axis does not start at zero; a printed chart SHALL have none. (manual)
7. THE tooltip SHALL trigger from anywhere on the plot (`trigger: "axis"`), with a crosshair that snaps to the nearest reading, and be confined to the chart. (manual)
8. WHEN a reader swipes vertically over a chart on a phone, THE page SHALL scroll; zooming is done with the Periods and the Zoom_Slider, not by dragging in the chart. (manual)
9. THE `chartPeriods` function SHALL offer the Periods shorter than the whole history, each ending just after the latest reading rather than today, and none for a history too short for any. (`src/shared/series.test.ts`)
10. WHILE a chart is zoomed, THE System SHALL fit its y axis to what is in view with `visibleY`: round bounds around the points in view, the heights at which lines enter and leave it, and the Limit_Lines crossing it (each only as far as midway to the next result, as drawn), without counting the band's stacked heights. The window SHALL be the one the chart shows, which it moves when the page's reaches past its own dates, so no reading in view is cut off. (`src/shared/trend-options.test.ts`, `src/web/components/charts/echart.test.tsx`)

### Requirement 6: Points and tooltips

**User Story:** As an owner, I want flagged and limit results to stand out, and tooltips that show what the report printed.

#### Acceptance Criteria

1. THE lab chart SHALL draw its values line in the pet's colour. WHEN a point's flag is `high` or `low` it SHALL be a triangle in the theme's flag colour, pointing up for high and down for low, so a flag never rests on colour alone; otherwise it SHALL be a circle in the pet's colour. (`src/shared/trend-options.test.ts`)
2. THE lab and Compare charts SHALL draw a Limit_Value as a hollow point (filled with the theme's surface colour, outlined in its own) and other results as filled points. On a line of 20 or more points, unflagged results that are not Limit_Values SHALL shrink to small dots. (`src/shared/trend-options.test.ts`)
3. THE lab tooltip SHALL show the date formatted as elsewhere in the app, the printed text in bold, the unit, "▲ High" or "▼ Low" for a flagged result, "Range" with the printed range when there is one, and the change since the result before it with that one's date. Results of the same day SHALL all be listed. (`src/shared/trend-options.test.ts`)
4. THE weight tooltip SHALL show the date and the weight as formatted by the caller, in bold, followed by the reader's unit, and the change since the weight before it. (`src/shared/trend-options.test.ts`)
5. THE Compare chart SHALL draw one line per pet in its colour with no Range_Band. Its tooltip SHALL be headed by the date or age pointed at and list every pet with a reading by then: its latest label in bold with the unit, its name, and that reading's date when it is not the date pointed at. (`src/shared/trend-options.test.ts`)
6. THE tooltips SHALL pass every piece of data text (dates, printed values, units, ranges, pet names) through `escapeHtml`, which escapes `& < > " '`. (`src/shared/trend-options.test.ts`)
7. THE `changeSince` function SHALL return the difference from the point before, rounded to six decimals, with that point's date, and null for the first point or when either is a Limit_Value. THE `formatChange` function SHALL sign it (`+3.3`, `−0.2`), with no sign for one that shows as zero; the lab report and Weight tab use it too. (`src/shared/series.test.ts`)

### Requirement 7: Chart component

**User Story:** As a developer, I want one component that draws any option, so that every screen chart behaves the same.

#### Acceptance Criteria

1. THE `EChart` component SHALL register only the line chart, grid, tooltip and slider-zoom components and the SVG renderer, and SHALL draw with `renderer: "svg"`. (manual)
2. WHEN the option changes, THE `EChart` component SHALL replace the chart's option (`notMerge: true`) and apply the Zoom_Window again, so it survives. WHILE the reader prefers reduced motion, the chart SHALL not animate. (`src/web/components/charts/echart.test.tsx`; reduced motion is manual)
3. WHEN its container changes size, THE `EChart` component SHALL resize the chart. (manual)
4. WHEN it unmounts, THE `EChart` component SHALL stop observing its container and dispose the chart. (manual)
5. THE `EChart` component SHALL render a `role="img"` container with the given `aria-label`. (manual)
6. WHEN the reader moves the Zoom_Slider, THE `EChart` component SHALL report the new Zoom_Window (null for everything); WHEN its `zoom` prop changes, it SHALL show that window and report nothing. (`src/web/components/charts/echart.test.tsx`)
7. WHEN given `sync`, THE `EChart` component SHALL report the x pointed at, and WHILE another chart is pointed at SHALL show its own tooltip only if it has a reading at exactly that x. Otherwise its tooltip and crosshair SHALL both go. After a tap the tooltips SHALL stay; when a mouse leaves they SHALL go. (`src/web/components/charts/echart.test.tsx`; the tap is manual)
8. WHEN a reading is clicked on a device that can hover, THE `EChart` component SHALL call `onPointClick` with its index; a tap on a touch screen SHALL only show the tooltip. (manual)

### Requirement 8: Trends tab

**User Story:** As an owner, I want to choose which of a pet's numbers to chart, starting with what the latest report flagged.

#### Acceptance Criteria

1. THE Trends tab SHALL be reached at `/pets/:id/trends` and offer a Weight chip WHEN the pet has a weight, and a chip for each test with at least one Numeric_Result, Weight under "Body" and the tests under category headings in catalog category order, ordered by the test's sort order. Each chip shows the test code and name, marks a latest result flagged high or low, and reports its state with `aria-pressed`. (manual)
2. WHEN the tab opens, THE Trends tab SHALL select Weight (if any weight exists) and up to three tests from the latest report (newest date, then highest id) flagged `high` or `low`; IF none is flagged, the first three tests in that report with a number. (manual)
3. WHEN a chip is pressed, THE Trends tab SHALL add or remove that metric's chart; charts appear with Weight first, then tests in sort order. (manual)
4. THE Trends tab SHALL head each chart with its name, the latest reading and unit, its flag if high or low, and the change since the reading before (or its date when there is none), with a test's code when it differs from its name, and WHEN results were not drawn SHALL add "Not shown: N in another unit, M without a number." (manual)
5. THE Trends tab SHALL draw the weight chart with `weightTrendOption` in the reader's weight unit, two decimals, in the pet's colour, even for a single weight. (manual)
6. IF the pet has no weights and no Numeric_Results, THE Trends tab SHALL show "Nothing to chart yet. Weights and lab results with numbers appear here."; IF nothing is selected, "Choose what to chart." (manual)
7. THE Trends tab SHALL show chips above the charts, and only where the page is at least 80rem wide a sticky 18rem chip panel beside them. (manual)
8. THE Trends tab SHALL give every chart the same dates (those of all the pet's readings, charted or not), one row of Period buttons above them, one Zoom_Window and one crosshair. (manual)
9. THE lab chart's legend SHALL name each mark the chart uses: the result line, high, low and limit points only when there are any, and the latest printed range. Pressing the range SHALL hide or show the ranges, reported with `aria-pressed`. (`src/web/components/labs.test.tsx`)
10. WHEN a lab result is clicked, on the Trends tab or in a lab report's opened row, THE System SHALL open the report it is from. (manual)

### Requirement 9: Weight tab chart

**User Story:** As an owner, I want the weight history drawn as a dated chart above the table.

#### Acceptance Criteria

1. WHEN a pet has more than one weight, THE Weight tab SHALL draw `weightTrendOption` in the reader's weight unit, two decimals, in the pet's colour; with one weight it SHALL show no chart. (manual)
2. THE Weight tab SHALL show a legend and the Period buttons with the chart, and build its option only when the weights, unit or colour change. (manual)

### Requirement 10: Compare page

**User Story:** As an owner of several pets, I want to pick a metric and an axis and see every pet's line, with any pet that could not be drawn named.

#### Acceptance Criteria

1. THE Compare page SHALL be reached at `/compare` from the main navigation. (manual)
2. THE Compare page SHALL offer the metrics from `/api/series/metrics` that a Listed_Pet (pet-profiles spec, Requirement 11) has results for in a select: Weight first when offered, then tests in one group per category, labelled "code · name"; it SHALL start on the first of them, and return to it if the chosen metric stops being offered. (manual)
3. THE Compare page SHALL offer "Date" and "Age" as a radio group, starting on Date. (manual)
4. THE Compare page SHALL show a legend above the chart with a chip for each Listed_Pet with data for the chosen metric, giving its colour, name and latest reading; WHEN a mouse points at a chip, the other pets' lines SHALL fade; WHEN any plotted result is a Limit_Value, the legend SHALL say what a hollow point is; WHEN a chip is pressed, the pet SHALL be hidden or shown, and a hidden pet SHALL be neither plotted nor named, as SHALL a pet that is not a Listed_Pet. WHEN the metric changes, every Listed_Pet SHALL be shown again. (`src/web/routes/compare.test.tsx`; the rest manual)
5. WHEN the metric is weight, THE Compare page SHALL convert grams to the reader's weight unit and label points with two decimals; for a test it SHALL label points with the printed text. (manual)
6. THE Compare page SHALL colour each pet with its chart colour (falling back to `#a855f7`) and head the chart with the metric's name, code and unit. (manual)
7. WHEN any pet is Left_Out, THE Compare page SHALL list "Not shown: Name (reason), ..." with the reasons "no results", "results in another unit", "no birth date" and "results before its birth date". (manual)
8. WHEN a plotted pet has results that were not drawn, THE Compare page SHALL list "Not drawn: Name: N in another unit, M without a number, K before its birth date; ...", naming only the non-zero counts. (manual)
9. IF the data has loaded and no pet is plotted, THE Compare page SHALL show "No pet has results to show here."; WHILE loading or after an error it SHALL hold the chart's space empty, and an error SHALL be shown as its message. (manual)
10. IF no metric exists, THE Compare page SHALL show "Nothing to compare yet. Record weights or lab results first." (manual)
11. WHILE the axis is the date, THE Compare page SHALL show the Period buttons; WHEN the metric or axis changes, or hiding a pet leaves no reading in the part in view, the whole history SHALL be in view again; a stretch with no readings that the reader moves the Zoom_Slider to SHALL stay in view. (`src/web/routes/compare.test.tsx`)
12. THE Compare page SHALL stack its controls above the chart at narrow widths and place them beside it at wide widths. (manual)

### Requirement 11: Series API

**User Story:** As the Compare page, I want every pet's data for one metric in one shape, so that the comparison logic runs in the browser.

#### Acceptance Criteria

1. WHEN `GET /api/series/metrics` is called, THE System SHALL return a Weight option (`key: "weight"`, no code or category) if any pet has a weight, then one option per test with at least one Numeric_Result (`key` = the test id as text), ordered by sort order then id, each with the ids of the pets that have such data. (`src/server/routes/series.test.ts`)
2. WHEN `GET /api/series?metric=weight` is called, THE System SHALL return every pet ordered by name, with its id, name and birth date, and each weight as a result with its date, `order` = measurement id, the value in grams as `value` and text, unit `g`, and no comparator or range. (`src/server/routes/series.test.ts`)
3. WHEN `GET /api/series?metric=<test id>` is called, THE System SHALL return every pet ordered by name with every result for that test, numeric or not, carrying the report date, `order` = report id, printed text, value, comparator, unit and range. A pet without data SHALL have an empty `results` list. (`src/server/routes/series.test.ts`)
4. IF `metric` is missing or neither `weight` nor a positive id, THE System SHALL answer 400 "metric must be weight or a test id"; IF the id names no test, 404 "Test not found". (`src/server/routes/series.test.ts`)
5. THE series routes SHALL be wrapped in `authed()` and answer 401 without a valid sign-in. (`src/server/app.test.ts`)

## Diagrams

### Component Diagram

```mermaid
graph TD
    Api["series routes<br/>server/routes/series.ts"] -->|ComparePet list| ComparePage["Compare page"]
    LabsApi["pet labs and weights APIs"] --> TrendsTab["Trends tab"]
    LabsApi --> WeightTab["Weight tab"]
    Series["shared/series.ts"] --> TrendsTab
    Series --> ComparePage
    Series --> Options["shared/trend-options.ts"]
    Options -->|Screen_Theme| EChart["EChart component<br/>SVG renderer"]
    Options -->|Print_Theme| Report["PDF report charts<br/>server/report/charts.ts"]
    TrendsTab --> LabPlot["LabPlot<br/>lab chart and legend"]
    LabReport["Lab report rows"] --> LabPlot
    LabPlot --> EChart
    TrendsTab --> EChart
    WeightTab --> EChart
    ComparePage --> EChart
```

### Compare Data Flow

```mermaid
flowchart TD
    Pet["Each pet"] --> HasNum{"Any numeric result?"}
    HasNum -->|No| NoData["Left out: no-data"]
    HasNum -->|Yes| AxisAge{"Axis is age?"}
    AxisAge -->|No| Placeable["Placeable results"]
    AxisAge -->|Yes| HasDob{"Birth date?"}
    HasDob -->|No| NoDob["Left out: no-birth-date"]
    HasDob -->|Yes| AfterBirth{"Any result on or after birth?"}
    AfterBirth -->|No| Before["Left out: before-birth"]
    AfterBirth -->|Yes| Placeable
    Placeable --> Unit["Series_Unit from latest placeable result"]
    Unit --> InUnit{"Any result in that unit?"}
    InUnit -->|No| Other["Left out: other-unit"]
    InUnit -->|Yes| Plotted["Plotted line"]
```

## Constraints

- Charts use ECharts (`echarts` 6.1.0) imported from `echarts/core` with only the parts they need; the browser registers the slider zoom, the server does not. No other chart library.
- Screen charts use the SVG renderer; the PDF report renders the same options to SVG strings on the server with the Print_Theme and `LegacyGridContainLabel` (see `docs/specs/pdf-health-reports/spec.md`).
- Series and option building stay pure functions in `src/shared/`, testable without a browser.
- Dates stay Calendar_Date text end to end; charts convert with `dateToUtc` and display with `useUTC`.
- No new tables: the series routes read `pets`, `measurements` (kind `weight`), `lab_reports`, `lab_results` and `analytes`. Weights travel in grams and are converted in the browser.
- The UI is dark only; the Screen_Theme follows the tokens in `src/web/index.css`.
- Every screen works at phone and desktop widths.

## Correctness Properties

### Property 1: Day stability

*For any* valid Calendar_Date `d`, `new Date(dateToUtc(d)).toISOString()` starts with `d` followed by `T00:00:00.000Z`.

**Validates: Requirements 1.1, 1.2**

### Property 2: Every lab result is plotted or counted

*For any* list of results, `labSeries` returns points that all carry the Series_Unit, and `points.length + otherUnits + unread` equals the number of results.

**Validates: Requirements 2.2, 2.3, 2.4**

### Property 3: Points are in time order

*For any* list of results, `labSeries` points are non-decreasing by date and, within a date, by `order`.

**Validates: Requirements 2.1, 4.7**

### Property 4: The band tops out at the high limit

*For any* point with `refLow <= refHigh`, `low + height` equals `refHigh`; *for any* other point both are null.

**Validates: Requirements 3.1, 3.2, 3.3**

### Property 5: Every pet is accounted for once

*For any* list of pets and either axis, each pet id appears exactly once across `plotted` and `leftOut`, and every plotted point carries the returned unit.

**Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6**

### Property 6: Print charts are never interactive

*For any* points, an option built with the Print_Theme has no `dataZoom` key, `animation: false` and `tooltip.show: false`.

**Validates: Requirements 5.2**

### Property 7: Time axes have room

*For any* non-empty list of x values, `timePadding` returns a range containing every value, of at least 60 days when their span is under one day.

**Validates: Requirements 5.3**

### Property 8: Tooltip text is inert

*For any* string, `escapeHtml` returns text with no `<`, `>`, `"` or `'`, and every `&` begins an entity.

**Validates: Requirements 6.6**

### Property 9: Zooming never hides a reading in view

*For any* series and Zoom_Window, every unstacked point whose x is inside the window has its y within the bounds `visibleY` returns, and the bounds are whole multiples of its `interval`.

**Validates: Requirements 5.10**

### Property 10: Every period shows the latest reading

*For any* readings, each Zoom_Window from `chartPeriods` contains the latest one, and is shorter than the whole history apart from the room at its ends.

**Validates: Requirements 5.9**

## Out of Scope

- Converting between units (for example µmol/L to mg/dL) or matching units case-insensitively: results in another unit are counted or named, not converted.
- A reference band on the Compare chart: ranges differ per pet.
- Drag, wheel or pinch zoom inside the chart; only the Periods and the Zoom_Slider zoom.
- Remembering Trends selections or Compare choices across visits, or putting them in the URL.
- Charting vitals other than weight, and a light theme.
- Exporting chart images or data.
- A table of a chart's readings beside it: the Weight tab and the lab reports list the same numbers.
- The PDF report's layout and which charts it includes (`docs/specs/pdf-health-reports/spec.md`), lab entry, parsing and flag rules, and weight entry (their own specs).
