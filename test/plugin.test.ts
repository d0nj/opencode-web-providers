import { describe, expect, test } from "bun:test";
import type { Plugin } from "@opencode/plugin";
import plugin, { PLUGIN_ID } from "../src/index";
import { PROVIDER_IDS, PROVIDERS } from "../src/providers";
import { TOOL_DESCRIPTION } from "../src/tool";

interface FakeMethod {
  type: string;
  id?: string;
  names?: string[];
}

interface FakeIntegration {
  id: string;
  name: string;
  methods: FakeMethod[];
}

async function runSetup(options: Record<string, unknown> = {}) {
  const integrationTransforms: Array<(editor: unknown) => void> = [];
  const toolTransforms: Array<(editor: unknown) => void> = [];
  const websearchTransforms: Array<(editor: unknown) => void> = [];
  const context = {
    options,
    integration: {
      transform: async (callback: (editor: unknown) => void) => {
        integrationTransforms.push(callback);
      },
      connection: {
        active: async () => undefined,
        resolve: async () => undefined,
      },
    },
    permission: {
      assert: async () => {},
    },
    tool: {
      transform: async (callback: (editor: unknown) => void) => {
        toolTransforms.push(callback);
      },
    },
    websearch: {
      transform: async (callback: (editor: unknown) => void) => {
        websearchTransforms.push(callback);
      },
    },
  } as unknown as Plugin.Context;
  await plugin.setup(context);
  return { integrationTransforms, toolTransforms, websearchTransforms };
}

