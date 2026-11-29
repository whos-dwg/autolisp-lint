import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { RULE_IDS } from "../types.js";
import type { Language, LintOptions, RuleId, RuleSetting, Target } from "../types.js";

const settings = new Set(["target", "security", "strict", "lang", "rules", "globals", "ignorePatterns"]);
const targets: readonly Target[] = ["autocad", "lt", "mac", "bricscad", "zwcad"];
const languages: readonly Language[] = ["en", "zh-TW"];
const severities: readonly RuleSetting[] = ["error", "warning", "info", "off"];
const configName = ".autolisplintrc.json";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function choice<T extends string>(field: string, value: unknown, choices: readonly T[]): T {
  const found = choices.find(candidate => candidate === value);
  if (found !== undefined) return found;
  throw new Error(field + " must be one of " + choices.join(", "));
}

function boolean(field: string, value: unknown): boolean {
  if (typeof value === "boolean") return value;
  throw new Error(field + " must be true or false");
}

function list(field: string, value: unknown): string[] {
  if (Array.isArray(value) && value.every((item: unknown) =>
    typeof item === "string" && item.trim().length > 0)) return value as string[];
  throw new Error(field + " must be an array of nonempty strings");
}

export function parseConfig(value: unknown): LintOptions {
  if (!record(value)) throw new Error("configuration must be a JSON object");
  const options: LintOptions = {};
  for (const [field, entry] of Object.entries(value)) {
    if (!settings.has(field)) throw new Error("unknown setting " + field);
    switch (field) {
      case "target": options.target = choice(field, entry, targets); break;
      case "lang": options.lang = choice(field, entry, languages); break;
      case "security": options.security = boolean(field, entry); break;
      case "strict": options.strict = boolean(field, entry); break;
      case "globals": options.globals = list(field, entry); break;
      case "ignorePatterns": options.ignorePatterns = list(field, entry); break;
      case "rules": {
        if (!record(entry)) throw new Error("rules must be an object keyed by rule ID");
        const rules: Partial<Record<RuleId, RuleSetting>> = {};
        for (const [id, severity] of Object.entries(entry)) {
          const rule = choice("rule ID " + id, id, RULE_IDS);
          rules[rule] = choice("severity of " + id, severity, severities);
        }
        options.rules = rules;
        break;
      }
    }
  }
  return options;
}

export interface LoadedConfig {
  options: LintOptions;
  directory: string;
}

async function loadFile(path: string, required: boolean): Promise<LoadedConfig | undefined> {
  try {
    const source = await readFile(path, "utf8");
    const options = parseConfig(JSON.parse(source.replace(/^\uFEFF/u, "")) as unknown);
    return { options, directory: dirname(path) };
  } catch (error) {
    if (!required && (error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(path + ": " + (error instanceof Error ? error.message : String(error)), { cause: error });
  }
}

export async function loadConfig(cwd: string, explicit?: string): Promise<LoadedConfig> {
  if (explicit !== undefined) {
    const loaded = await loadFile(resolve(cwd, explicit), true);
    if (loaded) return loaded;
  }
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    const config = await loadFile(join(directory, configName), false);
    if (config) return config;
    if (directory === dirname(directory)) return { options: {}, directory: cwd };
  }
}

export function mergeConfig(config: LintOptions, overrides: LintOptions): LintOptions {
  const result = { ...config, ...overrides };
  if (overrides.rules) result.rules = { ...config.rules, ...overrides.rules };
  return result;
}
