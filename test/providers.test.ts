import { describe, expect, test } from "bun:test";
import { exa } from "../src/providers/exa";
import { firecrawl } from "../src/providers/firecrawl";
import { errorMessageFromBody } from "../src/providers/http";
import { parallel } from "../src/providers/parallel";
import { tavily } from "../src/providers/tavily";
import { tinyfish } from "../src/providers/tinyfish";
import type { FetchLike, ProviderRequest } from "../src/providers/types";
import { headerValue, jsonResponse, recordingFetch, textResponse } from "./helpers";

function request(overrides: Partial<ProviderRequest> & { fetch: FetchLike }): ProviderRequest {
  return {
    url: "https://example.com/page#fragment",
    format: "markdown",
    timeoutSeconds: 30,
    fresh: true,
    apiKey: "test-key",
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("firecrawl provider", () => {
  test("scrapes markdown and maps metadata", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({
        success: true,
        data: {
          markdown: "# Hello",
          metadata: { title: "Example", sourceURL: "https://example.com/final" },
        },
      }),
    );
    const result = await firecrawl.fetch(request({ fetch: mock.fetch }));
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.url).toBe("https://api.firecrawl.dev/v2/scrape");
    expect(mock.calls[0]?.init?.method).toBe("POST");
    expect(headerValue(mock.calls[0]?.init, "authorization")).toBe("Bearer test-key");
    expect(mock.calls[0]?.body).toEqual({
      url: "https://example.com/page#fragment",
      formats: ["markdown"],
      timeout: 30000,
      maxAge: 0,
    });
    expect(result).toEqual({
      content: "# Hello",
      contentType: "text/markdown; charset=utf-8",
      title: "Example",
      finalUrl: "https://example.com/final",
    });
  });

  test("requests HTML and honors fresh=false", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({
        success: true,
        data: { html: "<main>Hello</main>", metadata: { url: "https://example.com/final" } },
      }),
    );
    const result = await firecrawl.fetch(request({ format: "html", fresh: false, fetch: mock.fetch }));
    expect(mock.calls[0]?.body).toEqual({
      url: "https://example.com/page#fragment",
      formats: ["html"],
      timeout: 30000,
    });
    expect(result.content).toBe("<main>Hello</main>");
    expect(result.contentType).toBe("text/html; charset=utf-8");
    expect(result.finalUrl).toBe("https://example.com/final");
  });

  test("reports HTTP errors without leaking credentials", async () => {
    const mock = recordingFetch(() => jsonResponse({ success: false, error: "Invalid API key" }, 401));
    let caught: Error | undefined;
    try {
      await firecrawl.fetch(request({ fetch: mock.fetch, apiKey: "fc-secret-value" }));
    } catch (error) {
      caught = error as Error;
    }
    expect(caught?.message).toBe("Firecrawl returned HTTP 401: Invalid API key");
    expect(caught?.message).not.toContain("fc-secret-value");
  });

  test("rejects missing content and unsuccessful payloads", async () => {
    const missing = recordingFetch(() => jsonResponse({ success: true, data: { metadata: {} } }));
    await expect(firecrawl.fetch(request({ fetch: missing.fetch }))).rejects.toThrow(/did not include markdown/);
    const failed = recordingFetch(() => jsonResponse({ success: false, error: "Blocked" }));
    await expect(firecrawl.fetch(request({ fetch: failed.fetch }))).rejects.toThrow(/Blocked/);
  });
});

