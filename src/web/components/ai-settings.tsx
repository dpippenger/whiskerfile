import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import {
  AI_PROVIDERS,
  aiKeyInput,
  aiSettingsInput,
  DEFAULT_PROMPT,
  EFFORTS,
  PROVIDER_LABEL,
  type AiProvider,
  type AiSettings,
} from "../../shared/ai";
import { api, ApiError, issuesToErrors, type Errors } from "../lib/api";
import { useAiSettings } from "../lib/queries";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Field, Input, Select, Textarea } from "./ui/field";

type Draft = { provider: AiProvider; model: string; effort: string; prompt: string | null };

/** The form for a provider: its own model and effort as last saved, beside the household's prompt. */
const saved = ({ providers, prompt }: AiSettings, provider: AiProvider): Draft => ({
  provider,
  model: providers[provider].model,
  effort: providers[provider].effort,
  prompt,
});

/** The household's AI provider: which one, its API key, model and effort, and what the assistant is told. */
export function AiProviderSettings() {
  const queryClient = useQueryClient();
  const settings = useAiSettings();
  // Null until something is changed, so an untouched form follows what others in the household save.
  const [draft, setDraft] = useState<Draft | null>(null);
  const [key, setKey] = useState("");
  const [errors, setErrors] = useState<Errors>({});

  const form = draft ?? (settings.data && saved(settings.data, settings.data.provider));
  const current = form && settings.data!.providers[form.provider].key;
  const models = useQuery({
    // By key, so a new one is tried at once and the reply tells whether it works.
    queryKey: ["ai", "models", form?.provider, current],
    queryFn: () => api<string[]>(`/ai/models/${form!.provider}`),
    enabled: !!current,
    // Each request goes to the provider: a refused key isn't tried again, nor on every return to the page.
    retry: false,
    staleTime: 5 * 60_000,
  });

  // A new key can look the same as the old one from here (its source and last 4 characters), but not to the provider.
  const forgetModels = (provider: AiProvider) => queryClient.removeQueries({ queryKey: ["ai", "models", provider] });

  const outcome = {
    onError: (err: Error) => setErrors(err instanceof ApiError ? err.fields : {}),
    // Also after a failure: the key can have been saved before the rest was refused.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["ai", "settings"] }),
  };
  const save = useMutation({
    mutationFn: async ({ body, newKey }: { body: Draft; newKey: string }) => {
      if (newKey) {
        await api(`/ai/keys/${body.provider}`, { method: "PUT", body: { key: newKey } });
        forgetModels(body.provider);
      }
      return api<AiSettings>("/ai/settings", { method: "PUT", body });
    },
    ...outcome,
    onSuccess: (data) => {
      queryClient.setQueryData(["ai", "settings"], data);
      setDraft(null);
      setKey("");
    },
  });
  const removeKey = useMutation({
    mutationFn: async (provider: AiProvider) => {
      const settings = await api<AiSettings>(`/ai/keys/${provider}`, { method: "DELETE" });
      forgetModels(provider);
      return settings;
    },
    ...outcome,
    onSuccess: (data) => queryClient.setQueryData(["ai", "settings"], data),
  });

  if (!form) {
    return settings.error ? (
      <Card>
        <p className="text-danger">{settings.error.message}</p>
      </Card>
    ) : null;
  }
  const label = PROVIDER_LABEL[form.provider];
  const busy = save.isPending || removeKey.isPending;
  const failure = save.error ?? removeKey.error;
  const change = (values: Partial<Draft>) => {
    save.reset();
    setDraft({ ...form, ...values });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    removeKey.reset();
    const newKey = key.trim();
    const found = {
      ...issuesToErrors(aiSettingsInput.safeParse(form).error?.issues),
      ...(newKey && issuesToErrors(aiKeyInput.safeParse({ key: newKey }).error?.issues)),
    };
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate({ body: form, newKey });
  };

  return (
    <Card>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">AI provider</h2>
          <p className="text-muted-foreground">
            Lab documents you have read, and any pet records the assistant looks up, are sent to {label}'s API and
            billed to your account there. These settings are for the whole household.
          </p>
        </div>

        <Field label="Provider" htmlFor="ai-provider">
          <Select
            id="ai-provider"
            value={form.provider}
            disabled={busy}
            onChange={(e) => {
              // A key typed for one provider is never sent to the other.
              setKey("");
              setErrors({});
              change({ ...saved(settings.data!, e.target.value as AiProvider), prompt: form.prompt });
            }}
          >
            {AI_PROVIDERS.map((provider) => (
              <option key={provider} value={provider}>
                {PROVIDER_LABEL[provider]}
              </option>
            ))}
          </Select>
        </Field>

        <div className="space-y-1.5">
          <Field label="API key" htmlFor="ai-key" error={errors.key}>
            <Input
              id="ai-key"
              type="password"
              // "off" is ignored by password managers, which would fill in a sign-in password.
              autoComplete="new-password"
              value={key}
              invalid={!!errors.key}
              disabled={busy}
              placeholder={current ? "Paste a key to replace this one" : `Paste a key from your ${label} account`}
              onChange={(e) => {
                save.reset();
                setKey(e.target.value);
              }}
            />
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-muted-foreground">
            <p>
              {!current ? (
                `There is no key for ${label} yet, so nothing can be read with it.`
              ) : current.source === "settings" ? (
                <>
                  A key ending in <span className="font-mono">{current.last4}</span> is saved.
                </>
              ) : (
                <>
                  Using {form.provider.toUpperCase()}_API_KEY from the server, ending in{" "}
                  <span className="font-mono">{current.last4}</span>. A key saved here is used instead.
                </>
              )}
            </p>
            {current?.source === "settings" && (
              <Button
                variant="ghost"
                onClick={() => {
                  save.reset();
                  removeKey.mutate(form.provider);
                }}
                disabled={busy}
              >
                Remove key
              </Button>
            )}
          </div>
          {current && models.error && !models.isFetching && (
            <p className="text-xs text-danger">{models.error.message}</p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Model"
            htmlFor="ai-model"
            error={errors.model}
            hint={
              models.data
                ? `Suggestions are the models ${label} offers this key.`
                : "The model's ID, as the provider writes it."
            }
          >
            <Input
              id="ai-model"
              list="ai-models"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="font-mono"
              value={form.model}
              invalid={!!errors.model}
              disabled={busy}
              onChange={(e) => change({ model: e.target.value })}
            />
            <datalist id="ai-models">
              {models.data?.map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>
          </Field>
          <Field
            label="Effort"
            htmlFor="ai-effort"
            error={errors.effort}
            hint="Higher is more careful, slower and costs more. Not every model takes every level."
          >
            <Select
              id="ai-effort"
              value={form.effort}
              invalid={!!errors.effort}
              disabled={busy}
              onChange={(e) => change({ effort: e.target.value })}
            >
              {EFFORTS[form.provider].map((effort) => (
                <option key={effort} value={effort}>
                  {effort}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="space-y-1.5">
          <Field
            label="Assistant's instructions"
            htmlFor="ai-prompt"
            error={errors.prompt}
            hint="What the assistant is told before it answers about a pet. Reading lab documents doesn't use this."
          >
            <Textarea
              id="ai-prompt"
              rows={8}
              value={form.prompt ?? DEFAULT_PROMPT}
              invalid={!!errors.prompt}
              disabled={busy}
              onChange={(e) => change({ prompt: e.target.value })}
            />
          </Field>
          {form.prompt !== null && (
            <Button onClick={() => change({ prompt: null })} disabled={busy}>
              Reset to default
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy || (!draft && !key.trim())}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          {failure && !Object.keys(errors).length && <p className="text-danger">{failure.message}</p>}
          {save.isSuccess && <p className="text-muted-foreground">Saved.</p>}
        </div>
      </form>
    </Card>
  );
}
