import type OpenAI from "openai";
import type { ToolContent } from "../tools/tool";
import { answerCutOff, CHAT_MAX_TOKENS, chatLoop, declinedAnswer, LAST_ROUND, type ToolResult } from "./chat-loop";
import { lost, openaiFailure, streamError } from "./errors";
import type { Chat } from "./provider";

const resultPart = (part: ToolContent): OpenAI.Responses.ResponseFunctionCallOutputItem =>
  part.type === "text"
    ? { type: "input_text", text: part.text }
    : { type: "input_image", image_url: `data:${part.mime};base64,${part.data}`, detail: "auto" };

/** The API has no field for a failed call, so the text says it. */
const resultItem = ({ id, content, failed }: ToolResult): OpenAI.Responses.ResponseInputItem.FunctionCallOutput => ({
  type: "function_call_output",
  call_id: id,
  output: [...(failed ? [{ type: "input_text" as const, text: "This failed:" }] : []), ...content.map(resultPart)],
});

/** The arguments as sent; ones that aren't JSON stay text, which the tool's own check refuses. */
function parsed(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return json;
  }
}

/** Chats through OpenAI's API with the household's model and effort. */
export const openaiChat =
  (client: OpenAI, { model, effort }: { model: string; effort: string }, timeoutMs?: number): Chat =>
  (request) => {
    const input: OpenAI.Responses.ResponseInput = request.messages.map(({ role, text }) => ({ role, content: text }));
    const tools = request.tools.map(({ name, description, schema }) => ({
      type: "function" as const,
      name,
      description,
      parameters: schema,
      // Strict schemas can't have optional arguments; the tools check what they are given.
      strict: false,
    }));

    return chatLoop(
      "openai",
      request,
      async function* ({ results, last, signal }) {
        input.push(...results.map(resultItem));
        if (last) input.push({ role: "developer", content: LAST_ROUND });
        let response: OpenAI.Responses.Response | undefined;
        try {
          const stream = await client.responses.create(
            {
              model,
              instructions: request.system,
              input,
              tools,
              // The tools stay declared, as earlier calls refer to them.
              ...(last && { tool_choice: "none" as const }),
              reasoning: { effort: effort as OpenAI.ReasoningEffort },
              max_output_tokens: CHAT_MAX_TOKENS,
              // Medical records: OpenAI isn't to keep them for later retrieval. The model's reasoning
              // then has to come back with each round, which it does encrypted.
              store: false,
              include: ["reasoning.encrypted_content"],
              stream: true,
            },
            { signal },
          );
          // A model may comment on its work between lookups. That isn't the answer, and the reader is told
          // what is being read anyway, so it is left out.
          const comments = new Set<number>();
          for await (const event of stream) {
            if (event.type === "response.output_item.added") {
              if (event.item.type === "message" && event.item.phase === "commentary") comments.add(event.output_index);
            } else if (event.type === "response.output_text.delta") {
              if (!comments.has(event.output_index)) yield { type: "text", text: event.delta };
            } else if (
              event.type === "response.completed" ||
              event.type === "response.incomplete" ||
              event.type === "response.failed"
            ) {
              response = event.response;
            }
          }
        } catch (err) {
          throw streamError("openai", err);
        }

        if (!response) throw lost("openai");
        if (response.status === "failed") throw openaiFailure(response.error);
        const reason = response.incomplete_details?.reason;
        if (reason === "content_filter") throw declinedAnswer("openai");
        if (reason === "max_output_tokens") throw answerCutOff();
        const { output } = response;
        if (output.some((item) => item.type === "message" && item.content.some((part) => part.type === "refusal"))) {
          throw declinedAnswer("openai");
        }
        if (response.status !== "completed") throw lost("openai");
        // Every item goes back unchanged, the reasoning included.
        input.push(...(output as OpenAI.Responses.ResponseInputItem[]));
        return output.flatMap((item) =>
          item.type === "function_call" ? [{ id: item.call_id, name: item.name, args: parsed(item.arguments) }] : [],
        );
      },
      timeoutMs,
    );
  };
