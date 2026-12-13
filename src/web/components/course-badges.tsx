import type { courseStatus } from "../../shared/health";
import { Badge } from "./ui/badge";

/**
 * Where a medication being given today stands: the day of its course, today's
 * doses against the doses per day, and the doses missed on earlier days.
 */
export function CourseBadges({ progress, doses, missed }: NonNullable<ReturnType<typeof courseStatus>>) {
  return (
    <>
      {progress && (
        <Badge tone="info">
          Day {progress.day} of {progress.days}
        </Badge>
      )}
      {doses && (
        <Badge tone={doses.given >= doses.perDay ? "success" : "neutral"}>
          {doses.given} of {doses.perDay} given today
        </Badge>
      )}
      {missed > 0 && (
        <Badge tone="danger">
          {missed} {missed === 1 ? "dose" : "doses"} missed
        </Badge>
      )}
    </>
  );
}
