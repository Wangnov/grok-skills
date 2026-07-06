#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_MODE = "auto";
const DEFAULT_MAX_TURNS = 3;
const DEFAULT_MODEL = "grok-4-1-fast";
const DEFAULT_FORMAT = "json";
const MIN_MAX_TURNS = 1;
const MAX_MAX_TURNS = 10;

class CliError extends Error {
  constructor(code, message, exitCode = 1) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
  }
}

function usage() {
  return "Usage: grok-search.mjs <query> [--mode auto|web|x] [--max-turns N] [--from YYYY-MM-DD] [--to YYYY-MM-DD]";
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function readEnvFile(filePath) {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const parsed = {};

    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;

      const separatorIndex = trimmed.indexOf("=");
      if (separatorIndex === -1) continue;

      const key = trimmed.slice(0, separatorIndex).trim();
      const value = trimmed.slice(separatorIndex + 1).trim();
      parsed[key] = value;
    }

    return parsed;
  } catch {
    return {};
  }
}

export function loadApiKey({ cwd = process.cwd(), env = process.env } = {}) {
  if (hasOwn(env, "XAI_API_KEY")) return env.XAI_API_KEY;

  const localEnv = readEnvFile(path.join(cwd, ".env.local"));
  if (hasOwn(localEnv, "XAI_API_KEY")) return localEnv.XAI_API_KEY;

  const envFile = readEnvFile(path.join(cwd, ".env"));
  if (hasOwn(envFile, "XAI_API_KEY")) return envFile.XAI_API_KEY;

  return "";
}

function parseMode(value) {
  if (!["auto", "web", "x"].includes(value)) {
    throw new CliError("invalid_mode", "mode must be one of: auto, web, x");
  }
  return value;
}

function parseMaxTurns(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < MIN_MAX_TURNS || number > MAX_MAX_TURNS) {
    throw new CliError(
      "invalid_max_turns",
      `max-turns must be an integer between ${MIN_MAX_TURNS} and ${MAX_MAX_TURNS}`,
    );
  }
  return number;
}

function parseDateFlag(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new CliError("invalid_date", "dates must use YYYY-MM-DD");
  }

  const [year, month, day] = value.split("-").map(Number);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  const matches =
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day;

  if (!matches) {
    throw new CliError("invalid_date", "dates must use valid calendar values");
  }

  return value;
}

function parseDomainList(value) {
  const items = value.split(",").map((item) => item.trim());

  if (items.some((item) => item.length === 0)) {
    throw new CliError("invalid_domain_list", "domain lists cannot contain empty items");
  }

  for (const item of items) {
    if (!/^(?:[a-zA-Z0-9-]+\.)+[a-zA-Z0-9-]+$/.test(item)) {
      throw new CliError("invalid_domain_list", "domain lists must contain valid hostnames");
    }
  }

  return items;
}

function parseHandleList(value) {
  const items = value.split(",").map((item) => item.trim());

  if (items.some((item) => item.length === 0)) {
    throw new CliError("invalid_handle_list", "handle lists cannot contain empty items");
  }

  for (const item of items) {
    if (!/^@[A-Za-z0-9_]{1,15}$/.test(item)) {
      throw new CliError("invalid_handle_list", "handle lists must contain valid X handles");
    }
  }

  return items;
}

export function parseArgs(argv) {
  const options = {
    mode: DEFAULT_MODE,
    maxTurns: DEFAULT_MAX_TURNS,
    model: DEFAULT_MODEL,
    format: DEFAULT_FORMAT,
    debug: false,
    linksOnly: false,
    from: null,
    to: null,
    allowDomains: [],
    excludeDomains: [],
    allowHandles: [],
    excludeHandles: [],
    queryParts: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === "--mode") {
      options.mode = parseMode(argv[index + 1]);
      index += 1;
      continue;
    }

    if (argument === "--max-turns") {
      options.maxTurns = parseMaxTurns(argv[index + 1]);
      index += 1;
      continue;
    }

    if (argument === "--model") {
      const value = argv[index + 1];
      if (!value) throw new CliError("invalid_model", "model requires a value");
      options.model = value;
      index += 1;
      continue;
    }

    if (argument === "--format") {
      const value = argv[index + 1];
      if (!["json", "text"].includes(value)) {
        throw new CliError("invalid_format", "format must be json or text");
      }
      options.format = value;
      index += 1;
      continue;
    }

    if (argument === "--debug") {
      options.debug = true;
      continue;
    }

    if (argument === "--links-only") {
      options.linksOnly = true;
      continue;
    }

    if (argument === "--from") {
      options.from = parseDateFlag(argv[index + 1]);
      index += 1;
      continue;
    }

    if (argument === "--to") {
      options.to = parseDateFlag(argv[index + 1]);
      index += 1;
      continue;
    }

    if (argument === "--allow-domains") {
      options.allowDomains = parseDomainList(argv[index + 1]);
      index += 1;
      continue;
    }

    if (argument === "--exclude-domains") {
      options.excludeDomains = parseDomainList(argv[index + 1]);
      index += 1;
      continue;
    }

    if (argument === "--allow-handles") {
      options.allowHandles = parseHandleList(argv[index + 1]);
      index += 1;
      continue;
    }

    if (argument === "--exclude-handles") {
      options.excludeHandles = parseHandleList(argv[index + 1]);
      index += 1;
      continue;
    }

    if (argument.startsWith("-")) {
      throw new CliError("unknown_flag", `unknown flag: ${argument}`);
    }

    options.queryParts.push(argument);
  }

  if (options.allowDomains.length && options.excludeDomains.length) {
    throw new CliError("conflicting_filters", "allow-domains and exclude-domains cannot be used together");
  }

  if (options.allowHandles.length && options.excludeHandles.length) {
    throw new CliError("conflicting_filters", "allow-handles and exclude-handles cannot be used together");
  }

  return {
    query: options.queryParts.join(" ").trim(),
    mode: options.mode,
    maxTurns: options.maxTurns,
    model: options.model,
    format: options.format,
    debug: options.debug,
    linksOnly: options.linksOnly,
    from: options.from,
    to: options.to,
    allowDomains: options.allowDomains,
    excludeDomains: options.excludeDomains,
    allowHandles: options.allowHandles,
    excludeHandles: options.excludeHandles,
  };
}

