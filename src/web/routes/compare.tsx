import { useMemo, useState } from "react";
import { CATEGORY_LABEL, type AnalyteCategory } from "../../shared/labs";
import { fromGrams } from "../../shared/records";
import { compareSeries, type CompareAxis, type LeftOut, type ZoomWindow } from "../../shared/series";
import { KeyGlyph, LegendItem, PeriodPicker } from "../components/charts/chart-parts";
import { EChart } from "../components/charts/echart";
import { compareOption } from "../../shared/trend-options";
import { Page } from "../components/page";
import { Card } from "../components/ui/card";
import { Field, Select } from "../components/ui/field";
import { useListedPets, useMetrics, usePets, useSeries } from "../lib/queries";
import { useUnits } from "../lib/units";
import { cn } from "../lib/utils";

const REASON: Record<LeftOut["reason"], string> = {
  "no-data": "no results",
  "other-unit": "results in another unit",
  "no-birth-date": "no birth date",
  "before-birth": "results before its birth date",
};

/** One metric for several pets on one chart, by date or by age. */
export function Compare() {
  const allMetrics = useMetrics();
  const pets = usePets();
  const listed = useListedPets();
  const units = useUnits();
  const [chosen, setChosen] = useState<string | null>(null);
  const [axis, setAxis] = useState<CompareAxis>("date");
  const [hidden, setHidden] = useState<number[]>([]);
  const [zoom, setZoom] = useState<ZoomWindow | null>(null);
  const [pointed, setPointed] = useState<number | null>(null);

  const listedIds = useMemo(() => listed && new Set(listed.map((p) => p.id)), [listed]);
  // Only what a listed pet has results for; nothing until both have loaded.
  const metrics = useMemo(
    () => listedIds && allMetrics.data?.filter((m) => m.petIds.some((id) => listedIds.has(id))),
    [allMetrics.data, listedIds],
  );
  // The first, unless one still offered was chosen: the setting can change while the page is open.
  const option = metrics?.find((m) => m.key === chosen) ?? metrics?.[0];
  const metric = option?.key ?? null;
  const series = useSeries(metric);
  const isWeight = metric === "weight";

  const result = useMemo(() => {
    if (!series.data || !listedIds) return null;
    // Every listed pet not switched off, so pets without usable results are named rather than vanish.
    const shown = series.data.filter((p) => !hidden.includes(p.petId) && listedIds.has(p.petId));
    return compareSeries(shown, axis);
  }, [series.data, listedIds, hidden, axis]);

  const chart = useMemo(() => {
    if (!result) return null;
    const colorOf = new Map(listed?.map((p) => [p.id, p.chartColor]));
    return compareOption(
      result.plotted.map((p) => ({
        id: p.petId,
        name: p.name,
        color: colorOf.get(p.petId) ?? "#a855f7",
        points: p.points.map((pt) => {
          const value = isWeight ? fromGrams(pt.value, units.weight) : pt.value;
          return {
            x: pt.x,
            value,
            label: isWeight ? value.toFixed(2) : pt.valueText,
            date: pt.date,
            limit: pt.comparator != null,
          };
        }),
      })),
      { axis, unit: isWeight ? units.weight : result.unit },
    );
  }, [result, listed, isWeight, units.weight, axis]);

  // A plotted pet's results that couldn't be drawn, counted as on the Trends tab.
  const dropped =
    result?.plotted
      .map((p) => ({
        name: p.name,
        parts: [
          p.otherUnits && `${p.otherUnits} in another unit`,
          p.unread && `${p.unread} without a number`,
          p.beforeBirth && `${p.beforeBirth} before its birth date`,
        ].filter(Boolean),
      }))
      .filter((d) => d.parts.length > 0) ?? [];

  const error = allMetrics.error ?? pets.error ?? series.error;
  const xs = useMemo(() => result?.plotted.flatMap((p) => p.points.map((pt) => pt.x)) ?? [], [result]);
  const hide = (petId: number) => {
    setHidden((h) => [...h, petId]);
    // The part in view may have been this pet's alone; then everything is shown. A stretch the reader
    // chose between the readings left is still theirs to look at until a pet is hidden.
    const left = result?.plotted.filter((p) => p.petId !== petId).flatMap((p) => p.points.map((pt) => pt.x)) ?? [];
    if (zoom && !left.some((x) => x >= zoom[0] && x <= zoom[1])) setZoom(null);
  };
  const hasLimits = result?.plotted.some((p) => p.points.some((pt) => pt.comparator != null)) ?? false;
  const latestOf = (petId: number) => {
    const last = result?.plotted.find((p) => p.petId === petId)?.points.at(-1);
    if (!last) return null;
    return isWeight ? fromGrams(last.value, units.weight).toFixed(2) : last.valueText;
  };
  const withData = listed?.filter((p) => option?.petIds.includes(p.id)) ?? [];
  const categories = [...new Set(metrics?.map((m) => m.category).filter(Boolean))] as AnalyteCategory[];

  return (
    <Page title="Compare">
      {error && <p className="text-danger">{error.message}</p>}
      {metrics?.length === 0 && (
        <Card className="py-12 text-center text-muted-foreground">
          Nothing to compare yet. Record weights or lab results first.
        </Card>
      )}
      {metrics && metrics.length > 0 && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @5xl/main:grid-cols-[18rem_minmax(0,1fr)] @5xl/main:items-start">
          <Card className="space-y-4">
            <Field label="Compare" htmlFor="compare-metric">
              <Select
                id="compare-metric"
                value={metric ?? ""}
                onChange={(e) => {
                  setChosen(e.target.value);
                  setHidden([]);
                  setZoom(null);
                }}
              >
                {metrics.some((m) => m.key === "weight") && <option value="weight">Weight</option>}
                {categories.map((category) => (
                  <optgroup key={category} label={CATEGORY_LABEL[category]}>
                    {metrics
                      .filter((m) => m.category === category)
                      .map((m) => (
                        <option key={m.key} value={m.key}>
                          {m.code} · {m.label}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-xs font-medium text-foreground-secondary">Along the bottom</legend>
              <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-lg bg-background-secondary p-1">
                {(["date", "age"] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    role="radio"
                    aria-checked={axis === a}
                    onClick={() => {
                      setAxis(a);
                      setZoom(null);
                    }}
                    className={cn(
                      "min-h-11 rounded-md text-sm font-medium text-muted-foreground md:min-h-9",
                      axis === a && "bg-elevated text-foreground shadow-sm",
                    )}
                  >
                    {a === "date" ? "Date" : "Age"}
                  </button>
                ))}
              </div>
            </fieldset>
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">
                {option?.label}{" "}
                <span className="font-normal text-muted-foreground">
                  {option?.code && option.code !== option.label && <span className="font-mono">{option.code}</span>}
                  {(isWeight ? units.weight : result?.unit) && ` (${isWeight ? units.weight : result?.unit})`}
                </span>
              </h2>
              {axis === "date" && <PeriodPicker xs={xs} zoom={zoom} onZoom={setZoom} />}
            </div>
            <ul aria-label="Legend" className="flex flex-wrap items-center gap-1.5 text-xs text-foreground-secondary">
              {withData.map((p) => {
                const on = !hidden.includes(p.id);
                const latest = latestOf(p.id);
                return (
                  <li key={p.id} className="max-w-full">
                    <button
                      type="button"
                      aria-pressed={on}
                      title={on ? "Hide this pet" : "Show this pet"}
                      onClick={() => (on ? hide(p.id) : setHidden((h) => h.filter((id) => id !== p.id)))}
                      onPointerEnter={(e) => e.pointerType === "mouse" && setPointed(p.id)}
                      onPointerLeave={() => setPointed(null)}
                      className={cn(
                        "inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-border-strong px-3 transition hover:bg-white/5 md:min-h-7",
                        !on && "text-muted-foreground line-through opacity-60",
                      )}
                    >
                      <KeyGlyph kind="line" color={p.chartColor} />
                      <span className="truncate">{p.name}</span>
                      {latest && <span className="font-semibold text-foreground">{latest}</span>}
                    </button>
                  </li>
                );
              })}
              {hasLimits && (
                <LegendItem kind="limit" color="currentColor">
                  Given as a limit, such as &lt;0.5
                </LegendItem>
              )}
            </ul>
            {chart && result && result.plotted.length > 0 ? (
              <EChart
                option={chart}
                label={`${option?.label ?? "Metric"} by pet`}
                className="h-72 w-full md:h-[28rem]"
                zoom={zoom}
                onZoom={setZoom}
                highlight={result.plotted.some((p) => p.petId === pointed) ? String(pointed) : null}
              />
            ) : series.data && result ? (
              <p className="py-12 text-center text-muted-foreground">No pet has results to show here.</p>
            ) : (
              // Loading or failed: hold the chart's space rather than claim there's nothing.
              <div className="h-72 md:h-[28rem]" aria-hidden />
            )}
            {result && result.leftOut.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Not shown: {result.leftOut.map((l) => `${l.name} (${REASON[l.reason]})`).join(", ")}.
              </p>
            )}
            {dropped.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Not drawn: {dropped.map((d) => `${d.name}: ${d.parts.join(", ")}`).join("; ")}.
              </p>
            )}
          </Card>
        </div>
      )}
    </Page>
  );
}
