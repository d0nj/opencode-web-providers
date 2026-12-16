import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_ORDER, parseConfig } from "../src/config";
import { fetchWithProviders } from "../src/fetch";
import { parseCustomFetchProvider } from "../src/custom/fetch";
import { parseCustomSearchProvider } from "../src/custom/search";
import { readPath, validatePath } from "../src/custom/path";
import {
  assertTemplateString,
  assertTemplateValue,
  renderEndpoint,
  renderTemplateString,
  renderTemplateValue,
} from "../src/custom/template";
import type { FetchLike } from "../src/providers";
import { jsonResponse, recordingFetch, textResponse } from "./helpers";

const savedEnv = new Map<string, string | undefined>();

function setEnv(name: string, value: string): void {
  if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
  process.env[name] = value;
}

afterEach(() => {
  for (const [name, value] of savedEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnv.clear();
});

function signal(): AbortSignal {
  return new AbortController().signal;
}

describe("custom templates", () => {
  test("renders URL-encoded placeholders in endpoints and supports raw", () => {
    const vars = { url: "https://example.com/a b", query: "two words" };
    expect(
      renderTemplateString("https://api.test/search?url={url}&q={query}", vars, {
        allowed: ["url", "query"],
        label: "test",
        urlEncode: true,
      }),
    ).toBe("https://api.test/search?url=https%3A%2F%2Fexample.com%2Fa%20b&q=two%20words");
    expect(
      renderTemplateString("https://reader.test/{url:raw}", vars, {
        allowed: ["url", "query"],
        label: "test",
        urlEncode: true,
      }),
    ).toBe("https://reader.test/https://example.com/a b");
    expect(renderEndpoint("https://api.test/{query:raw}", vars, { allowed: ["url", "query"], label: "test" }).toString()).toBe(
      "https://api.test/two%20words",
    );
  });

  test("expands environment placeholders at render time and errors when missing", () => {
    setEnv("CUSTOM_TEST_TOKEN", "secret-value");
    expect(
      renderTemplateString("Bearer {env:CUSTOM_TEST_TOKEN}", {}, { allowed: [], label: "test" }),
    ).toBe("Bearer secret-value");
    expect(() =>
      renderTemplateString("Bearer {env:CUSTOM_TEST_MISSING}", {}, { allowed: [], label: "test" }),
    ).toThrow("environment variable CUSTOM_TEST_MISSING is not set");
  });

  test("preserves JSON types for exact placeholders and interpolates embedded ones", () => {
    const rendered = renderTemplateValue(
      {
        query: "{query}",
        limit: "{limit}",
        timeout: "{timeout}",
        nested: ["{limit}", "prefix {query}", 5],
        untouched: true,
      },
      { query: "hello", limit: 8, timeout: 30 },
      { allowed: ["query", "limit", "timeout"], label: "test" },
    );
    expect(rendered).toEqual({
      query: "hello",
      limit: 8,
      timeout: 30,
      nested: [8, "prefix hello", 5],
      untouched: true,
    });
  });

  test("validates templates and placeholders early", () => {
    expect(() => assertTemplateString("{nope}", ["url"], "body")).toThrow("unknown placeholder {nope}");
    expect(() => assertTemplateString("{env:}", ["url"], "body")).toThrow("invalid environment placeholder");
    expect(() => assertTemplateString("{url:weird}", ["url"], "body")).toThrow("unsupported placeholder modifier");
    expect(() => assertTemplateValue({ a: ["{url}", "{bad}"] }, ["url"], "body")).toThrow(/body\.a\[1\]/);
    expect(() => renderEndpoint("ftp://example.com", {}, { allowed: [], label: "test" })).toThrow(
      "endpoint must use http:// or https://",
    );
  });

  test("reads nested response paths", () => {
    const value = { data: { items: [{ title: "First" }, { title: "Second" }] } };
    expect(readPath(value, "data.items[1].title")).toBe("Second");
    expect(readPath(value, "data.items.0.title")).toBe("First");
    expect(readPath(value, "data.missing.value")).toBeUndefined();
    expect(readPath(value, "data.items.length")).toBeUndefined();
    expect(() => validatePath("", "path")).toThrow("non-empty response path");
  });
});

describe("custom fetch providers", () => {
  const fetchConfig = {
    name: "My Fetch",
    endpoint: "https://fetch.example.com/extract",
    headers: {
      Authorization: "Bearer {env:CUSTOM_FETCH_TOKEN}",
      "X-Format": "{format}",
    },
    body: {
      url: "{url}",
      format: "{format}",
      timeout: "{timeout}",
      timeoutMs: "{timeoutMs}",
    },
    response: {
      content: "data.markdown",
      contentType: "data.meta.contentType",
      title: "data.meta.title",
      finalUrl: "data.url",
    },
  };

  test("parses options, joins the default order first, and runs a POST fetch", async () => {
    setEnv("CUSTOM_FETCH_TOKEN", "fetch-secret");
    const config = parseConfig({
      custom: {
        fetch: {
          "my-fetch": fetchConfig,
        },
      },
    });
    expect(config.provider).toBe("auto");
    expect(config.order).toEqual(["my-fetch", ...DEFAULT_ORDER]);
    expect(Object.keys(config.customFetch)).toEqual(["my-fetch"]);

    let credentialLookups = 0;
    const mock = recordingFetch(() =>
      jsonResponse({
        data: {
          markdown: "# Custom content",
          url: "https://example.com/final",
          meta: { contentType: "text/x-markdown", title: "Custom title" },
        },
      }),
    );
    const result = await fetchWithProviders({
      input: { url: "https://example.com/page", format: "markdown", timeoutSeconds: 15 },
      config,
      resolveCredential: async () => {
        credentialLookups++;
        return undefined;
      },
      signal: signal(),
      fetch: mock.fetch,
    });
    expect(credentialLookups).toBe(0);
    expect(mock.calls[0]?.url).toBe("https://fetch.example.com/extract");
    expect(mock.calls[0]?.init?.method).toBe("POST");
    expect(mock.calls[0]?.init?.headers).toMatchObject({
      Authorization: "Bearer fetch-secret",
      "X-Format": "markdown",
      "content-type": "application/json",
    });
    expect(mock.calls[0]?.body).toEqual({
      url: "https://example.com/page",
      format: "markdown",
      timeout: 15,
      timeoutMs: 15000,
    });
    expect(result).toEqual({
      provider: "my-fetch",
      url: "https://example.com/page",
      content: "# Custom content",
      contentType: "text/x-markdown",
      title: "Custom title",
      finalUrl: "https://example.com/final",
      truncated: false,
    });
  });

  test("supports GET, query parameters, raw URL placement, and text responses", async () => {
    setEnv("CUSTOM_FETCH_TOKEN", "fetch-secret");
    const config = parseConfig({
      custom: {
        fetch: {
          "reader": {
            endpoint: "https://reader.example.com/{url:raw}",
            method: "GET",
            query: { url: "{url}", key: "{env:CUSTOM_FETCH_TOKEN}" },
            formats: ["text"],
            response: { type: "text" },
          },
        },
      },
    });
    const mock = recordingFetch(() => textResponse("plain body"));
    const result = await fetchWithProviders({
      input: { url: "https://example.com/a?b=1", format: "text", timeoutSeconds: 30 },
      config: parseConfig({
        provider: "reader",
        custom: {
          fetch: {
            "reader": {
              endpoint: "https://reader.example.com/{url:raw}",
              method: "GET",
              query: { url: "{url}", key: "{env:CUSTOM_FETCH_TOKEN}" },
              formats: ["text"],
              response: { type: "text" },
            },
          },
        },
      }),
      resolveCredential: async () => undefined,
      signal: signal(),
      fetch: mock.fetch,
    });
    expect(config.provider).toBe("auto");
    const url = new URL(mock.calls[0]?.url ?? "");
    expect(url.origin + url.pathname).toBe("https://reader.example.com/https://example.com/a");
    expect(url.searchParams.get("url")).toBe("https://example.com/a?b=1");
    expect(url.searchParams.get("key")).toBe("fetch-secret");
    expect(mock.calls[0]?.init?.method).toBe("GET");
    expect(mock.calls[0]?.body).toBeUndefined();
    expect(result.provider).toBe("reader");
    expect(result.content).toBe("plain body");
    expect(result.contentType).toBe("text/plain; charset=utf-8");
  });

  test("skips custom providers that do not support a format and honors explicit order", async () => {
    const custom = {
      endpoint: "https://fetch.example.com/text",
      formats: ["text"],
      response: { content: "text" },
    };
    const config = parseConfig({ custom: { fetch: { "text-only": custom } } });
    const mock = recordingFetch(() => jsonResponse({ success: true, data: { markdown: "from firecrawl" } }));
    const result = await fetchWithProviders({
      input: { url: "https://example.com", format: "markdown", timeoutSeconds: 30 },
      config,
      resolveCredential: async (id) => (id === "firecrawl" ? "fc-key" : undefined),
      signal: signal(),
      fetch: mock.fetch,
    });
    expect(mock.calls[0]?.url).toBe("https://api.firecrawl.dev/v2/scrape");
    expect(result.provider).toBe("firecrawl");

    const ordered = parseConfig({
      order: ["tavily"],
      custom: { fetch: { "text-only": custom } },
    });
    expect(ordered.order).toEqual(["tavily"]);
  });

  test("reports missing env vars and missing response paths", async () => {
    const missingEnv = parseConfig({
      provider: "my-fetch",
      custom: { fetch: { "my-fetch": { ...fetchConfig, headers: { "x-key": "{env:CUSTOM_FETCH_MISSING}" } } } },
    });
    const noFetch: FetchLike = async () => {
      throw new Error("fetch should not run");
    };
    await expect(
      fetchWithProviders({
        input: { url: "https://example.com", format: "markdown", timeoutSeconds: 30 },
        config: missingEnv,
        resolveCredential: async () => undefined,
        signal: signal(),
        fetch: noFetch,
      }),
    ).rejects.toThrow("environment variable CUSTOM_FETCH_MISSING is not set");

    setEnv("CUSTOM_FETCH_TOKEN", "fetch-secret");
    const missingPath = parseConfig({ provider: "my-fetch", custom: { fetch: { "my-fetch": fetchConfig } } });
    const mock = recordingFetch(() => jsonResponse({ data: { other: "value" } }));
    await expect(
      fetchWithProviders({
        input: { url: "https://example.com", format: "markdown", timeoutSeconds: 30 },
        config: missingPath,
        resolveCredential: async () => undefined,
        signal: signal(),
        fetch: mock.fetch,
      }),
    ).rejects.toThrow('My Fetch response path "data.markdown" did not resolve to a non-empty string');
  });

  test("validates custom fetch configuration", () => {
    expect(() => parseCustomFetchProvider("firecrawl", fetchConfig)).toThrow("reserved");
    expect(() => parseCustomFetchProvider("bad id", fetchConfig)).toThrow("invalid custom fetch provider id");
    expect(() => parseCustomFetchProvider("x", null)).toThrow("must be an object");
    expect(() => parseCustomFetchProvider("x", { ...fetchConfig, endpoint: "ftp://x" })).toThrow(
      "endpoint must start with http:// or https://",
    );
    expect(() => parseCustomFetchProvider("x", { ...fetchConfig, endpoint: "https://{nope}.test" })).toThrow(
      "unknown placeholder {nope}",
    );
    expect(() => parseCustomFetchProvider("x", { ...fetchConfig, method: "PUT" })).toThrow('must be "GET" or "POST"');
    expect(() => parseCustomFetchProvider("x", { ...fetchConfig, method: "GET" })).toThrow("body is not allowed");
    expect(() => parseCustomFetchProvider("x", { ...fetchConfig, formats: [] })).toThrow("non-empty array");
    expect(() => parseCustomFetchProvider("x", { ...fetchConfig, formats: ["pdf"] })).toThrow("formats entries");
    expect(() => parseCustomFetchProvider("x", { ...fetchConfig, headers: { a: 1 } })).toThrow("must be a string");
    expect(() => parseCustomFetchProvider("x", { ...fetchConfig, response: "data" })).toThrow("response must be an object");
    expect(() =>
      parseCustomFetchProvider("x", { ...fetchConfig, response: { type: "json" } }),
    ).toThrow("response.content must be a non-empty response path");
    expect(() =>
      parseCustomFetchProvider("x", { ...fetchConfig, response: { type: "xml" } }),
    ).toThrow('response.type must be "json" or "text"');
  });

  test("rejects unknown custom provider ids in provider and order options", () => {
    expect(() => parseConfig({ provider: "missing-provider" })).toThrow("invalid provider");
    expect(() => parseConfig({ order: ["exa", "missing-provider"] })).toThrow("invalid provider in order");
    expect(() => parseConfig({ custom: { other: {} } })).toThrow('unknown custom section "other"');
    expect(() => parseConfig({ custom: [] })).toThrow("must be an object");
  });
});

describe("custom search providers", () => {
  const searchConfig = {
    name: "My Search",
    endpoint: "https://search.example.com/find",
    headers: { "X-API-Key": "{env:CUSTOM_SEARCH_TOKEN}" },
    query: { q: "{query}", count: "{maxResults}" },
    maxResults: 2,
    timeout: 12,
    default: true,
    response: {
      results: "web.results",
      url: "href",
      title: "label",
      content: "snippet",
      published: "date",
    },
  };

  async function withFetch<T>(fetchImpl: FetchLike, run: () => Promise<T>): Promise<T> {
    const original = globalThis.fetch;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
      fetchImpl(input, init)) as unknown as typeof fetch;
    try {
      return await run();
    } finally {
      globalThis.fetch = original;
    }
  }

  test("parses config, performs a GET search, maps and limits results", async () => {
    setEnv("CUSTOM_SEARCH_TOKEN", "search-secret");
    const config = parseConfig({ custom: { search: { "my-search": searchConfig } } });
    expect(config.customSearch).toHaveLength(1);
    const provider = config.customSearch[0]!;
    expect(provider).toMatchObject({ id: "my-search", name: "My Search", default: true });

    const mock = recordingFetch(() =>
      jsonResponse({
        web: {
          results: [
            { href: "https://a.test", label: "A", snippet: "first", date: "2026-01-02T03:04:05Z" },
            { href: "https://missing-title.test", label: "", snippet: "second" },
            { label: "No URL" },
            { href: "https://third.test", label: "Third" },
          ],
        },
      }),
    );
    const results = await withFetch(mock.fetch, () => provider.execute({ query: "open code" }, { signal: signal() }));
    const url = new URL(mock.calls[0]?.url ?? "");
    expect(url.origin + url.pathname).toBe("https://search.example.com/find");
    expect(url.searchParams.get("q")).toBe("open code");
    expect(url.searchParams.get("count")).toBe("2");
    expect(mock.calls[0]?.init?.method).toBe("GET");
    expect(mock.calls[0]?.init?.headers).toMatchObject({ "X-API-Key": "search-secret" });
    expect(results).toEqual([
      {
        url: "https://a.test",
        title: "A",
        content: "first",
        time: { published: Date.parse("2026-01-02T03:04:05Z") },
      },
      {
        url: "https://missing-title.test",
        content: "second",
        time: {},
      },
    ]);
  });

  test("supports POST bodies with typed placeholders", async () => {
    const config = parseConfig({
      custom: {
        search: {
          "post-search": {
            endpoint: "https://search.example.com/query",
            method: "POST",
            headers: { "x-key": "token" },
            body: { query: "{query}", limit: "{maxResults}", timeout: "{timeout}", timeoutMs: "{timeoutMs}" },
            maxResults: 3,
            timeout: 20,
            response: { results: "hits", url: "link" },
          },
        },
      },
    });
    const provider = config.customSearch[0]!;
    const mock = recordingFetch(() =>
      jsonResponse({ hits: [{ link: "https://result.test", title: "Result", content: "Snippet" }] }),
    );
    const results = await withFetch(mock.fetch, () => provider.execute({ query: "hello" }, { signal: signal() }));
    expect(mock.calls[0]?.init?.method).toBe("POST");
    expect(mock.calls[0]?.body).toEqual({
      query: "hello",
      limit: 3,
      timeout: 20,
      timeoutMs: 20000,
    });
    expect(results).toEqual([
      { url: "https://result.test", title: "Result", content: "Snippet", time: {} },
    ]);
  });

  test("reports invalid results responses and HTTP errors", async () => {
    const provider = parseCustomSearchProvider("my-search", searchConfig);
    setEnv("CUSTOM_SEARCH_TOKEN", "search-secret");
    const invalidMock = recordingFetch(() => jsonResponse({ web: { results: "nope" } }));
    await expect(
      withFetch(invalidMock.fetch, () => provider.execute({ query: "x" }, { signal: signal() })),
    ).rejects.toThrow('My Search response path "web.results" did not resolve to an array');

    const errorMock = recordingFetch(() => jsonResponse({ error: "rate limited" }, 429));
    await expect(
      withFetch(errorMock.fetch, () => provider.execute({ query: "x" }, { signal: signal() })),
    ).rejects.toThrow("My Search returned HTTP 429: rate limited");
  });

  test("validates custom search configuration", () => {
    expect(() => parseCustomSearchProvider("exa", searchConfig)).toThrow("reserved");
    expect(() => parseCustomSearchProvider("bad id", searchConfig)).toThrow("invalid custom search provider id");
    expect(() => parseCustomSearchProvider("x", { ...searchConfig, endpoint: "https://x.test/{bad}" })).toThrow(
      "unknown placeholder {bad}",
    );
    expect(() => parseCustomSearchProvider("x", { ...searchConfig, method: "PATCH" })).toThrow('must be "GET" or "POST"');
    expect(() => parseCustomSearchProvider("x", { ...searchConfig, body: {} })).toThrow("body is not allowed");
    expect(() => parseCustomSearchProvider("x", { ...searchConfig, timeout: 0 })).toThrow("greater than 0");
    expect(() => parseCustomSearchProvider("x", { ...searchConfig, timeout: 121 })).toThrow("at most 120");
    expect(() => parseCustomSearchProvider("x", { ...searchConfig, maxResults: 0 })).toThrow("integer from 1 to 50");
    expect(() => parseCustomSearchProvider("x", { ...searchConfig, maxResults: 2.5 })).toThrow("integer from 1 to 50");
    expect(() => parseCustomSearchProvider("x", { ...searchConfig, default: "yes" })).toThrow("must be a boolean");
    expect(() => parseCustomSearchProvider("x", { ...searchConfig, response: {} })).toThrow(
      "response.url must be a non-empty response path",
    );
    expect(() =>
      parseConfig({
        custom: {
          search: {
            a: { ...searchConfig, default: true },
            b: { ...searchConfig, default: true },
          },
        },
      }),
    ).toThrow("at most one custom search provider can set default: true");
  });
});
