import type Anthropic from "@anthropic-ai/sdk";
import type { ToolContent } from "../tools/tool";
import {
  answerCutOff,
  CHAT_MAX_TOKENS,
  chatLoop,
  chatTooLong,
  declinedAnswer,
  LAST_ROUND,
  type ToolResult,
} from "./chat-loop";
import { lost, streamError } from "./errors";
import type { Chat } from "./provider";

type Content = Anthropic.Beta.BetaContentBlock[];

const resultPart = (part: ToolContent): Anthropic.Beta.BetaTextBlockParam | Anthropic.Beta.BetaImageBlockParam =>
  part.type === "text"
    ? { type: "text", text: part.text }
    : {
        type: "image",
        source: {
          type: "base64",
          media_type: part.mime as Anthropic.Beta.BetaBase64ImageSource["media_type"],
          data: part.data,
        },
      };

const resultBlock = ({ id, content, failed }: ToolResult): Anthropic.Beta.BetaToolResultBlockParam => ({
  type: "tool_result",
  tool_use_id: id,
  content: content.map(resultPart),
  is_error: failed,
});

/**
 * A reply as it must be sent back: unchanged, thinking included. The exception
 * is what a model wrote before it declined part way and another took over. Of
 * that only the text goes back, since its thinking and calls ended with it.
 */
function replayable(content: Content): Content {
  const takeover = content.findLastIndex((block) => block.type === "fallback");
  return content.filter((block, i) => i >= takeover || block.type === "text" || block.type === "fallback");
}

/** Chats through Anthropic's API with the household's model and effort. */
export const anthropicChat =
  (client: Anthropic, { model, effort }: { model: string; effort: string }, timeoutMs?: number): Chat =>
  (request) => {
    const messages: Anthropic.Beta.BetaMessageParam[] = request.messages.map(({ role, text }) => ({
      role,
      content: text,
    }));
    const tools = request.tools.map(({ name, description, schema }) => ({
      name,
      description,
      input_schema: schema as Anthropic.Beta.BetaTool.InputSchema,
    }));

    return chatLoop(
      "anthropic",
      request,
      async function* ({ results, last, signal }) {
        if (results.length > 0) {
          messages.push({
            role: "user",
            // Together in one message, or the model learns not to ask for several things at once.
            content: [...results.map(resultBlock), ...(last ? [{ type: "text" as const, text: LAST_ROUND }] : [])],
          });
        }
        let message;
        try {
          const stream = client.beta.messages.stream(
            {
              model,
              max_tokens: CHAT_MAX_TOKENS,
              output_config: { effort: effort as Anthropic.Beta.BetaOutputConfig["effort"] },
              // If the model declines, the API goes on with a fallback model within the same call.
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
              // Each round repeats all that came before it; only what is new is paid for in full.
              cache_control: { type: "ephemeral" },
              system: request.system,
              tools,
              // The tools stay declared: leaving them out would lose the cache, and earlier calls refer to them.
              ...(last && { tool_choice: { type: "none" as const } }),
              messages,
            },
            { signal },
          );
          for await (const event of stream) {
            if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
              yield { type: "text", text: event.delta.text };
            }
          }
          message = await stream.finalMessage();
        } catch (err) {
          throw streamError("anthropic", err);
        }

        const content = replayable(message.content);
        switch (message.stop_reason) {
          case "end_turn":
          case "stop_sequence":
            return [];
          case "tool_use":
            messages.push({ role: "assistant", content });
            return content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, args: b.input }] : []));
          case "pause_turn":
            messages.push({ role: "assistant", content });
            return "paused";
          case "refusal":
            throw declinedAnswer("anthropic");
          case "max_tokens":
            throw answerCutOff();
          case "model_context_window_exceeded":
            throw chatTooLong();
          default:
            // No reason: the stream ended before the message did.
            throw lost("anthropic");
        }
      },
      timeoutMs,
    );
  };
