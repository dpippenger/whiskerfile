import type { z } from "zod";
import type { User } from "../db/schema";

/** What a tool answers with; an image's `data` is base64. */
export type ToolContent = { type: "text"; text: string } | { type: "image"; mime: string; data: string };

/** Something a model can do with the records. The MCP server offers them all; a chat can offer some. */
export type RecordTool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  effect: "read" | "write" | "delete";
  /** Checks the arguments, then acts as `user`. Throws a ToolError for anything the model can put right. */
  run: (args: unknown, user: User, signal?: AbortSignal) => Promise<ToolContent[]>;
};

/** A refusal whose message is written for the model: what is wrong and what to do about it. */
export class ToolError extends Error {}

/** "date: Use a valid date; vitals.weight: Too low", from messages by field path. */
export const fieldErrors = (fields: Record<string, string>) =>
  Object.entries(fields)
    .map(([path, message]) => `${path}: ${message}`)
    .join("; ");

/** A tool whose `run` gets arguments its own schema has already checked. */
export function defineTool<S extends z.ZodObject>(
  tool: Omit<RecordTool, "input" | "run"> & {
    input: S;
    run: (args: z.output<S>, user: User, signal?: AbortSignal) => Promise<ToolContent[]>;
  },
): RecordTool {
  return {
    ...tool,
    run: async (args, user, signal) => {
      const parsed = tool.input.safeParse(args);
      if (parsed.success) return tool.run(parsed.data, user, signal);
      const fields = parsed.error.issues.map((issue) => [issue.path.join(".") || "arguments", issue.message]);
      throw new ToolError(`Some arguments are invalid. ${fieldErrors(Object.fromEntries(fields))}`);
    },
  };
}

export const json = (value: unknown): ToolContent[] => [{ type: "text", text: JSON.stringify(value) }];
