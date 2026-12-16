import { describe, expect, test } from "bun:test";
import { parseConfig } from "../src/config";
import type { ProviderID } from "../src/providers";
import type { FetchLike } from "../src/providers";
import {
  createWebFetchTool,
  parseToolInput,
  permissionSite,
  TOOL_DESCRIPTION,
  TOOL_NAME,
  type FallbackFetch,
  type PermissionRequest,
  type WebFetchContext,
} from "../src/tool";
import { jsonResponse, recordingFetch } from "./helpers";

function context(overrides: Partial<WebFetchContext> = {}): WebFetchContext {
  return {
    sessionID: "session-1",
    agent: "build",
    messageID: "message-1",
    id: "call-1",
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("parseToolInput", () => {
  test("applies defaults and strips the fragment", () => {
    expect(parseToolInput({ url: "https://example.com/page#section" })).toEqual({
      url: "https://example.com/page",
      format: "markdown",
      timeoutSeconds: 30,
    });
  });

  test("accepts all formats and fractional timeouts", () => {
    expect(parseToolInput({ url: "https://example.com", format: "text", timeout: 0.5 })).toEqual({
      url: "https://example.com",
      format: "text",
      timeoutSeconds: 0.5,
    });
    expect(parseToolInput({ url: "http://example.com", format: "html", timeout: 120 }).format).toBe("html");
  });

  test("rejects invalid URLs and unsupported schemes", () => {
    expect(() => parseToolInput({ url: "not a url" })).toThrow("Invalid URL");
    expect(() => parseToolInput({ url: "ftp://example.com/file" })).toThrow("URL must use http:// or https://");
    expect(() => parseToolInput({ url: "file:///etc/passwd" })).toThrow("URL must use http:// or https://");
    expect(() => parseToolInput({ url: "https://user:pass@example.com" })).toThrow("URL must not include credentials");
  });

  test("rejects invalid format and timeout", () => {
    expect(() => parseToolInput({ url: "https://example.com", format: "pdf" })).toThrow(/format must be one of/);
    for (const timeout of [0, -1, 120.1, Number.NaN, Number.POSITIVE_INFINITY, "30"]) {
      expect(() => parseToolInput({ url: "https://example.com", timeout })).toThrow(/timeout must be a number/);
    }
  });
});

describe("permissionSite", () => {
  test("matches OpenCode site rules", () => {
    expect(permissionSite("https://example.com/path?q=1")).toEqual(["https://example.com", "https://example.com/*"]);
    expect(permissionSite("https://example.com")).toEqual(["https://example.com", "https://example.com/*"]);
    expect(permissionSite("https://user@evil.com/path")).toEqual(["https://user@evil.com/path"]);
    expect(permissionSite("https://*")).toEqual([]);
  });
});

describe("createWebFetchTool", () => {
  function setup(
    options: {
      configured?: readonly string[];
      config?: Parameters<typeof parseConfig>[0];
      assertPermission?: (input: PermissionRequest) => Promise<void>;
      fallback?: FallbackFetch;
      fetch?: FetchLike;
    } = {},
  ) {
    const configured = options.configured ?? ["firecrawl", "tavily"];
    const permissions: PermissionRequest[] = [];
    const mock = recordingFetch(() =>
      jsonResponse({ success: true, data: { markdown: "cloud content", metadata: { title: "Cloud" } } }),
    );
    const tool = createWebFetchTool({
      config: parseConfig(options.config ?? {}),
      resolveCredential: async (id) => (configured.includes(id) ? `key-${id}` : undefined),
      assertPermission: async (input) => {
        permissions.push(input);
        if (options.assertPermission) await options.assertPermission(input);
      },
      fallback: options.fallback,
      fetch: options.fetch ?? mock.fetch,
    });
    return { tool, permissions, mock };
  }

  test("registers under the built-in name with compatible schemas", () => {
    const { tool } = setup();
    expect(tool.name).toBe(TOOL_NAME);
    expect(tool.description).toBe(TOOL_DESCRIPTION);
    expect(tool.options).toEqual({ codemode: false });
    expect(tool.input.required).toEqual(["url"]);
    expect(tool.output.required).toEqual(["contentType", "output"]);
  });

  test("checks permission and returns a built-in compatible result", async () => {
    const { tool, permissions, mock } = setup();
    const result = await tool.execute({ url: "https://example.com/page#part", format: "markdown", timeout: 15 }, context());
    expect(permissions).toHaveLength(1);
    expect(permissions[0]).toEqual({
      sessionID: "session-1",
      agent: "build",
      source: { type: "tool", messageID: "message-1", id: "call-1" },
      action: "webfetch",
      resources: ["https://example.com/page"],
      save: ["https://example.com", "https://example.com/*"],
      metadata: { url: "https://example.com/page", format: "markdown", timeout: 15 },
    });
    expect(result).toEqual({
      output: { contentType: "text/markdown; charset=utf-8", output: "cloud content" },
      content: "cloud content",
      metadata: {
        contentType: "text/markdown; charset=utf-8",
        provider: "firecrawl",
        url: "https://example.com/page",
        title: "Cloud",
      },
    });
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.body).toMatchObject({ url: "https://example.com/page", formats: ["markdown"], timeout: 15000 });
  });

  test("does not call a provider or fallback when permission is denied", async () => {
    let fallbackCalls = 0;
    const { tool, mock } = setup({
      assertPermission: async () => {
        throw new Error("Permission denied");
      },
      fallback: async () => {
        fallbackCalls++;
        return {};
      },
    });
    await expect(tool.execute({ url: "https://example.com" }, context())).rejects.toThrow("Permission denied");
    expect(mock.calls).toHaveLength(0);
    expect(fallbackCalls).toBe(0);
  });

  test("returns a wrapped error before checking permission when input is invalid", async () => {
    const { tool, permissions, mock } = setup();
    await expect(tool.execute({ url: "ftp://example.com" }, context())).rejects.toThrow(
      "Unable to fetch ftp://example.com: URL must use http:// or https://",
    );
    expect(permissions).toHaveLength(0);
    expect(mock.calls).toHaveLength(0);
  });

  test("wraps provider failures with the URL when no fallback is available", async () => {
    const { tool } = setup({ configured: [] });
    await expect(tool.execute({ url: "https://example.com" }, context())).rejects.toThrow(
      /^Unable to fetch https:\/\/example\.com: No configured cloud fetch provider/,
    );
  });

  test("falls back to the built-in fetch after all cloud providers fail", async () => {
    const ctx = context();
    const fallbackCalls: Array<{ input: unknown; context: WebFetchContext }> = [];
    const failedFetch: FetchLike = async () => jsonResponse({ success: false, error: "quota exhausted" }, 402);
    const { tool, permissions } = setup({
      config: { provider: "firecrawl" },
      fetch: failedFetch,
      fallback: async (input, fallbackContext) => {
        fallbackCalls.push({ input, context: fallbackContext });
        return {
          output: { contentType: "text/html; charset=utf-8", output: "<h1>Built-in</h1>" },
          content: "<h1>Built-in</h1>",
          metadata: { contentType: "text/html; charset=utf-8" },
        };
      },
    });
    const result = await tool.execute(
      { url: "https://example.com/page#part", format: "markdown", timeout: 15 },
      ctx,
    );
    expect(permissions).toHaveLength(1);
    expect(fallbackCalls).toEqual([
      { input: { url: "https://example.com/page", format: "markdown", timeout: 15 }, context: ctx },
    ]);
    expect(result).toEqual({
      output: { contentType: "text/html; charset=utf-8", output: "<h1>Built-in</h1>" },
      content: "<h1>Built-in</h1>",
      metadata: {
        contentType: "text/html; charset=utf-8",
        provider: "opencode",
        fallback: true,
        fallbackReason: "Firecrawl returned HTTP 402: quota exhausted",
      },
    });
  });

  test("falls back without a cloud permission check when no cloud provider can serve the request", async () => {
    let fallbackCalls = 0;
    const { tool, permissions, mock } = setup({
      configured: [],
      fallback: async () => {
        fallbackCalls++;
        return {
          output: { contentType: "text/markdown; charset=utf-8", output: "local content" },
          content: "local content",
          metadata: { contentType: "text/markdown; charset=utf-8" },
        };
      },
    });
    const result = (await tool.execute({ url: "https://example.com" }, context())) as {
      metadata: Record<string, unknown>;
    };
    expect(fallbackCalls).toBe(1);
    expect(permissions).toHaveLength(0);
    expect(mock.calls).toHaveLength(0);
    expect(result.metadata.provider).toBe("opencode");
    expect(result.metadata.fallback).toBe(true);
    expect(String(result.metadata.fallbackReason)).toContain("No configured cloud fetch provider");
  });

  test("does not fall back after caller cancellation", async () => {
    const controller = new AbortController();
    let fallbackCalls = 0;
    const cancelledFetch: FetchLike = async (_input, init) => {
      controller.abort();
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return jsonResponse({});
    };
    const { tool } = setup({
      config: { provider: "firecrawl" },
      fetch: cancelledFetch,
      fallback: async () => {
        fallbackCalls++;
        return {};
      },
    });
    await expect(
      tool.execute({ url: "https://example.com" }, context({ signal: controller.signal })),
    ).rejects.toThrow("Unable to fetch https://example.com: Fetch cancelled");
    expect(fallbackCalls).toBe(0);
  });

  test("reports both cloud and default fetch failures", async () => {
    const { tool } = setup({
      configured: [],
      fallback: async () => {
        throw new Error("local network offline");
      },
    });
    await expect(tool.execute({ url: "https://example.com" }, context())).rejects.toThrow(
      /Unable to fetch https:\/\/example\.com: No configured cloud fetch provider.*; default fetch failed: local network offline/,
    );
  });

  test("does not call the fallback when cloud fetch succeeds", async () => {
    let fallbackCalls = 0;
    const { tool } = setup({
      fallback: async () => {
        fallbackCalls++;
        return {};
      },
    });
    await tool.execute({ url: "https://example.com" }, context());
    expect(fallbackCalls).toBe(0);
  });

  test("flags truncated results in metadata", async () => {
    const mock = recordingFetch(() =>
      jsonResponse({ success: true, data: { markdown: "0123456789" } }),
    );
    const tool = createWebFetchTool({
      config: parseConfig({}),
      resolveCredential: async () => "key",
      assertPermission: async () => {},
      fetch: mock.fetch,
      maxContentBytes: 4,
    });
    const result = (await tool.execute({ url: "https://example.com" }, context())) as {
      output: { contentType: string; output: string };
      content: string;
      metadata: Record<string, unknown>;
    };
    expect(result.content).toBe("0123");
    expect(result.metadata.truncated).toBe(true);
  });
});
