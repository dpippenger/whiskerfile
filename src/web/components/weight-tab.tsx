import type { Measurement } from "../../server/db/schema";
import type { PetRecords } from "../../server/routes/records";
import { formatDate } from "../../shared/dates";
import { ENTRY_KIND_LABEL, fromGrams, type Units } from "../../shared/records";
import { cn } from "../lib/utils";
import { useMemo, useState } from "react";
import { ChartLegend, LegendItem, PeriodPicker } from "./charts/chart-parts";
import { EChart } from "./charts/echart";
import { changeSince, dateToUtc, formatChange, type ZoomWindow } from "../../shared/series";
import { weightTrendOption } from "../../shared/trend-options";
import { Card } from "./ui/card";

const twoDecimals = (value: number) => value.toFixed(2);

/** Every weight on record: a trend line and a table, newest first. */
export function WeightTab({
  weights,
  records,
  units,
  color,
}: {
  weights: Measurement[];
  records: PetRecords;
  units: Units;
  color: string;
}) {
  const [zoom, setZoom] = useState<ZoomWindow | null>(null);
  const points = useMemo(
    () => weights.map((w) => ({ date: w.date, value: fromGrams(w.value, units.weight) })),
    [weights, units.weight],
  );
  // Built once per data change, so re-renders don't redraw the chart.
  const chart = useMemo(
    () => weightTrendOption(points, { color, unit: units.weight, format: twoDecimals }),
    [points, units.weight, color],
  );
  if (weights.length === 0) {
    return <Card className="py-12 text-center text-muted-foreground">No weights recorded yet.</Card>;
  }
  const kindOf = new Map(records.entries.map((e) => [e.id, e.kind]));
  const values = points.map((p) => p.value);
  const latest = weights.at(-1)!;
  const rows = weights
    .map((w, i) => {
      const since = changeSince(points, i);
      return { ...w, change: since && formatChange(since.change, twoDecimals) };
    })
    .reverse();

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p>
            <span className="font-mono text-2xl font-semibold tabular-nums">
              {fromGrams(latest.value, units.weight).toFixed(2)}
            </span>{" "}
            <span className="text-muted-foreground">
              {units.weight} on {formatDate(latest.date)}
            </span>
          </p>
          <p className="font-mono text-xs text-muted-foreground tabular-nums">
            {Math.min(...values).toFixed(2)}–{Math.max(...values).toFixed(2)} {units.weight}
          </p>
        </div>
        {weights.length > 1 && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ChartLegend>
                <LegendItem kind="line" color={color}>
                  Weigh-in
                </LegendItem>
              </ChartLegend>
              <PeriodPicker xs={points.map((p) => dateToUtc(p.date))} zoom={zoom} onZoom={setZoom} />
            </div>
            <EChart
              option={chart}
              label="Weight over time"
              className="h-64 w-full md:h-80"
              zoom={zoom}
              onZoom={setZoom}
            />
          </>
        )}
      </Card>

      <Card className="p-0 md:p-0">
        <table className="w-full text-left">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 text-right font-medium">Weight ({units.weight})</th>
              <th className="px-4 py-3 text-right font-medium">Change</th>
              <th className="hidden px-4 py-3 font-medium sm:table-cell">Recorded at</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="px-4 py-2.5 tabular-nums">{formatDate(row.date)}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                  {fromGrams(row.value, units.weight).toFixed(2)}
                </td>
                <td
                  className={cn(
                    "px-4 py-2.5 text-right font-mono tabular-nums",
                    !row.change && "text-muted-foreground",
                  )}
                >
                  {row.change ?? "—"}
                </td>
                <td className="hidden px-4 py-2.5 text-muted-foreground sm:table-cell">
                  {row.entryId ? ENTRY_KIND_LABEL[kindOf.get(row.entryId) ?? "vet"] : "Weigh-in"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
