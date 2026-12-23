import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { extractionSchema } from "../../shared/lab-import";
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
import { AiError, LIST_TIMEOUT_MS, type AiClient, type LabDocument, type ReadLab } from "./provider";

/** The JSON schema the reply must follow, built once from the zod schema. */
const OUTPUT_FORMAT = zodTextFormat(extractionSchema, "lab_report");

function documentPart({ bytes, mime }: LabDocument): OpenAI.Responses.ResponseInputContent {
  const url = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  return mime === "application/pdf"
    ? // Named by the app: the file's own name can hold the pet's or owner's. High detail, because
      // older models read small print in a scanned page poorly without it.
      { type: "input_file", filename: "lab-report.pdf", file_data: url, detail: "high" }
    : // On current models "auto" keeps the photo's full size.
      { type: "input_image", image_url: url, detail: "auto" };
}

// The list holds every kind of model, and only the id tells them apart. GPT-4 and older chat, but
// refuse any request that names an effort, so offering them would only lead to that error.
const CHAT = /^(ft:)?(gpt-|chat-|chatgpt-|o\d)/;
const OTHER_KIND = /^(ft:)?gpt-[34]|audio|realtime|live|transcribe|tts|image|search/;

/** OpenAI's API with the household's model and effort. */
export function openaiAi(
  client: OpenAI,
  { model, effort }: { model: string; effort: string },
  timeoutMs = READ_TIMEOUT_SECONDS * 1000,
): AiClient {
  /** Reads a lab document, with the same instructions, schema and limits as Anthropic's. */
  const readLab: ReadLab = async (doc, catalog, signal) => {
    let response;
    try {
      response = await client.responses.create(
        {
          model,
          instructions: labInstructions(catalog),
          input: [{ role: "user", content: [documentPart(doc), { type: "input_text", text: LAB_REQUEST }] }],
          text: { format: OUTPUT_FORMAT },
          reasoning: { effort: effort as OpenAI.ReasoningEffort },
          max_output_tokens: READ_MAX_TOKENS,
          // The document is a medical record: OpenAI isn't to keep the reply for later retrieval.
          store: false,
        },
        // No retries: a retried attempt would run past the route's own deadline,
        // still billed after the browser had given up.
        { timeout: timeoutMs, maxRetries: 0, signal },
      );
    } catch (err) {
      throw apiError("openai", err);
    }

    if (response.status === "failed") throw failed(response.error);
    const reason = response.incomplete_details?.reason;
    if (reason === "content_filter") throw declined("openai");
    if (reason === "max_output_tokens") throw cutOff();
    // A model may comment on its work before the answer; only the answer is the JSON.
    const parts = response.output.flatMap((item) =>
      item.type === "message" && item.phase !== "commentary" ? item.content : [],
    );
    if (parts.some((part) => part.type === "refusal")) throw declined("openai");
    if (response.status !== "completed") throw unusable("openai");
    return parseExtraction("openai", parts.map((part) => (part.type === "output_text" ? part.text : "")).join(""));
  };

  return {
    readLab,
    listModels: async (signal) => {
      try {
        const { data } = await client.models.list({ timeout: LIST_TIMEOUT_MS, maxRetries: 0, signal });
        return data
          .filter(({ id }) => CHAT.test(id) && !OTHER_KIND.test(id))
          .sort((a, b) => b.created - a.created)
          .map(({ id }) => id);
      } catch (err) {
        throw apiError("openai", err);
      }
    },
  };
}

/** A response that OpenAI accepted and then gave up on: the reason comes in the body of a 200. */
function failed(error: OpenAI.Responses.ResponseError | null): AiError {
  if (error?.code === "rate_limit_exceeded") return new AiError("OpenAI is busy. Try again in a minute.", 503);
  if (!error || error.code === "server_error") {
    return new AiError("OpenAI couldn't be reached or failed. Try again later.", 502);
  }
  return new AiError(`OpenAI couldn't process this request: ${error.message}`, 422);
}