function writeJson(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function createDebugLogger(enabled, output = process.stderr) {
  if (!enabled) {
    return () => {};
  }

  return (...parts) => {
    output.write(`DEBUG ${parts.join(" ")}\n`);
  };
}

function detectRequestedFormat(argv) {
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--format" && argv[index + 1] === "text") {
      return "text";
    }
  }

  return DEFAULT_FORMAT;
}

function normalizeCitations(value) {
  if (!Array.isArray(value)) return [];

  const urls = value
    .map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry.url === "string") return entry.url;
      return null;
    })
    .filter(Boolean);

  return [...new Set(urls)];
}

function extractAnnotationCitations(providerJson) {
  const urls = [];
  const outputEntries = Array.isArray(providerJson?.output) ? providerJson.output : [];

  for (const outputEntry of outputEntries) {
    const contentEntries = Array.isArray(outputEntry?.content) ? outputEntry.content : [];
    for (const contentEntry of contentEntries) {
      const annotations = Array.isArray(contentEntry?.annotations) ? contentEntry.annotations : [];
      for (const annotation of annotations) {
        if (annotation?.type === "url_citation" && typeof annotation?.url === "string") {
          urls.push(annotation.url);
        }
      }
    }
  }

  return [...new Set(urls)];
}

function extractAnswer(providerJson) {
  if (typeof providerJson?.output_text === "string" && providerJson.output_text.trim()) {
    return providerJson.output_text.trim();
  }

  const outputEntries = Array.isArray(providerJson?.output) ? providerJson.output : [];
  for (const outputEntry of outputEntries) {
    const contentEntries = Array.isArray(outputEntry?.content) ? outputEntry.content : [];
    for (const contentEntry of contentEntries) {
      if (typeof contentEntry?.text === "string" && contentEntry.text.trim()) {
        return contentEntry.text.trim();
      }
    }
  }

  return "";
}

function validateProviderJson(providerJson) {
  if (!providerJson || typeof providerJson !== "object" || Array.isArray(providerJson)) {
    throw new CliError(
      "provider_output_unparseable",
      "provider response could not be parsed into the expected object shape",
    );
  }

  return providerJson;
}

function createProviderError(response, rawText) {
  const parsed = safeJsonParse(rawText);
  const providerCode = parsed?.error?.code;
  const providerMessage = parsed?.error?.message;

  if (providerCode === "unsupported_media_capability") {
    return new CliError(
      "unsupported_media_capability",
      providerMessage || "selected model does not support required media understanding",
    );
  }

  return new CliError("provider_http_error", `xAI request failed with status ${response.status}`);
}

function extractToolCalls(providerJson) {
  if (Array.isArray(providerJson?.tool_calls) && providerJson.tool_calls.length > 0) {
    return providerJson.tool_calls;
  }

  const outputEntries = Array.isArray(providerJson?.output) ? providerJson.output : [];
  return outputEntries
    .filter((entry) => typeof entry?.type === "string" && entry.type.endsWith("_call"))
    .map((entry) => {
      const toolCall = { type: entry.type };
      if (entry.status) toolCall.status = entry.status;
      if (entry.action) toolCall.action = entry.action;
      return toolCall;
    });
}

function extractServerSideToolUsage(providerJson) {
  if (Array.isArray(providerJson?.server_side_tool_usage) && providerJson.server_side_tool_usage.length > 0) {
    return providerJson.server_side_tool_usage;
  }

  const details = providerJson?.usage?.server_side_tool_usage_details;
  if (!details || typeof details !== "object") {
    return [];
  }

  return Object.entries(details)
    .filter(([, calls]) => Number(calls) > 0)
    .map(([key, calls]) => ({
      type: key.replace(/_calls$/, ""),
      calls: Number(calls),
    }));
}