describe("plugin setup", () => {
  test("has a stable plugin id", () => {
    expect(plugin.id).toBe(PLUGIN_ID);
  });

  test("registers integrations for all providers when missing", async () => {
    const { integrationTransforms } = await runSetup();
    expect(integrationTransforms).toHaveLength(1);
    const entries = new Map<string, FakeIntegration>();
    integrationTransforms[0]?.({
      get: (id: string) => entries.get(id),
      list: () => Array.from(entries.values()),
      update: (id: string, update: (item: FakeIntegration) => void) => {
        const entry = entries.get(id) ?? { id, name: id, methods: [] };
        entries.set(id, entry);
        update(entry);
      },
      method: {
        list: (id: string) => entries.get(id)?.methods ?? [],
        update: (registration: { integrationID: string; method: FakeMethod }) => {
          const entry = entries.get(registration.integrationID);
          if (!entry) throw new Error("missing integration");
          entry.methods.push(registration.method);
        },
      },
    });
    for (const id of PROVIDER_IDS) {
      const entry = entries.get(id);
      expect(entry?.name).toBe(PROVIDERS[id].name);
      expect(entry?.methods).toContainEqual({ type: "key" });
      expect(entry?.methods).toContainEqual({ type: "env", names: [PROVIDERS[id].env as string] });
    }
  });

  test("does not overwrite existing integration methods", async () => {
    const existing: FakeIntegration[] = [
      { id: "exa", name: "Exa", methods: [{ type: "key" }, { type: "env", names: ["EXA_API_KEY"] }] },
    ];
    const { integrationTransforms } = await runSetup();
    const updated: string[] = [];
    const methodUpdates: Array<{ integrationID: string; method: FakeMethod }> = [];
    integrationTransforms[0]?.({
      get: (id: string) => existing.find((entry) => entry.id === id),
      list: () => existing,
      update: (id: string) => {
        updated.push(id);
      },
      method: {
        list: (id: string) => existing.find((entry) => entry.id === id)?.methods ?? [],
        update: (registration: { integrationID: string; method: FakeMethod }) => {
          methodUpdates.push(registration);
        },
      },
    });
    expect(updated).not.toContain("exa");
    expect(methodUpdates.some((registration) => registration.integrationID === "exa")).toBe(false);
    expect(updated).toContain("firecrawl");
  });

  test("replaces the built-in webfetch tool", async () => {
    const { toolTransforms } = await runSetup();
    expect(toolTransforms).toHaveLength(1);
    const builtin = { name: "webfetch", description: "built-in", execute: async () => ({}) };
    const tools = new Map<string, Record<string, unknown>>([["webfetch", builtin]]);
    const events: string[] = [];
    toolTransforms[0]?.({
      list: () => Array.from(tools.values()),
      get: (id: string) => tools.get(id),
      remove: (id: string) => {
        events.push(`remove:${id}`);
        tools.delete(id);
      },
      add: (tool: Record<string, unknown>) => {
        events.push(`add:${String(tool.name)}`);
        tools.set(String(tool.name), tool);
      },
    });
    expect(events).toEqual(["remove:webfetch", "add:webfetch"]);
    expect(tools.get("webfetch")?.description).toBe(TOOL_DESCRIPTION);
    expect(tools.get("webfetch")?.options).toEqual({ codemode: false });
  });

  test("falls back to the captured built-in webfetch when cloud fetch cannot run", async () => {
    const { toolTransforms } = await runSetup({ provider: "exa" });
    const calls: Array<{ input: unknown; context: unknown }> = [];
    const builtinResult = {
      output: { contentType: "text/html; charset=utf-8", output: "<h1>Builtin</h1>" },
      content: "<h1>Builtin</h1>",
      metadata: { contentType: "text/html; charset=utf-8" },
    };
    const builtin = {
      name: "webfetch",
      description: "built-in",
      execute: async (input: unknown, context: unknown) => {
        calls.push({ input, context });
        return builtinResult;
      },
    };
    const tools = new Map<string, Record<string, unknown>>([["webfetch", builtin]]);
    toolTransforms[0]?.({
      list: () => Array.from(tools.values()),
      get: (id: string) => tools.get(id),
      remove: (id: string) => {
        tools.delete(id);
      },
      add: (tool: Record<string, unknown>) => {
        tools.set(String(tool.name), tool);
      },
    });
    const replacement = tools.get("webfetch") as {
      execute: (input: unknown, context: unknown) => Promise<{
        output: { contentType: string; output: string };
        content: string;
        metadata: Record<string, unknown>;
      }>;
    };
    const ctx = {
      sessionID: "session-1",
      agent: "build",
      messageID: "message-1",
      id: "call-1",
      signal: new AbortController().signal,
    };
    const result = await replacement.execute({ url: "https://example.com", format: "html" }, ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input).toEqual({ url: "https://example.com", format: "html", timeout: 30 });
    expect(calls[0]?.context).toBe(ctx);
    expect(result.content).toBe("<h1>Builtin</h1>");
    expect(result.metadata).toMatchObject({
      contentType: "text/html; charset=utf-8",
      provider: "opencode",
      fallback: true,
    });
    expect(String(result.metadata.fallbackReason)).toContain('does not support format "html"');
  });

  test("does not touch websearch when no custom search providers are configured", async () => {
    const { websearchTransforms } = await runSetup();
    expect(websearchTransforms).toHaveLength(0);
  });

  test("registers custom search providers and selects the configured default", async () => {
    const { websearchTransforms } = await runSetup({
      custom: {
        search: {
          "my-search": {
            name: "My Search",
            endpoint: "https://search.example.com/find",
            method: "GET",
            response: { results: "results", url: "url" },
            default: true,
          },
        },
      },
    });
    expect(websearchTransforms).toHaveLength(1);
    const added: Array<{ id: string; name: string; execute: unknown }> = [];
    const defaults: string[] = [];
    websearchTransforms[0]?.({
      add: (provider: { id: string; name: string; execute: unknown }) => {
        added.push(provider);
      },
      default: {
        get: () => undefined,
        set: (id: string) => {
          defaults.push(id);
        },
      },
    });
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ id: "my-search", name: "My Search" });
    expect(typeof added[0]?.execute).toBe("function");
    expect(defaults).toEqual(["my-search"]);
  });

  test("rejects invalid plugin options during setup", async () => {
    await expect(runSetup({ provider: "nope" })).rejects.toThrow(/invalid provider/);
  });
});