describe("tavily provider", () => {
  test("extracts markdown with the documented request shape", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({
        results: [{ url: "https://example.com/page", raw_content: "# Extracted" }],
        failed_results: [],
      }),
    );
    const result = await tavily.fetch(request({ fetch: mock.fetch }));
    expect(mock.calls[0]?.url).toBe("https://api.tavily.com/extract");
    expect(headerValue(mock.calls[0]?.init, "authorization")).toBe("Bearer test-key");
    expect(mock.calls[0]?.body).toEqual({
      urls: ["https://example.com/page#fragment"],
      extract_depth: "basic",
      format: "markdown",
      timeout: 30,
    });
    expect(result).toEqual({
      content: "# Extracted",
      contentType: "text/markdown; charset=utf-8",
      finalUrl: "https://example.com/page",
    });
  });

  test("supports plain text and clamps provider timeout to 60 seconds", async () => {
    const mock = recordingFetch(() => jsonResponse({ results: [{ raw_content: "Plain" }] }));
    const result = await tavily.fetch(request({ format: "text", timeoutSeconds: 120, fetch: mock.fetch }));
    expect(mock.calls[0]?.body).toMatchObject({ format: "text", timeout: 60 });
    expect(result.contentType).toBe("text/plain; charset=utf-8");
  });

  test("surfaces per-URL failures from a 200 response", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({ results: [], failed_results: [{ url: "https://example.com", error: "Not found" }] }),
    );
    await expect(tavily.fetch(request({ fetch: mock.fetch }))).rejects.toThrow("Tavily could not extract the URL: Not found");
  });
});

describe("exa provider", () => {
  test("requests full page text with live crawling and fresh defaults", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({
        results: [{ url: "https://example.com/page", title: "Exa page", text: "Exa body" }],
        statuses: [{ status: "success" }],
      }),
    );
    const result = await exa.fetch(request({ fetch: mock.fetch }));
    expect(mock.calls[0]?.url).toBe("https://api.exa.ai/contents");
    expect(headerValue(mock.calls[0]?.init, "x-api-key")).toBe("test-key");
    expect(mock.calls[0]?.body).toEqual({
      urls: ["https://example.com/page#fragment"],
      text: true,
      livecrawlTimeout: 30000,
      maxAgeHours: 0,
    });
    expect(result).toEqual({
      content: "Exa body",
      contentType: "text/markdown; charset=utf-8",
      title: "Exa page",
      finalUrl: "https://example.com/page",
    });
  });

  test("omits freshness override and caps livecrawl timeout when requested", async () => {
    const mock = recordingFetch(() => jsonResponse({ results: [{ text: "Body" }] }));
    await exa.fetch(request({ timeoutSeconds: 120, fresh: false, fetch: mock.fetch }));
    expect(mock.calls[0]?.body).toEqual({
      urls: ["https://example.com/page#fragment"],
      text: true,
      livecrawlTimeout: 90000,
    });
  });

  test("reports status errors when no content is returned", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({ results: [], statuses: [{ status: "error", error: { tag: "CRAWL_NOT_FOUND" } }] }),
    );
    await expect(exa.fetch(request({ fetch: mock.fetch }))).rejects.toThrow(/CRAWL_NOT_FOUND/);
  });
});

describe("parallel provider", () => {
  test("requests full content with freshness guard", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({
        results: [{ url: "https://example.com/page", title: "Parallel page", full_content: "# Parallel" }],
        errors: [],
      }),
    );
    const result = await parallel.fetch(request({ fetch: mock.fetch }));
    expect(mock.calls[0]?.url).toBe("https://api.parallel.ai/v1/extract");
    expect(headerValue(mock.calls[0]?.init, "x-api-key")).toBe("test-key");
    expect(mock.calls[0]?.body).toEqual({
      urls: ["https://example.com/page#fragment"],
      advanced_settings: {
        full_content: true,
        fetch_policy: {
          timeout_seconds: 30,
          max_age_seconds: 600,
          disable_cache_fallback: true,
        },
      },
    });
    expect(result).toEqual({
      content: "# Parallel",
      contentType: "text/markdown; charset=utf-8",
      title: "Parallel page",
      finalUrl: "https://example.com/page",
    });
  });

  test("omits freshness guard when fresh=false and falls back to excerpts", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({ results: [{ excerpts: ["First", "Second"], full_content: null }], errors: [] }),
    );
    const result = await parallel.fetch(request({ fresh: false, fetch: mock.fetch }));
    expect(mock.calls[0]?.body).toEqual({
      urls: ["https://example.com/page#fragment"],
      advanced_settings: { full_content: true, fetch_policy: { timeout_seconds: 30 } },
    });
    expect(result.content).toBe("First\n\nSecond");
  });

  test("reports per-URL errors", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({ results: [], errors: [{ url: "https://example.com", error_type: "fetch_error", content: "Upstream failed" }] }),
    );
    await expect(parallel.fetch(request({ fetch: mock.fetch }))).rejects.toThrow(/Upstream failed/);
  });
});

