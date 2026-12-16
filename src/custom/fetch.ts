import { isRecord, parseJsonText, sendHttp } from "../providers/http";
import { FORMATS, type FetchFormat, type ProviderDefinition } from "../providers/types";
import { readOptionalString, readPath, validatePath } from "./path";
import {
  appendQuery,
  assertCustomId,
  optionalString,
  parseHeaders,
  parseMethod,
  parseQuery,
  renderHeaders,
  requiredString,
} from "./shared";
import {
  assertTemplateString,
  assertTemplateValue,
  renderEndpoint,
  renderTemplateValue,
  type TemplateVariables,
} from "./template";

const FETCH_VARIABLES = ["url", "format", "timeout", "timeoutMs"] as const;

interface CustomFetchResponse {
  type: "json" | "text";
  content?: string;
  contentType?: string;
  title?: string;
  finalUrl?: string;
}

interface ParsedCustomFetch {
  name: string;
  endpoint: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  query: Record<string, string> | undefined;
  body: unknown;
  formats: FetchFormat[];
  response: CustomFetchResponse;
}

export const RESERVED_FETCH_IDS = new Set(["firecrawl", "tavily", "tinyfish", "parallel", "exa"]);

export function parseCustomFetchProvider(id: string, raw: unknown): ProviderDefinition {
  assertCustomId(id, "fetch");
  if (RESERVED_FETCH_IDS.has(id)) {
    throw new Error(`opencode-web-providers: custom fetch provider id "${id}" is reserved for a built-in provider`);
  }
  const label = `custom.fetch.${id}`;
  if (!isRecord(raw)) throw new Error(`opencode-web-providers: ${label} must be an object`);
  const config = parseConfig(raw, label);
  return createProvider(id, config);
}

function parseConfig(raw: Record<string, unknown>, label: string): ParsedCustomFetch {
  const name = optionalString(raw.name, `${label}.name`) ?? label.split(".").at(-1) ?? label;
  const endpoint = requiredString(raw.endpoint, `${label}.endpoint`).trim();
  assertTemplateString(endpoint, FETCH_VARIABLES, `${label}.endpoint`);
  if (!/^https?:\/\//i.test(endpoint) && !endpoint.includes("{")) {
    throw new Error(`opencode-web-providers: ${label}.endpoint must start with http:// or https://`);
  }
  const method = parseMethod(raw.method, "POST", label);
  const headers = parseHeaders(raw.headers, FETCH_VARIABLES, label);
  const query = parseQuery(raw.query, FETCH_VARIABLES, label);
  if (raw.body !== undefined) {
    if (method === "GET") throw new Error(`opencode-web-providers: ${label}.body is not allowed when method is GET`);
    assertTemplateValue(raw.body, FETCH_VARIABLES, `${label}.body`);
  }
  const formats = parseFormats(raw.formats, label);
  const response = parseResponse(raw.response, label);
  return { name, endpoint, method, headers, query, body: raw.body, formats, response };
}

function parseFormats(value: unknown, label: string): FetchFormat[] {
  if (value === undefined) return ["markdown"];
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`opencode-web-providers: ${label}.formats must be a non-empty array of: ${FORMATS.join(", ")}`);
  }
  const formats: FetchFormat[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !(FORMATS as readonly string[]).includes(item)) {
      throw new Error(`opencode-web-providers: ${label}.formats entries must be one of: ${FORMATS.join(", ")}`);
    }
    if (!formats.includes(item as FetchFormat)) formats.push(item as FetchFormat);
  }
  return formats;
}

function parseResponse(value: unknown, label: string): CustomFetchResponse {
  if (!isRecord(value)) throw new Error(`opencode-web-providers: ${label}.response must be an object`);
  const type = value.type ?? "json";
  if (type !== "json" && type !== "text") {
    throw new Error(`opencode-web-providers: ${label}.response.type must be "json" or "text"`);
  }
  if (type === "text") return { type };
  const content = validatePath(value.content, `opencode-web-providers: ${label}.response.content`);
  const contentType = value.contentType === undefined ? undefined : validatePath(value.contentType, `opencode-web-providers: ${label}.response.contentType`);
  const title = value.title === undefined ? undefined : validatePath(value.title, `opencode-web-providers: ${label}.response.title`);
  const finalUrl = value.finalUrl === undefined ? undefined : validatePath(value.finalUrl, `opencode-web-providers: ${label}.response.finalUrl`);
  return { type, content, contentType, title, finalUrl };
}

function createProvider(id: string, config: ParsedCustomFetch): ProviderDefinition {
  return {
    id,
    name: config.name,
    requiresKey: false,
    formats: config.formats,
    async fetch({ url, format, timeoutSeconds, signal, fetch }) {
      const variables: TemplateVariables = {
        url,
        format,
        timeout: timeoutSeconds,
        timeoutMs: Math.max(1, Math.round(timeoutSeconds * 1000)),
      };
      const templateOptions = { allowed: FETCH_VARIABLES, label: config.name };
      const target = renderEndpoint(config.endpoint, variables, templateOptions);
      appendQuery(target, config.query, variables, config.name, FETCH_VARIABLES);
      const headers = renderHeaders(config.headers, variables, config.name, FETCH_VARIABLES);
      const body =
        config.body === undefined
          ? undefined
          : JSON.stringify(renderTemplateValue(config.body, variables, templateOptions));
      const response = await sendHttp({
        provider: config.name,
        url: target.toString(),
        method: config.method,
        headers,
        ...(body === undefined ? {} : { body }),
        signal,
        timeoutSeconds,
        fetch,
      });
      if (config.response.type === "text") {
        if (!response.text.trim()) throw new Error(`${config.name} returned an empty response`);
        return { content: response.text, contentType: defaultContentType(format) };
      }
      const data = parseJsonText(response.text, config.name);
      const content = readPath(data, config.response.content ?? "");
      if (typeof content !== "string" || content.length === 0) {
        throw new Error(`${config.name} response path "${config.response.content}" did not resolve to a non-empty string`);
      }
      return {
        content,
        contentType: readOptionalString(data, config.response.contentType) ?? defaultContentType(format),
        title: readOptionalString(data, config.response.title),
        finalUrl: readOptionalString(data, config.response.finalUrl),
      };
    },
  };
}

function defaultContentType(format: FetchFormat): string {
  if (format === "html") return "text/html; charset=utf-8";
  if (format === "text") return "text/plain; charset=utf-8";
  return "text/markdown; charset=utf-8";
}
