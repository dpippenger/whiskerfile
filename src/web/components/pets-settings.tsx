import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { User } from "../../server/db/schema";
import { api } from "../lib/api";
import { useMe } from "../lib/queries";
import { Card } from "./ui/card";

/** Whether pets that have passed away are listed; each person's own choice. */
export function PetsSettings() {
  const me = useMe();
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (showDeceasedPets: boolean) => api<User>("/me", { method: "PATCH", body: { showDeceasedPets } }),
    onSuccess: (user) => queryClient.setQueryData(["me"], user),
  });
  if (!me.data) return null;

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Pets</h2>
        <p className="text-muted-foreground">
          Pets that have passed away are left out of the pet list, Compare, chat and vet pages unless you show them.
          Their records are kept either way. Only affects you.
        </p>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm md:min-h-9">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={me.data.showDeceasedPets}
          disabled={save.isPending}
          onChange={(e) => save.mutate(e.target.checked)}
        />
        Show pets that have passed away
      </label>
      {save.error && <p className="text-danger">{save.error.message}</p>}
    </Card>
  );
}
