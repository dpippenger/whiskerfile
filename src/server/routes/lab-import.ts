import { asc } from "drizzle-orm";
import { draftFromExtraction } from "../../shared/lab-import";
import { aiFailure } from "../ai/errors";
import { READ_TIMEOUT_SECONDS } from "../ai/lab";
import { loadAi, NO_KEY } from "../ai/settings";
import { analytes } from "../db/schema";
import { IMAGE_TYPES, sniffMime } from "../files";
import { error, type AppContext, type Authed } from "../http";
import { readUpload } from "./files";

/** The lower of the providers' limits (Anthropic's) for one image, measured after base64 encoding. */
const MAX_IMAGE_BASE64_BYTES = 10 * 1024 * 1024;

export function labImportRoutes(ctx: AppContext, authed: Authed) {
  return {
    // Reads a lab document (multipart "file": a PDF, or a photo the browser has
    // already scaled down) and answers with a draft for the lab form. Nothing is
    // saved; the reader checks the draft and saves it as usual.
    "/api/labs/import": {
      POST: authed(async (req, _user, server) => {
        const ai = await loadAi(ctx);
        if (!ai) return error(501, NO_KEY);
        const upload = await readUpload(req);
        if (upload instanceof Response) return upload;
        const bytes = new Uint8Array(await upload.arrayBuffer());
        const mime = sniffMime(bytes);
        if (mime !== "application/pdf" && !IMAGE_TYPES.includes(mime)) {
          return error(400, "Only PDFs and JPEG, PNG, WebP or GIF images can be read");
        }
        if (mime !== "application/pdf" && Math.ceil(bytes.length / 3) * 4 > MAX_IMAGE_BASE64_BYTES) {
          return error(413, "This photo is too large to read; try a smaller one");
        }

        server.timeout(req, READ_TIMEOUT_SECONDS + 15);
        const catalog = ctx.db
          .select({ id: analytes.id, code: analytes.code, name: analytes.name })
          .from(analytes)
          .orderBy(asc(analytes.sortOrder))
          .all();
        try {
          // The request's signal ends a reading the browser has given up on, so it stops being billed.
          const extraction = await ai.client.readLab({ bytes, mime }, catalog, req.signal);
          return Response.json(draftFromExtraction(extraction, catalog));
        } catch (err) {
          return aiFailure(err, "Reading the document");
        }
      }),
    },
  };
}
