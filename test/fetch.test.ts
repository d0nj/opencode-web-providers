import { describe, expect, test } from "bun:test";
import { parseConfig } from "../src/config";
import { capContent, fetchWithProviders, type FetchRequest } from "../src/fetch";
import type { ProviderID } from "../src/providers";
import { jsonResponse, recordingFetch } from "./helpers";

function configured(ids: readonly string[]): (id: string) => Promise<string | undefined> {
  return async (id) => (ids.includes(id) ? `key-${id}` : undefined);
}

function baseRequest(overrides: Partial<FetchRequest>): FetchRequest {
  return {
    input: { url: "https://example.com/page", format: "markdown", timeoutSeconds: 30 },
    config: parseConfig({}),
    resolveCredential: configured(["firecrawl", "tavily", "tinyfish", "parallel", "exa"]),
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("fetchWithProviders", () => {
  test("uses the first configured provider in default order", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({ success: true, data: { markdown: "from firecrawl", metadata: { title: "Example" } } }),
    );
    const result = await fetchWithProviders(baseRequest({ fetch: mock.fetch }));
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.url).toBe("https://api.firecrawl.dev/v2/scrape");
    expect(result).toMatchObject({
      provider: "firecrawl",
      url: "https://example.com/page",
      content: "from firecrawl",
      contentType: "text/markdown; charset=utf-8",
      title: "Example",
      truncated: false,
    });
  });

  test("does not resolve credentials for later providers when the first candidate works", async () => {
    const lookedUp: string[] = [];
    const mock = recordingFetch(() =>
      jsonResponse({ success: true, data: { markdown: "from firecrawl" } }),
    );
    await fetchWithProviders(
      baseRequest({
        resolveCredential: async (id) => {
          lookedUp.push(id);
          return `key-${id}`;
        },
        fetch: mock.fetch,
      }),
    );
    expect(lookedUp).toEqual(["firecrawl"]);
  });

  test("skips unconfigured providers", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({ results: [{ url: "https://example.com/page", text: "from exa" }], statuses: [] }),
    );
    const result = await fetchWithProviders(
      baseRequest({ resolveCredential: configured(["exa"]), fetch: mock.fetch }),
    );
    expect(result.provider).toBe("exa");
    expect(mock.calls[0]?.url).toBe("https://api.exa.ai/contents");
  });

  test("selects format-capable providers", async () => {
    const mock = recordingFetch((call) => {
      if (call.url === "https://api.tavily.com/extract") {
        return jsonResponse({ results: [{ raw_content: "plain text" }], failed_results: [] });
      }
      return jsonResponse({});
    });
    const result = await fetchWithProviders(
      baseRequest({ input: { url: "https://example.com", format: "text", timeoutSeconds: 30 }, fetch: mock.fetch }),
    );
    expect(result.provider).toBe("tavily");
    expect(result.contentType).toBe("text/plain; charset=utf-8");
    expect(mock.calls.map((call) => call.url)).toEqual(["https://api.tavily.com/extract"]);
  });

  test("does not fall back by default", async () => {
    const mock = recordingFetch(() => jsonResponse({ success: false, error: "quota exhausted" }, 402));
    await expect(fetchWithProviders(baseRequest({ fetch: mock.fetch }))).rejects.toThrow(
      "Firecrawl returned HTTP 402: quota exhausted",
    );
    expect(mock.calls).toHaveLength(1);
  });

  test("falls back to the next provider when enabled", async () => {
    const mock = recordingFetch((call) => {
      if (call.url === "https://api.firecrawl.dev/v2/scrape") {
        return jsonResponse({ success: false, error: "quota exhausted" }, 402);
      }
      return jsonResponse({ results: [{ raw_content: "from tavily" }], failed_results: [] });
    });
    const result = await fetchWithProviders(
      baseRequest({
        config: parseConfig({ fallback: true }),
        resolveCredential: configured(["firecrawl", "tavily"]),
        fetch: mock.fetch,
      }),
    );
    expect(result.provider).toBe("tavily");
    expect(result.content).toBe("from tavily");
    expect(mock.calls.map((call) => call.url)).toEqual([
      "https://api.firecrawl.dev/v2/scrape",
      "https://api.tavily.com/extract",
    ]);
  });

  test("stops falling back when the caller cancels", async () => {
    const controller = new AbortController();
    let calls = 0;
    const fetchImpl = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      calls++;
      controller.abort();
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return jsonResponse({});
    };
    await expect(
      fetchWithProviders(
        baseRequest({
          config: parseConfig({ fallback: true }),
          resolveCredential: configured(["firecrawl", "tavily"]),
          signal: controller.signal,
          fetch: fetchImpl,
        }),
      ),
    ).rejects.toThrow("Fetch cancelled");
    expect(calls).toBe(1);
  });

  test("reports every failed provider when fallback fails", async () => {
    const mock = recordingFetch((call) => {
      if (call.url.includes("firecrawl")) return jsonResponse({ success: false, error: "down" }, 500);
      return jsonResponse({ detail: { error: "down too" } }, 503);
    });
    await expect(
      fetchWithProviders(
        baseRequest({
          config: parseConfig({ fallback: true }),
          resolveCredential: configured(["firecrawl", "tavily"]),
          fetch: mock.fetch,
        }),
      ),
    ).rejects.toThrow(/All configured cloud fetch providers failed: Firecrawl returned HTTP 500: down; Tavily returned HTTP 503: down too/);
  });

  test("pins a provider regardless of order and never falls back from it", async () => {
    const mock = recordingFetch(() => jsonResponse({ results: [], statuses: [{ error: { tag: "down" } }] }));
    await expect(
      fetchWithProviders(
        baseRequest({
          config: parseConfig({ provider: "exa", fallback: true }),
          fetch: mock.fetch,
        }),
      ),
    ).rejects.toThrow(/Exa could not fetch the URL: down/);
    expect(mock.calls.map((call) => call.url)).toEqual(["https://api.exa.ai/contents"]);
  });

  test("rejects an unsupported format for a pinned provider", async () => {
    let credentialLookups = 0;
    await expect(
      fetchWithProviders(
        baseRequest({
          config: parseConfig({ provider: "exa" }),
          input: { url: "https://example.com", format: "html", timeoutSeconds: 30 },
          resolveCredential: async () => {
            credentialLookups++;
            return "key";
          },
          fetch: async () => jsonResponse({}),
        }),
      ),
    ).rejects.toThrow('Provider "Exa" does not support format "html". Supported formats: markdown.');
    expect(credentialLookups).toBe(0);
  });

  test("explains how to configure a provider when none is available", async () => {
    const mock = recordingFetch(() => jsonResponse({}));
    await expect(
      fetchWithProviders(
        baseRequest({
          resolveCredential: configured([]),
          fetch: mock.fetch,
          input: { url: "https://example.com", format: "html", timeoutSeconds: 30 },
        }),
      ),
    ).rejects.toThrow(/No configured cloud fetch provider supports format "html". Configure one of: Firecrawl/);
    expect(mock.calls).toHaveLength(0);
  });

  test("rejects a pinned provider that is not configured", async () => {
    await expect(
      fetchWithProviders(
        baseRequest({
          config: parseConfig({ provider: "tavily" }),
          resolveCredential: configured([]),
          fetch: async () => jsonResponse({}),
        }),
      ),
    ).rejects.toThrow('Provider "Tavily" is not configured. Connect it with /connect tavily or set TAVILY_API_KEY.');
  });

  test("reports when no provider in the order supports the format", async () => {
    await expect(
      fetchWithProviders(
        baseRequest({
          config: parseConfig({ order: ["exa", "parallel"] }),
          input: { url: "https://example.com", format: "text", timeoutSeconds: 30 },
          fetch: async () => jsonResponse({}),
        }),
      ),
    ).rejects.toThrow('No cloud fetch provider supports format "text".');
  });

  test("caps oversized content on a UTF-8 boundary", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({ success: true, data: { markdown: "ab\u00e9\u00e9cd" } }),
    );
    const result = await fetchWithProviders(baseRequest({ fetch: mock.fetch, maxContentBytes: 4 }));
    expect(result.content).toBe("ab\u00e9");
    expect(result.truncated).toBe(true);
    expect(capContent("short", 10)).toEqual({ content: "short", truncated: false });
  });
});
