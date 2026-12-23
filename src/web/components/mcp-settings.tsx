import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { McpTokenRow, NewMcpToken } from "../../server/routes/mcp-tokens";
import { api, ApiError } from "../lib/api";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Field, Input } from "./ui/field";

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const endpoint = () => `${location.origin}/mcp`;

/** What connects Claude Code: Cloudflare Access wants its own service token beside the app's. */
const command = (token: string) =>
  [
    `claude mcp add --transport http --scope user whiskerfile ${endpoint()}`,
    `--header "Authorization: Bearer ${token}"`,
    `--header "CF-Access-Client-Id: <client id>"`,
    `--header "CF-Access-Client-Secret: <client secret>"`,
  ].join(" \\\n  ");

/** The MCP server's address, and the tokens the household's AI agents use it with. */
export function McpSettings() {
  const queryClient = useQueryClient();
  const tokens = useQuery({ queryKey: ["mcp-tokens"], queryFn: () => api<McpTokenRow[]>("/mcp-tokens") });
  const [name, setName] = useState("");
  // The token just made. It is never shown again, so it goes when the page does.
  const [made, setMade] = useState<NewMcpToken | null>(null);
  const onSettled = () => queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });

  const create = useMutation({
    mutationFn: () => api<NewMcpToken>("/mcp-tokens", { method: "POST", body: { name } }),
    onSuccess: (token) => {
      setMade(token);
      setName("");
    },
    onSettled,
  });
  const revoke = useMutation({
    mutationFn: (id: number) => api(`/mcp-tokens/${id}`, { method: "DELETE" }),
    onSuccess: (_, id) => setMade((shown) => (shown?.id === id ? null : shown)),
    onSettled,
  });
  const invalid = create.error instanceof ApiError ? create.error.fields.name : undefined;

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">AI agents</h2>
        <p className="text-muted-foreground">
          Let an AI agent such as Claude Code read, add, change and delete records through Whiskerfile's MCP server.
          What an agent reads is sent to the company that runs its model.
        </p>
      </div>
      <Copyable label="Server address" text={endpoint()} />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
        className="flex items-start gap-2"
      >
        <Field
          label="New token"
          htmlFor="mcp-token-name"
          hint="A name for the agent that will use it, such as Claude Code on the laptop."
          error={invalid}
          className="min-w-0 flex-1"
        >
          <Input
            id="mcp-token-name"
            value={name}
            maxLength={60}
            required
            autoComplete="off"
            invalid={!!invalid}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {/* Level with the input, below its label. */}
        <Button type="submit" className="mt-5.5" disabled={create.isPending}>
          Create
        </Button>
      </form>
      {create.error && !invalid && <p className="text-danger">{create.error.message}</p>}

      {made && (
        <div className="space-y-3 rounded-lg border border-border-strong bg-background-secondary p-3 md:p-4">
          <p>Copy the token now: it is not shown again.</p>
          <Copyable label="Token" text={made.token} />
          <Copyable label="Add it to Claude Code" text={command(made.token)} />
          <p className="text-xs text-muted-foreground">
            The client id and secret are those of a Cloudflare Access service token, which gets the agent past the
            sign-in page. The README explains how to make one.
          </p>
        </div>
      )}

      {tokens.error && <p className="text-danger">{tokens.error.message}</p>}
      {revoke.error && <p className="text-danger">{revoke.error.message}</p>}
      {!!tokens.data?.length && (
        <div className="space-y-1.5">
          <h3 className="text-xs font-medium text-foreground-secondary">The household's tokens</h3>
          <ul aria-label="The household's tokens" className="divide-y divide-border rounded-lg border border-border">
            {tokens.data.map((token) => (
              <li key={token.id} className="flex min-h-12 items-center gap-3 px-3 py-1 md:px-4">
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline gap-1.5">
                    <span className="truncate">{token.name}</span>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">…{token.last4}</span>
                  </p>
                  <p className="text-xs break-words text-muted-foreground">
                    {token.owner} · Created {date.format(token.createdAt)} ·{" "}
                    {token.lastUsedAt ? `Last used ${dateTime.format(token.lastUsedAt)}` : "Never used"}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  aria-label={`Revoke ${token.name}`}
                  onClick={() => revoke.mutate(token.id)}
                  disabled={revoke.isPending}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            What an agent adds is recorded under the name of the token's owner. A token works until it is revoked, so
            revoke those of anyone who leaves the household.
          </p>
        </div>
      )}
    </Card>
  );
}

/** Text to copy, wrapped so that all of it can be read on a phone. */
function Copyable({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  // A page opened over plain http has no clipboard to write to.
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-medium text-foreground-secondary">{label}</h3>
        <Button variant="ghost" aria-label={`Copy: ${label}`} onClick={() => void copy()}>
          {state === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre className="rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap">
        {text}
      </pre>
      {state === "failed" && <p className="text-xs text-danger">Select the text above to copy it.</p>}
    </div>
  );
}
