import { asNonEmptyString, isRecord, postJson } from "./http";
import type { ProviderDefinition } from "./types";

const ENDPOINT = "https://api.parallel.ai/v1/extract";

export const parallel: ProviderDefinition = {
  id: "parallel",
  name: "Parallel",
  env: "PARALLEL_API_KEY",
  formats: ["markdown"],
  async fetch({ url, timeoutSeconds, fresh, apiKey, signal, fetch }) {
    const fetchPolicy = {
      timeout_seconds: Math.min(120, Math.max(1, timeoutSeconds)),
      ...(fresh ? { max_age_seconds: 600, disable_cache_fallback: true } : {}),
    };
    const data = await postJson({
      provider: parallel.name,
      url: ENDPOINT,
      headers: { "x-api-key": apiKey },
      body: {
        urls: [url],
        advanced_settings: {
          full_content: true,
          fetch_policy: fetchPolicy,
        },
      },
      signal,
      timeoutSeconds,
      fetch,
    });
    const root = isRecord(data) ? data : undefined;
    const results = root && Array.isArray(root.results) ? root.results : [];
    const first = results.find(isRecord);
    let content = first ? asNonEmptyString(first.full_content) : undefined;
    if (content === undefined && first && Array.isArray(first.excerpts)) {
      const excerpts = first.excerpts.filter((item): item is string => typeof item === "string" && item.length > 0);
      if (excerpts.length > 0) content = excerpts.join("\n\n");
    }
    if (content === undefined) {
      const errors = root && Array.isArray(root.errors) ? root.errors : [];
      const failed = errors.find(isRecord);
      const reason = failed ? asNonEmptyString(failed.content) ?? asNonEmptyString(failed.error_type) : undefined;
      throw new Error(`Parallel could not extract the URL${reason ? `: ${reason}` : ""}`);
    }
    return {
      content,
      contentType: "text/markdown; charset=utf-8",
      title: first ? asNonEmptyString(first.title) : undefined,
      finalUrl: first ? asNonEmptyString(first.url) : undefined,
    };
  },
};
