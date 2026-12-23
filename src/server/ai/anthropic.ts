import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { extractionSchema } from "../../shared/lab-import";
import { anthropicChat } from "./anthropic-chat";
import { apiError } from "./errors";
import {
  cutOff,
  declined,
  LAB_REQUEST,
  labInstructions,
  parseExtraction,
  READ_MAX_TOKENS,
  READ_TIMEOUT_SECONDS,
  unusable,
} from "./lab";
import { LIST_TIMEOUT_MS, type AiClient, type LabDocument, type ReadLab } from "./provider";

/** The JSON schema the reply must follow, built once from the zod schema. */
const OUTPUT_FORMAT = (({ type, schema }) => ({ type, schema }))(betaZodOutputFormat(extractionSchema));

function documentBlock({ bytes, mime }: LabDocument): Anthropic.Beta.BetaContentBlockParam {
  const data = Buffer.from(bytes).toString("base64");
  if (mime === "application/pdf") {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  }
  const media_type = mime as "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  return { type: "image", source: { type: "base64", media_type, data } };
}

/** Anthropic's API with the household's model and effort. */
export function anthropicAi(
  client: Anthropic,
  { model, effort }: { model: string; effort: string },
  timeoutMs = READ_TIMEOUT_SECONDS * 1000,
): AiClient {
  /**
   * Reads a lab document. The request asks for structured output, so the
   * reply is checked against the schema before it is used; refusals, cut-off
   * replies and API errors become messages the reader can act on.
   */
  const readLab: ReadLab = async (doc, catalog, signal) => {
    let response;
    try {
      // create, not parse: parse validates the reply before the stop reason can be
      // checked, so a cut-off reply or a refusal would arrive as a bare parse error.
      response = await client.beta.messages.create(
        {
          model,
          max_tokens: READ_MAX_TOKENS,
          output_config: { effort: effort as Anthropic.Beta.BetaOutputConfig["effort"], format: OUTPUT_FORMAT },
          // If the model declines, the API retries on a fallback model within the same call.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: labInstructions(catalog),
          messages: [{ role: "user", content: [documentBlock(doc), { type: "text", text: LAB_REQUEST }] }],
        },
        // No retries: a retried attempt would run past the route's own deadline,
        // still billed after the browser had given up.
        { timeout: timeoutMs, maxRetries: 0, signal },
      );
    } catch (err) {
      throw apiError("anthropic", err);
    }

    if (response.stop_reason === "refusal") throw declined("anthropic");
    if (response.stop_reason === "max_tokens") throw cutOff();
    // Such as schema_enforcement_failed, whose text must not be used even when it parses.
    if (response.stop_reason !== "end_turn") throw unusable("anthropic");
    return parseExtraction("anthropic", response.content.find((b) => b.type === "text")?.text ?? "");
  };

  return {
    readLab,
    chat: anthropicChat(client, { model, effort }),
    listModels: async (signal) => {
      try {
        // The API lists them newest first. One page of the largest size holds them all, so the time limit is
        // for the whole list.
        const { data } = await client.models.list({ limit: 1000 }, { timeout: LIST_TIMEOUT_MS, maxRetries: 0, signal });
        return data.filter(({ lifecycle }) => lifecycle !== "retired").map(({ id }) => id);
      } catch (err) {
        throw apiError("anthropic", err);
      }
    },
  };
}
