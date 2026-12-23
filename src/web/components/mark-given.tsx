import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useState } from "react";
import { localTime, localToday } from "../../shared/dates";
import { conflictMessage, type DoseConflict } from "../../shared/interactions";
import { api, ApiError } from "../lib/api";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";

/** The interaction rules a dose breaks, each with the other medication's dose that breaks it. */
export function ConflictList({ conflicts }: { conflicts: DoseConflict[] }) {
  return (
    <ul className="space-y-1 text-xs text-warning">
      {conflicts.map((conflict) => (
        <li key={conflict.medicationId}>{conflictMessage(conflict)}</li>
      ))}
    </ul>
  );
}

/**
 * Sends a dose to a pet's log and refreshes what it changes. When the server
 * answers that the dose breaks an interaction rule, nothing is logged and the
 * rules are in `conflicts`, until `clear` or a dose that is logged.
 */
export function useLogDose(petId: number) {
  const queryClient = useQueryClient();
  const [conflicts, setConflicts] = useState<DoseConflict[]>([]);
  const log = useMutation({
    mutationFn: ({
      medicationId,
      ...body
    }: {
      medicationId: number;
      date: string;
      time: string;
      /** How much; the label's dose when left out. */
      dose?: string | null;
      override: boolean;
    }) => api(`/medications/${medicationId}/doses`, { method: "POST", body: { ...body, notes: null } }),
    // Without a connection it fails at once and says so, rather than being sent unseen hours later.
    networkMode: "always",
    onError: (err) => setConflicts(err instanceof ApiError ? err.conflicts : []),
    onSuccess: () => {
      setConflicts([]);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: ["pets", petId] }),
        queryClient.invalidateQueries({ queryKey: ["pets"], exact: true }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
    },
  });
  const clear = () => {
    setConflicts([]);
    log.reset();
  };
  return { log, conflicts, clear };
}

/**
 * Logs a dose of a medication as given now (the browser's date and time) in
 * one tap. When the server answers that the dose breaks an interaction rule,
 * nothing is logged: the warning is shown, and a second, deliberate tap logs
 * it anyway. The dose can be corrected or removed afterwards from the pet's
 * Health tab.
 */
export function MarkGiven({
  petId,
  medicationId,
  drug,
  className,
}: {
  petId: number;
  medicationId: number;
  drug: string;
  className?: string;
}) {
  const { log, conflicts, clear } = useLogDose(petId);
  // The time is that of the tap, however long the request takes.
  const give = (override: boolean) => log.mutate({ medicationId, date: localToday(), time: localTime(), override });
  if (conflicts.length > 0) {
    return (
      <div role="alert" className={cn("w-full space-y-2 rounded-lg border border-warning/40 p-3", className)}>
        <p className="text-sm font-medium">{drug} was not marked as given</p>
        <ConflictList conflicts={conflicts} />
        <div className="flex flex-wrap gap-2">
          <Button aria-label={`Give ${drug} anyway`} disabled={log.isPending} onClick={() => give(true)}>
            <Check className="size-4" aria-hidden />
            Give anyway
          </Button>
          <Button
            aria-label={`Don't give ${drug}`}
            disabled={log.isPending}
            // The refusal goes with the warning, so the button comes back with no error beside it.
            onClick={clear}
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-2", className)}>
      <Button aria-label={`Mark ${drug} as given`} disabled={log.isPending} onClick={() => give(false)}>
        <Check className="size-4" aria-hidden />
        Mark as given
      </Button>
      {log.error && (
        <span role="alert" className="text-xs text-danger">
          {log.error.message}
        </span>
      )}
    </span>
  );
}
