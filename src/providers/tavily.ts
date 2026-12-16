import { asNonEmptyString, isRecord, postJson } from "./http";
import type { ProviderDefinition } from "./types";

const ENDPOINT = "https://api.tavily.com/extract";

export const tavily: ProviderDefinition = {
  id: "tavily",
  name: "Tavily",
  env: "TAVILY_API_KEY",
  formats: ["markdown", "text"],
  async fetch({ url, format, timeoutSeconds, apiKey, signal, fetch }) {
    const outputFormat = format === "text" ? "text" : "markdown";
    const data = await postJson({
      provider: tavily.name,
      url: ENDPOINT,
      headers: { authorization: `Bearer ${apiKey}` },
      body: {
        urls: [url],
        extract_depth: "basic",
        format: outputFormat,
        timeout: Math.min(60, Math.max(1, timeoutSeconds)),
      },
      signal,
      timeoutSeconds,
      fetch,
    });
    const root = isRecord(data) ? data : undefined;
    const results = root && Array.isArray(root.results) ? root.results : [];
    const first = results.find(isRecord);
    const content = first ? asNonEmptyString(first.raw_content) : undefined;
    if (content === undefined) {
      const failed = root && Array.isArray(root.failed_results) ? root.failed_results.find(isRecord) : undefined;
      const detail = root && isRecord(root.detail) ? asNonEmptyString(root.detail.error) : asNonEmptyString(root?.detail);
      const reason = (failed ? asNonEmptyString(failed.error) : undefined) ?? detail;
      throw new Error(`Tavily could not extract the URL${reason ? `: ${reason}` : ""}`);
    }
    return {
      content,
      contentType: outputFormat === "text" ? "text/plain; charset=utf-8" : "text/markdown; charset=utf-8",
      finalUrl: first ? asNonEmptyString(first.url) : undefined,
    };
  },
};