describe("tinyfish provider", () => {
  test("fetches markdown through the fetch API", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({
        results: [
          {
            url: "https://example.com/page",
            final_url: "https://example.com/final",
            title: "TinyFish page",
            text: "# TinyFish",
            format: "markdown",
          },
        ],
        errors: [],
      }),
    );
    const result = await tinyfish.fetch(request({ fetch: mock.fetch }));
    expect(mock.calls[0]?.url).toBe("https://api.fetch.tinyfish.ai");
    expect(headerValue(mock.calls[0]?.init, "x-api-key")).toBe("test-key");
    expect(mock.calls[0]?.body).toEqual({
      urls: ["https://example.com/page#fragment"],
      format: "markdown",
      per_url_timeout_ms: 30000,
    });
    expect(result).toEqual({
      content: "# TinyFish",
      contentType: "text/markdown; charset=utf-8",
      title: "TinyFish page",
      finalUrl: "https://example.com/final",
    });
  });

  test("supports HTML and reports per-URL errors", async () => {
    const html = recordingFetch(() =>
      jsonResponse({ results: [{ url: "https://example.com/page", text: "<article>Hi</article>", final_url: null, title: null }], errors: [] }),
    );
    const result = await tinyfish.fetch(request({ format: "html", fetch: html.fetch }));
    expect(html.calls[0]?.body).toMatchObject({ format: "html" });
    expect(result.contentType).toBe("text/html; charset=utf-8");
    expect(result.finalUrl).toBe("https://example.com/page");

    const failed = recordingFetch(() => jsonResponse({ results: [], errors: [{ url: "https://example.com", error: "timeout" }] }));
    await expect(tinyfish.fetch(request({ fetch: failed.fetch }))).rejects.toThrow("TinyFish could not fetch the URL: timeout");
  });
});

describe("shared HTTP behavior", () => {
  test("times out slow requests", async () => {
    const slowFetch: FetchLike = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    await expect(firecrawl.fetch(request({ timeoutSeconds: 0.01, fetch: slowFetch }))).rejects.toThrow(/timed out after 0.01s/);
  });

  test("reports caller cancellation distinctly from timeout", async () => {
    const controller = new AbortController();
    controller.abort();
    const cancelledFetch: FetchLike = (_input, init) => {
      if (init?.signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
      return Promise.resolve(jsonResponse({}));
    };
    await expect(firecrawl.fetch(request({ signal: controller.signal, fetch: cancelledFetch }))).rejects.toThrow("Fetch cancelled");
  });

  test("handles invalid and empty success responses", async () => {
    const invalid = recordingFetch(() => textResponse("not json"));
    await expect(firecrawl.fetch(request({ fetch: invalid.fetch }))).rejects.toThrow(/invalid JSON/);
    const empty = recordingFetch(() => textResponse(""));
    await expect(firecrawl.fetch(request({ fetch: empty.fetch }))).rejects.toThrow(/empty response/);
  });

  test("extracts and sanitizes error messages", () => {
    expect(errorMessageFromBody(JSON.stringify({ detail: { error: "  bad   request  " } }))).toBe("bad request");
    expect(errorMessageFromBody("<html>gateway error</html>")).toBeUndefined();
    expect(errorMessageFromBody("x".repeat(500))).toHaveLength(300);
    expect(errorMessageFromBody("")).toBeUndefined();
  });
});
