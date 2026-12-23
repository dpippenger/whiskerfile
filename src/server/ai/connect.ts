import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { anthropicAi } from "./anthropic";
import { openaiAi } from "./openai";
import type { ConnectAi } from "./provider";

/** What the SDKs would log of a reply they can't read is the reply itself, with a pet's records in it. */
const logLevel = "off";

/** The provider's own API, over the network. */
export const connectAi: ConnectAi = ({ provider, model, effort, apiKey }) =>
  provider === "anthropic"
    ? anthropicAi(new Anthropic({ apiKey, logLevel }), { model, effort })
    : openaiAi(new OpenAI({ apiKey, logLevel }), { model, effort });
