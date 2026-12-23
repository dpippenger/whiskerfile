import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { anthropicAi } from "./anthropic";
import { openaiAi } from "./openai";
import type { ConnectAi } from "./provider";

/** The provider's own API, over the network. */
export const connectAi: ConnectAi = ({ provider, model, effort, apiKey }) =>
  provider === "anthropic"
    ? anthropicAi(new Anthropic({ apiKey }), { model, effort })
    : openaiAi(new OpenAI({ apiKey }), { model, effort });
