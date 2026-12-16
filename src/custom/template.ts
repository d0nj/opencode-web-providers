export type TemplatePrimitive = string | number | boolean;
export type TemplateVariables = Record<string, TemplatePrimitive | undefined>;

const PLACEHOLDER_SOURCE = "\\{([A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z0-9_]*)?)\\}";
const PLACEHOLDER = new RegExp(PLACEHOLDER_SOURCE, "g");
const SINGLE_PLACEHOLDER = new RegExp("^" + PLACEHOLDER_SOURCE + "$");
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

interface TemplateOptions {
  allowed: readonly string[];
  label: string;
  urlEncode?: boolean;
}

interface ParsedPlaceholder {
  kind: "env" | "variable";
  name: string;
  raw: boolean;
}

export function assertTemplateString(template: string, allowed: readonly string[], label: string): void {
  for (const match of template.matchAll(PLACEHOLDER)) {
    parsePlaceholder(match[1] ?? "", allowed, label);
  }
}

export function assertTemplateValue(value: unknown, allowed: readonly string[], label: string): void {
  if (typeof value === "string") {
    assertTemplateString(value, allowed, label);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertTemplateValue(item, allowed, `${label}[${index}]`));
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) assertTemplateValue(item, allowed, `${label}.${key}`);
  }
}

export function renderTemplateString(template: string, variables: TemplateVariables, options: TemplateOptions): string {
  return template.replace(PLACEHOLDER, (_match, token: string) => {
    const placeholder = parsePlaceholder(token, options.allowed, options.label);
    const value = resolvePlaceholder(placeholder, variables, options);
    return String(value);
  });
}

export function renderTemplateValue(value: unknown, variables: TemplateVariables, options: TemplateOptions): unknown {
  if (typeof value === "string") {
    const match = SINGLE_PLACEHOLDER.exec(value);
    if (match && match[0] === value) {
      const placeholder = parsePlaceholder(match[1] ?? "", options.allowed, options.label);
      return resolvePlaceholder(placeholder, variables, options);
    }
    return renderTemplateString(value, variables, options);
  }
  if (Array.isArray(value)) return value.map((item) => renderTemplateValue(item, variables, options));
  if (typeof value === "object" && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) result[key] = renderTemplateValue(item, variables, options);
    return result;
  }
  return value;
}

export function renderEndpoint(template: string, variables: TemplateVariables, options: Omit<TemplateOptions, "urlEncode">): URL {
  const rendered = renderTemplateString(template, variables, { ...options, urlEncode: true });
  let url: URL;
  try {
    url = new URL(rendered);
  } catch {
    throw new Error(`${options.label}: endpoint did not resolve to a valid URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${options.label}: endpoint must use http:// or https://`);
  }
  return url;
}

function parsePlaceholder(token: string, allowed: readonly string[], label: string): ParsedPlaceholder {
  const separator = token.indexOf(":");
  const name = separator === -1 ? token : token.slice(0, separator);
  const modifier = separator === -1 ? undefined : token.slice(separator + 1);
  if (name === "env") {
    if (!modifier || !ENV_NAME.test(modifier)) {
      throw new Error(`${label}: invalid environment placeholder {${token}}`);
    }
    return { kind: "env", name: modifier, raw: true };
  }
  if (!allowed.includes(name)) {
    throw new Error(`${label}: unknown placeholder {${token}}. Allowed placeholders: ${allowed.join(", ")}, env:NAME`);
  }
  if (modifier !== undefined && modifier !== "raw") {
    throw new Error(`${label}: unsupported placeholder modifier in {${token}}`);
  }
  return { kind: "variable", name, raw: modifier === "raw" };
}

function resolvePlaceholder(
  placeholder: ParsedPlaceholder,
  variables: TemplateVariables,
  options: TemplateOptions,
): TemplatePrimitive {
  if (placeholder.kind === "env") {
    const value = process.env[placeholder.name];
    if (value === undefined || value === "") {
      throw new Error(`${options.label}: environment variable ${placeholder.name} is not set`);
    }
    return value;
  }
  const value = variables[placeholder.name];
  if (value === undefined) throw new Error(`${options.label}: placeholder {${placeholder.name}} has no value`);
  if (options.urlEncode && !placeholder.raw && (placeholder.name === "url" || placeholder.name === "query")) {
    return encodeURIComponent(String(value));
  }
  return value;
}