export function buildTools(options) {
  const webTool = {
    type: "web_search",
    web_search: {
      enable_image_understanding: true,
      ...(options.allowDomains.length ? { allowed_domains: options.allowDomains } : {}),
      ...(options.excludeDomains.length ? { excluded_domains: options.excludeDomains } : {}),
    },
  };

  const xTool = {
    type: "x_search",
    x_search: {
      enable_image_understanding: true,
      enable_video_understanding: true,
      ...(options.from ? { from_date: options.from } : {}),
      ...(options.to ? { to_date: options.to } : {}),
      ...(options.allowHandles.length
        ? { allowed_x_handles: options.allowHandles.map((handle) => handle.replace(/^@/, "")) }
        : {}),
      ...(options.excludeHandles.length
        ? { excluded_x_handles: options.excludeHandles.map((handle) => handle.replace(/^@/, "")) }
        : {}),
    },
  };

  if (options.mode === "web") return [webTool];
  if (options.mode === "x") return [xTool];
  return [webTool, xTool];
}

function buildRequestBody(options) {
  return {
    model: options.model,
    max_turns: options.maxTurns,
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: options.query,
          },
        ],
      },
    ],
    tools: buildTools(options),
  };
}

export function normalizeSuccess({ query, options, providerJson }) {
  const validatedProviderJson = validateProviderJson(providerJson);
  const citations = normalizeCitations(validatedProviderJson?.citations);
  const normalizedCitations =
    citations.length > 0 ? citations : extractAnnotationCitations(validatedProviderJson);

  return {
    ok: true,
    schema_version: "1",
    query,
    mode: options.mode,
    model: options.model,
    answer: options.linksOnly ? "" : extractAnswer(validatedProviderJson),
    citations: normalizedCitations,
    filters: {
      allow_domains: options.allowDomains,
      exclude_domains: options.excludeDomains,
      from: options.from,
      to: options.to,
      allow_handles: options.allowHandles,
      exclude_handles: options.excludeHandles,
    },
    usage: {
      max_turns: options.maxTurns,
    },
    tool_usage: {
      tool_calls: extractToolCalls(validatedProviderJson),
      server_side_tool_usage: extractServerSideToolUsage(validatedProviderJson),
    },
    links_only: options.linksOnly,
  };
}

export function renderText(result) {
  const lines = [];

  if (result.answer) lines.push(result.answer);
  lines.push("Citations:");
  for (const citation of result.citations) {
    lines.push(`- ${citation}`);
  }

  return `${lines.join("\n")}\n`;
}

export async function runSearch(
  options,
  { apiKey, fetchImpl = globalThis.fetch, debugLog = () => {} } = {},
) {
  const requestBody = buildRequestBody(options);
  debugLog("request", JSON.stringify(requestBody));

  const response = await fetchImpl("https://api.x.ai/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const rawText = typeof response.text === "function" ? await response.text() : "";
    debugLog("provider-error", rawText);
    throw createProviderError(response, rawText);
  }

  let providerJson;
  try {
    providerJson = validateProviderJson(await response.json());
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw new CliError(
      "provider_output_unparseable",
      "provider response could not be parsed into the expected object shape",
    );
  }

  debugLog("provider-json", JSON.stringify(providerJson));
  const answer = extractAnswer(providerJson);

  if (!options.linksOnly && !answer) {
    throw new CliError("no_useful_answer", "provider response did not include a usable answer");
  }

  return normalizeSuccess({
    query: options.query,
    options,
    providerJson,
  });
}

function handleError(error, { format = DEFAULT_FORMAT } = {}) {
  if (error instanceof CliError) {
    if (format === "text") {
      process.stdout.write(`${error.message}\n`);
    } else {
      writeJson({
        ok: false,
        schema_version: "1",
        error: {
          code: error.code,
          message: error.message,
        },
      });
    }
    process.exit(error.exitCode);
  }

  throw error;
}

export async function main(argv = process.argv.slice(2), context = {}) {
  const parsed = parseArgs(argv);
  const debugLog = createDebugLogger(parsed.debug, context.stderr ?? process.stderr);

  if (!parsed.query) {
    throw new CliError("missing_query", "query is required");
  }

  const apiKey = loadApiKey({
    cwd: context.cwd ?? process.cwd(),
    env: context.env ?? process.env,
  });

  if (!apiKey) {
    throw new CliError("missing_api_key", "XAI_API_KEY is required");
  }

  const result = await runSearch(
    parsed,
    {
      apiKey,
      fetchImpl: context.fetchImpl ?? globalThis.fetch,
      debugLog,
    },
  );

  if (parsed.format === "text") {
    process.stdout.write(renderText(result));
  } else {
    writeJson(result);
  }

  return 0;
}

async function runFromCommandLine() {
  const argv = process.argv.slice(2);
  const format = detectRequestedFormat(argv);
  try {
    const exitCode = await main(argv);
    process.exit(exitCode);
  } catch (error) {
    handleError(error, { format });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runFromCommandLine();
}
