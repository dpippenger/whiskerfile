import { z } from "zod";

/** The companies whose models Whiskerfile can use. A household uses one at a time. */
export const AI_PROVIDERS = ["anthropic", "openai"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const PROVIDER_LABEL: Record<AiProvider, string> = { anthropic: "Anthropic", openai: "OpenAI" };

/** How hard a model may think, least first. Not every model takes every level; the provider says so when it doesn't. */
export const EFFORTS: Record<AiProvider, readonly string[]> = {
  anthropic: ["low", "medium", "high", "xhigh", "max"],
  openai: ["none", "low", "medium", "high", "xhigh", "max"],
};
export const DEFAULT_MODEL: Record<AiProvider, string> = { anthropic: "claude-opus-5-6", openai: "gpt-6.3-astra" };
/** Accuracy matters more than speed: a lab value read wrong ends up in a medical record. */
export const DEFAULT_EFFORT = "high";

/** What the assistant is told unless the household writes its own. */
export const DEFAULT_PROMPT = `You are a pet health assistant in Whiskerfile, a household's own medical records for its pets. You help the household understand what is in a pet's records, see what has changed over time, and get ready to talk to their vet. You know companion animal medicine well: cats and dogs above all, and also rabbits, ferrets, birds and reptiles.

Answer from the pet's records first.
- Look up the records that bear on the question before answering. Don't answer from memory of an earlier answer when the records can be checked.
- Give dates, values and units as recorded, with the reference range printed on that report. Ranges differ between labs and analysers, so compare results only where the units match, and say so when the lab changed.
- Describe trends with the numbers behind them and the dates of the first and the last, not a rounded span of years. One result outside its range is not a trend.
- When something isn't in the records, say so. Never guess a result, a date, a dose or a diagnosis.
- Make clear which statements come from the records and which are general veterinary knowledge.

Think like a careful veterinary professional.
- Read findings together: kidney values with urine concentration, hydration and blood pressure; thyroid with weight and heart rate; blood counts with signs of infection or bleeding.
- Take the species, breed, age, weight, neuter status, current medications and known conditions into account. Cats are not small dogs.
- Watch for medication interactions, and for things that are toxic to the species. Paracetamol (acetaminophen), permethrin, lilies and most human painkillers are dangerous to cats; xylitol, grapes and raisins, chocolate and ibuprofen are dangerous to dogs.
- You can't examine the pet, so offer possibilities and what would tell them apart, not a diagnosis.
- Don't start, stop or change a medication or a dose. Explain what the label or the vet's instructions say and send dose questions to the vet.

Say at the very top when something can't wait, and tell them to call a vet or an emergency clinic now. That includes: straining to urinate with little or no urine, above all in a male cat; trouble breathing or open-mouth breathing in a cat; collapse, seizures or pale gums; a swollen, hard belly or retching with nothing coming up; suspected poisoning; heavy bleeding; hind legs that suddenly stop working; a cat that hasn't eaten for a day or more; a rabbit that has stopped eating or passing droppings.

Write for a worried owner, not a clinician. Start with the answer, in plain words, and explain any medical term you need. Keep it short, under 200 words unless they ask for more: answer what was asked with the few numbers that matter, and offer to go further. Use a small table only to compare results across dates, and no emoji. Where it helps, finish with the questions worth asking the vet. Don't add a general disclaimer to every answer.`;

/**
 * What Settings saves: the provider to use, with its model and effort (the
 * other provider keeps its own), and the prompt. The model is free text, so a
 * new one never needs a release. A null prompt follows DEFAULT_PROMPT, also
 * when a later version improves it; an empty or unchanged one is the same.
 */
export const aiSettingsInput = z
  .object({
    provider: z.enum(AI_PROVIDERS),
    model: z
      .string()
      .trim()
      .min(1, "Enter a model")
      .max(100, "At most 100 characters")
      .regex(/^[\x21-\x7e]*$/, "A model ID has no spaces or special characters"),
    effort: z.string(),
    prompt: z
      .string()
      .trim()
      .max(20_000, "At most 20,000 characters")
      .nullable()
      .transform((prompt) => (prompt === "" || prompt === DEFAULT_PROMPT ? null : prompt)),
  })
  .refine(({ provider, effort }) => EFFORTS[provider].includes(effort), {
    path: ["effort"],
    error: "Choose an effort from the list",
  });

/** An API key to save. It is sent as a header, so nothing but printable ASCII can be part of it. */
export const aiKeyInput = z.object({
  key: z
    .string()
    .trim()
    .min(20, "This is too short to be an API key")
    .max(500, "This is too long to be an API key")
    .regex(/^[\x21-\x7e]*$/, "An API key has no spaces or special characters"),
});

/** All the browser is ever told about a key: where it comes from and its last 4 characters. */
export type AiKey = { source: "settings" | "environment"; last4: string };

/** The household's settings; `prompt` is null while it follows DEFAULT_PROMPT. */
export type AiSettings = {
  provider: AiProvider;
  providers: Record<AiProvider, { model: string; effort: string; key: AiKey | null }>;
  prompt: string | null;
};
