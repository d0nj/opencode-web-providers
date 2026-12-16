import { asNonEmptyString, isRecord, postJson } from "./http";
import type { ProviderDefinition } from "./types";

const ENDPOINT = "https://api.firecrawl.dev/v2/scrape";

export const firecrawl: ProviderDefinition = {
  id: "firecrawl",
  name: "Firecrawl",
  env: "FIRECRAWL_API_KEY",
  formats: ["markdown", "html"],
  async fetch({ url, format, timeoutSeconds, fresh, apiKey, signal, fetch }) {
    const outputFormat = format === "html" ? "html" : "markdown";
    const timeoutMs = Math.min(300_000, Math.max(1_000, Math.round(timeoutSeconds * 1000)));
    const data = await postJson({
      provider: firecrawl.name,
      url: ENDPOINT,
      headers: { authorization: `Bearer ${apiKey}` },
      body: {
        url,
        formats: [outputFormat],
        timeout: timeoutMs,
        ...(fresh ? { maxAge: 0 } : {}),
      },
      signal,
      timeoutSeconds,
      fetch,
    });
    const root = isRecord(data) ? data : undefined;
    const payload = root && root.success !== false && isRecord(root.data) ? root.data : undefined;
    if (!payload) {
      const message = root ? asNonEmptyString(root.error) : undefined;
      throw new Error(`Firecrawl could not scrape the URL${message ? `: ${message}` : ""}`);
    }
    const content = asNonEmptyString(outputFormat === "html" ? payload.html : payload.markdown);
    if (content === undefined) throw new Error(`Firecrawl response did not include ${outputFormat} content`);
    const metadata = isRecord(payload.metadata) ? payload.metadata : undefined;
    return {
      content,
      contentType: outputFormat === "html" ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8",
      title: metadata ? asNonEmptyString(metadata.title) : undefined,
      finalUrl: metadata ? asNonEmptyString(metadata.url) ?? asNonEmptyString(metadata.sourceURL) : undefined,
    };
  },
};
