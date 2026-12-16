import { afterEach, describe, expect, test } from "bun:test";
import type { Plugin } from "@opencode/plugin";
import { createCredentialResolver, readEnvCredential } from "../src/credentials";

const originalExa = process.env.EXA_API_KEY;

afterEach(() => {
  if (originalExa === undefined) delete process.env.EXA_API_KEY;
  else process.env.EXA_API_KEY = originalExa;
});

function contextWithIntegration(integration: unknown): Pick<Plugin.Context, "integration"> {
  return { integration } as unknown as Pick<Plugin.Context, "integration">;
}

describe("createCredentialResolver", () => {
  test("prefers the active OpenCode integration credential", async () => {
    process.env.EXA_API_KEY = "env-key";
    const integration = {
      connection: {
        active: async () => ({ id: "conn", type: "credential" }),
        resolve: async () => ({ type: "key", key: "connect-key" }),
      },
    };
    const resolve = createCredentialResolver(contextWithIntegration(integration));
    expect(await resolve("exa")).toBe("connect-key");
  });

  test("falls back to the provider environment variable when no connection is active", async () => {
    process.env.EXA_API_KEY = "env-key";
    const integration = {
      connection: {
        active: async () => undefined,
        resolve: async () => undefined,
      },
    };
    const resolve = createCredentialResolver(contextWithIntegration(integration));
    expect(await resolve("exa")).toBe("env-key");
  });

  test("falls back to environment when resolution fails or returns a non-key credential", async () => {
    process.env.EXA_API_KEY = "env-key";
    const failing = {
      connection: {
        active: async () => ({ id: "conn", type: "credential" }),
        resolve: async () => {
          throw new Error("broken credential");
        },
      },
    };
    expect(await createCredentialResolver(contextWithIntegration(failing))("exa")).toBe("env-key");

    const oauth = {
      connection: {
        active: async () => ({ id: "conn", type: "credential" }),
        resolve: async () => ({ type: "oauth", access: "token" }),
      },
    };
    expect(await createCredentialResolver(contextWithIntegration(oauth))("exa")).toBe("env-key");
  });

  test("returns undefined when no key is available", async () => {
    delete process.env.EXA_API_KEY;
    const integration = {
      connection: {
        active: async () => undefined,
        resolve: async () => undefined,
      },
    };
    expect(await createCredentialResolver(contextWithIntegration(integration))("exa")).toBeUndefined();
    expect(readEnvCredential("exa")).toBeUndefined();
  });
});
