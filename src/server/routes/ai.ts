import { AI_PROVIDERS, aiKeyInput, aiSettingsInput, type AiProvider } from "../../shared/ai";
import { aiFailure } from "../ai/errors";
import { saveKey } from "../ai/keys";
import { LIST_TIMEOUT_MS } from "../ai/provider";
import { clientFor, NO_KEY, publicSettings, saveSettings } from "../ai/settings";
import { error, parseJson, type AppContext, type Authed } from "../http";

const providerParam = (value: string): AiProvider | undefined => AI_PROVIDERS.find((provider) => provider === value);

/**
 * The household's AI provider. Anyone in the household may change it, as with
 * the rest of Settings. No reply ever carries a key: every write answers with
 * the settings as the browser may see them.
 */
export function aiRoutes(ctx: AppContext, authed: Authed) {
  const reply = () => Response.json(publicSettings(ctx));

  return {
    "/api/ai/settings": {
      GET: authed(reply),
      PUT: authed(async (req) => {
        const parsed = await parseJson(req, aiSettingsInput);
        if ("response" in parsed) return parsed.response;
        saveSettings(ctx.db, parsed.data);
        return reply();
      }),
    },

    "/api/ai/keys/:provider": {
      PUT: authed<"/api/ai/keys/:provider">(async (req) => {
        const provider = providerParam(req.params.provider);
        if (!provider) return error(404, "Unknown AI provider");
        const parsed = await parseJson(req, aiKeyInput);
        if ("response" in parsed) return parsed.response;
        saveKey(ctx.dataDir, provider, parsed.data.key);
        return reply();
      }),
      // Forgets the saved key; one in the environment is used again.
      DELETE: authed<"/api/ai/keys/:provider">((req) => {
        const provider = providerParam(req.params.provider);
        if (!provider) return error(404, "Unknown AI provider");
        saveKey(ctx.dataDir, provider, undefined);
        return reply();
      }),
    },

    "/api/ai/models/:provider": {
      // Asks the provider, so it also tells whether the key works.
      GET: authed<"/api/ai/models/:provider">(async (req, _user, server) => {
        const provider = providerParam(req.params.provider);
        if (!provider) return error(404, "Unknown AI provider");
        const client = clientFor(ctx, provider);
        if (!client) return error(501, NO_KEY);
        // Bun drops a request idle for 10 s; let the provider use its whole time limit.
        server.timeout(req, LIST_TIMEOUT_MS / 1000 + 5);
        try {
          return Response.json(await client.listModels(req.signal));
        } catch (err) {
          return aiFailure(err, "Listing the models");
        }
      }),
    },
  };
}
