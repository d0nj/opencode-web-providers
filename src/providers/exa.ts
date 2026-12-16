import { asNonEmptyString, isRecord, postJson } from "./http";
import type { ProviderDefinition } from "./types";

const ENDPOINT = "https://api.exa.ai/contents";

export const exa: ProviderDefinition = {
  id: "exa",
  name: "Exa",
  env: "EXA_API_KEY",
  formats: ["markdown"],
  async fetch({ url, timeoutSeconds, fresh, apiKey, signal, fetch }) {
    const livecrawlTimeout = Math.min(90_000, Math.max(1_000, Math.round(timeoutSeconds * 1000)));
    const data = await postJson({
      provider: exa.name,
      url: ENDPOINT,
      headers: { "x-api-key": apiKey },
      body: {
        urls: [url],
        text: true,
        livecrawlTimeout,
        ...(fresh ? { maxAgeHours: 0 } : {}),
      },
      signal,
      timeoutSeconds,
      fetch,
    });
    const root = isRecord(data) ? data : undefined;
    const results = root && Array.isArray(root.results) ? root.results : [];
    const first = results.find(isRecord);
    const content = first ? asNonEmptyString(first.text) : undefined;
    if (content === undefined) {
      const statuses = root && Array.isArray(root.statuses) ? root.statuses : [];
      const failed = statuses.find(isRecord);
      const statusError = failed && isRecord(failed.error) ? failed.error : undefined;
      const reason =
        asNonEmptyString(statusError?.tag) ??
        asNonEmptyString(root?.error) ??
        asNonEmptyString(root?.message);
      throw new Error(`Exa could not fetch the URL${reason ? `: ${reason}` : ""}`);
    }
    return {
      content,
      contentType: "text/markdown; charset=utf-8",
      title: first ? asNonEmptyString(first.title) : undefined,
      finalUrl: first ? asNonEmptyString(first.url) : undefined,
    };
  },
};
