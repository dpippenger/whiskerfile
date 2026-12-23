import type { AiProvider } from "../../shared/ai";
import type { Extraction } from "../../shared/lab-import";

/** A lab document as stored: PDF or one of the image types both providers read. */
export type LabDocument = { bytes: Uint8Array; mime: string };

/**
 * Reads a lab document into results as printed, matched against the catalog's
 * codes. `signal` stops the reading when the request it serves goes away.
 */
export type ReadLab = (
  doc: LabDocument,
  catalog: { code: string; name: string }[],
  signal?: AbortSignal,
) => Promise<Extraction>;

/** How long listing the models may take; Settings waits for it. */
export const LIST_TIMEOUT_MS = 15_000;

/** What the app asks of a provider, the same for each. Failures are AiErrors. */
export type AiClient = {
  readLab: ReadLab;
  /** The ids of the models this key can use, newest first; also how a refused key is found out. */
  listModels: (signal?: AbortSignal) => Promise<string[]>;
};

export type ConnectAi = (options: { provider: AiProvider; model: string; effort: string; apiKey: string }) => AiClient;

/** A failure to tell the user about, with the HTTP status to answer with. */
export class AiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
