import { asNonEmptyString, isRecord, postJson } from "./http";
import type { ProviderDefinition } from "./types";

const ENDPOINT = "https://api.fetch.tinyfish.ai";

export const tinyfish: ProviderDefinition = {
  id: "tinyfish",
  name: "TinyFish",
  env: "TINYFISH_API_KEY",
  formats: ["markdown", "html"],
  async fetch({ url, format, timeoutSeconds, apiKey, signal, fetch }) {
    const outputFormat = format === "html" ? "html" : "markdown";
    const data = await postJson({
      provider: tinyfish.name,
      url: ENDPOINT,
      headers: { "x-api-key": apiKey },
      body: {
        urls: [url],
        format: outputFormat,
        per_url_timeout_ms: Math.max(1, Math.round(timeoutSeconds * 1000)),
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
      const errors = root && Array.isArray(root.errors) ? root.errors : [];
      const failed = errors.find(isRecord);
      const reason = failed ? asNonEmptyString(failed.error) : undefined;
      throw new Error(`TinyFish could not fetch the URL${reason ? `: ${reason}` : ""}`);
    }
    return {
      content,
      contentType: outputFormat === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8",
      title: first ? asNonEmptyString(first.title) : undefined,
      finalUrl: first ? asNonEmptyString(first.final_url) ?? asNonEmptyString(first.url) : undefined,
    };
  },
};
