import { formatDate } from "../../shared/dates";
import type { supplyStatus } from "../../shared/supply";
import { Badge } from "./ui/badge";

/**
 * When a medication's supply runs out: plain text while that is far off, a
 * "running low" warning within the days the household chose, and "ran out"
 * from that day on. The warning says so when the prescription has no refills
 * left. `drug` names the medication where the badge stands on its own.
 */
export function SupplyBadge({
  runsOutOn,
  low,
  out,
  renew,
  drug,
}: NonNullable<ReturnType<typeof supplyStatus>> & { drug?: string }) {
  const date = formatDate(runsOutOn);
  if (!low)
    return <span className="text-xs text-muted-foreground">{out ? `Ran out ${date}` : `Runs out ${date}`}</span>;
  const what = out ? `ran out ${date}` : `running low · runs out ${date}`;
  return (
    <Badge tone={out ? "danger" : "warning"} className="rounded-lg">
      {drug ? `${drug} ${what}` : what.charAt(0).toUpperCase() + what.slice(1)}
      {renew && " · prescription needs renewing"}
    </Badge>
  );
}
