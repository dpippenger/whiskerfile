import { formatDate } from "../../shared/dates";
import type { supplyStatus } from "../../shared/supply";
import { Badge } from "./ui/badge";

/** What is left of an as-needed medication, with the doses in it where a dose is not one of them. */
const dosesLeft = ({ left, doses }: { left: number; doses: number }) =>
  doses === left ? `${left} left` : `${left} left · ${doses === 1 ? "1 dose" : `${doses} doses`}`;

/**
 * When a medication's supply runs out: plain text while that is far off, a
 * "running low" warning within the days the household chose, and "ran out"
 * from that day on. The warning says so when the prescription has no refills
 * left. A medication given as needed has no such day, and says how much is
 * left instead. `drug` names the medication where the badge stands on its own.
 */
export function SupplyBadge({
  low,
  out,
  renew,
  drug,
  ...status
}: NonNullable<ReturnType<typeof supplyStatus>> & { drug?: string }) {
  const [plain, what] =
    status.runsOutOn == null
      ? [out ? "None left" : dosesLeft(status), out ? "none left" : `running low · ${dosesLeft(status)}`]
      : [
          `${out ? "Ran out" : "Runs out"} ${formatDate(status.runsOutOn)}`,
          out ? `ran out ${formatDate(status.runsOutOn)}` : `running low · runs out ${formatDate(status.runsOutOn)}`,
        ];
  if (!low) return <span className="text-xs text-muted-foreground">{plain}</span>;
  return (
    <Badge tone={out ? "danger" : "warning"} className="rounded-lg">
      {drug ? `${drug} ${what}` : what.charAt(0).toUpperCase() + what.slice(1)}
      {renew && " · prescription needs renewing"}
    </Badge>
  );
}
