import { isRecord } from "../providers/http";
import { assertTemplateString, renderTemplateString, type TemplateVariables } from "./template";

const CUSTOM_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function assertCustomId(id: string, kind: string): void {
  if (!CUSTOM_ID.test(id)) {
    throw new Error(`opencode-web-providers: invalid custom ${kind} provider id ${JSON.stringify(id)}. Use letters, digits, ".", "_" or "-".`);
  }
}

export function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`opencode-web-providers: ${label} must be a non-empty string`);
  }
  return value;
}

export function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  return requiredString(value, label);
}

export function parseMethod(value: unknown, defaultValue: "GET" | "POST", label: string): "GET" | "POST" {
  if (value === undefined) return defaultValue;
  if (typeof value !== "string") throw new Error(`opencode-web-providers: ${label}.method must be "GET" or "POST"`);
  const method = value.toUpperCase();
  if (method !== "GET" && method !== "POST") throw new Error(`opencode-web-providers: ${label}.method must be "GET" or "POST"`);
  return method;
}

export function parseHeaders(value: unknown, variables: readonly string[], label: string): Record<string, string> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error(`opencode-web-providers: ${label}.headers must be an object of strings`);
  const headers: Record<string, string> = {};
  for (const [name, headerValue] of Object.entries(value)) {
    if (typeof headerValue !== "string") throw new Error(`opencode-web-providers: ${label}.headers.${name} must be a string`);
    assertTemplateString(headerValue, variables, `${label}.headers.${name}`);
    headers[name] = headerValue;
  }
  return headers;
}

export function parseQuery(value: unknown, variables: readonly string[], label: string): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error(`opencode-web-providers: ${label}.query must be an object`);
  const query: Record<string, string> = {};
  for (const [name, rawValue] of Object.entries(value)) {
    if (typeof rawValue !== "string" && typeof rawValue !== "number" && typeof rawValue !== "boolean") {
      throw new Error(`opencode-web-providers: ${label}.query.${name} must be a string, number, or boolean`);
    }
    if (typeof rawValue === "string") assertTemplateString(rawValue, variables, `${label}.query.${name}`);
    query[name] = String(rawValue);
  }
  return query;
}

export function appendQuery(
  url: URL,
  query: Record<string, string> | undefined,
  variables: TemplateVariables,
  label: string,
  allowedVariables: readonly string[],
): void {
  if (!query) return;
  for (const [name, template] of Object.entries(query)) {
    url.searchParams.set(name, renderTemplateString(template, variables, { allowed: allowedVariables, label }));
  }
}

export function renderHeaders(
  headers: Record<string, string>,
  variables: TemplateVariables,
  label: string,
  allowedVariables: readonly string[],
): Record<string, string> {
  const rendered: Record<string, string> = {};
  for (const [name, template] of Object.entries(headers)) {
    rendered[name] = renderTemplateString(template, variables, { allowed: allowedVariables, label });
  }
  return rendered;
}
