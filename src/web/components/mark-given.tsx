import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { localToday } from "../../shared/dates";
import { api } from "../lib/api";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";

/**
 * Logs a dose of a medication as given today (the browser's date) in one tap.
 * The dose can be corrected or removed afterwards from the pet's Health tab.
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
  const queryClient = useQueryClient();
  const log = useMutation({
    mutationFn: () =>
      api(`/medications/${medicationId}/doses`, { method: "POST", body: { date: localToday(), notes: null } }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["pets", petId] }),
        queryClient.invalidateQueries({ queryKey: ["pets"], exact: true }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]),
  });
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-2", className)}>
      <Button aria-label={`Mark ${drug} as given`} disabled={log.isPending} onClick={() => log.mutate()}>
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
