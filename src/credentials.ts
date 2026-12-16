import type { Plugin } from "@opencode/plugin";
import { PROVIDERS, type ProviderDefinition } from "./providers";

export type CredentialResolver = (providerID: string) => Promise<string | undefined>;

export function createCredentialResolver(ctx: Pick<Plugin.Context, "integration">): CredentialResolver {
  return async (providerID) => {
    try {
      const connection = await ctx.integration.connection.active(providerID);
      if (connection) {
        const credential = await ctx.integration.connection.resolve(connection);
        if (credential?.type === "key" && credential.key.trim()) return credential.key.trim();
      }
    } catch {
      return readEnvCredential(providerID);
    }
    return readEnvCredential(providerID);
  };
}

export function readEnvCredential(providerID: string): string | undefined {
  const provider = (PROVIDERS as Readonly<Record<string, ProviderDefinition | undefined>>)[providerID];
  const env = provider?.env;
  if (!env) return undefined;
  const key = process.env[env]?.trim();
  return key ? key : undefined;
}
