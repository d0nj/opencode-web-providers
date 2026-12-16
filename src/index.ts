import { Plugin } from "@opencode/plugin";
import { parseConfig } from "./config";
import { createCredentialResolver } from "./credentials";
import { PROVIDER_LIST } from "./providers";
import { createWebFetchTool, type FallbackFetchResult, type PermissionRequest } from "./tool";

export const PLUGIN_ID = "opencode-web-providers";

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    const config = parseConfig(ctx.options);

    await ctx.integration.transform((editor) => {
      for (const provider of PROVIDER_LIST) {
        const integration = editor.get(provider.id);
        if (!integration) {
          editor.update(provider.id, (item) => {
            item.name = provider.name;
          });
          editor.method.update({ integrationID: provider.id, method: { type: "key" } });
          if (provider.env) {
            editor.method.update({ integrationID: provider.id, method: { type: "env", names: [provider.env] } });
          }
          continue;
        }
        const methods = editor.method.list(provider.id);
        if (!methods.some((method) => method.type === "key")) {
          editor.method.update({ integrationID: provider.id, method: { type: "key" } });
        }
        if (provider.env && !methods.some((method) => method.type === "env")) {
          editor.method.update({ integrationID: provider.id, method: { type: "env", names: [provider.env] } });
        }
      }
    });

    const resolveCredential = createCredentialResolver(ctx);

    await ctx.tool.transform((editor) => {
      const builtin = editor.get("webfetch");
      editor.remove("webfetch");
      const tool = createWebFetchTool({
        config,
        resolveCredential,
        assertPermission: (request: PermissionRequest) => ctx.permission.assert(request),
        fallback: builtin
          ? async (input, context) =>
              (await builtin.execute(
                input,
                context as Parameters<typeof builtin.execute>[1],
              )) as FallbackFetchResult
          : undefined,
      });
      editor.add(tool);
    });

    if (config.customSearch.length > 0) {
      await ctx.websearch.transform((editor) => {
        for (const provider of config.customSearch) {
          editor.add({
            id: provider.id,
            name: provider.name,
            execute: (input, context) => provider.execute(input, context),
          });
        }
        const defaultProvider = config.customSearch.find((provider) => provider.default);
        if (defaultProvider) editor.default.set(defaultProvider.id);
      });
    }
  },
});
