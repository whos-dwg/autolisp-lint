#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import process from "node:process";
import { formatJson, formatSarif, formatText, listRules, summarize } from "./index.js";
import { phrase } from "./i18n/index.js";
import { loadConfig, mergeConfig, parseConfig } from "./node/config.js";
import { scanPaths } from "./node/scanner.js";
import type { FixMode } from "./node/scanner.js";
import type { Language, LintOptions } from "./types.js";

type Format = "text" | "json" | "sarif";
type Command = "check" | "rules";

interface Args {
  command?: Command;
  fixMode?: FixMode;
  config?: string;
  color: boolean;
  format: Format;
  paths: string[];
  options: LintOptions;
  help: boolean;
  version: boolean;
}

const help: Record<Language, string> = {
  en: [
    "Usage",
    "  autolisp-lint check <paths...> [options]",
    "  autolisp-lint rules [options]",
    "",
    "Options",
    "  --format text|json|sarif           Report format (default text)",
    "  --target autocad|lt|mac|bricscad|zwcad",
    "  --security                         Enable OS and COM checks",
    "  --strict                           Treat warnings as failures",
    "  --fix                              Apply safe fixes to files (check only)",
    "  --fix-dry-run                      Preview safe fixes and report remaining diagnostics (check only)",
    "  --lang en|zh-TW                    Report language (default en)",
    "  --config <path>                    Use an explicit configuration file",
    "  --rule <ID=severity>               Override a rule (error, warning, info, off)",
    "  --global <name>                    Allow an intentional global variable",
    "  --ignore-pattern <glob>            Exclude matching paths",
    "  --no-color                         Disable ANSI colors",
    "  --help, -h                         Show usage",
    "  --version, -v                      Show the version",
    "",
    "Safe fixes",
    "  AL001 leading-dot reals, AL002 UTF-8 BOM, AL102 (car (last ...)),",
    "  AL103 missing vl-load-com, AL202 literal sysvar type mismatches,",
    "  AL501 command prefixes and recognized option prefixes.",
  ].join("\n"),
  "zh-TW": [
    "用法",
    "  autolisp-lint check <路徑...> [選項]",
    "  autolisp-lint rules [選項]",
    "",
    "選項",
    "  --format text|json|sarif           報表格式（預設 text）",
    "  --target autocad|lt|mac|bricscad|zwcad",
    "  --security                         啟用 OS 與 COM 檢查",
    "  --strict                           若有警告即回傳失敗",
    "  --fix                              將安全修正寫入檔案（僅 check）",
    "  --fix-dry-run                      預覽安全修正並回報剩餘診斷（僅 check）",
    "  --lang en|zh-TW                    報表語言（預設 en）",
    "  --config <路徑>                    指定設定檔",
    "  --rule <ID=嚴重性>                 覆寫規則（error、warning、info、off）",
    "  --global <名稱>                    放行刻意使用的全域變數",
    "  --ignore-pattern <樣式>            排除符合樣式的路徑",
    "  --no-color                         停用 ANSI 色彩",
    "  --help, -h                         顯示用法",
    "  --version, -v                      顯示版本",
    "",
    "安全修正",
    "  AL001 缺前導零的實數、AL002 UTF-8 BOM、AL102 (car (last ...))、",
    "  AL103 缺少 vl-load-com、AL202 系統變數的常值型別不符、",
    "  AL501 指令前綴和可辨識的選項前綴。",
  ].join("\n"),
};

function parseArgs(tokens: readonly string[]): Args {
  const args: Args = { paths: [], format: "text", color: true, help: false, version: false, options: {} };
  const overrides: Record<string, unknown> = {};
  const rules: Record<string, string> = Object.create(null) as Record<string, string>;
  const globals: string[] = [];
  const ignorePatterns: string[] = [];
  let positional = false;

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === undefined) continue;
    if (token === "--" && !positional) {
      positional = true;
      continue;
    }
    if (positional || !token.startsWith("-")) {
      if (!args.command && (token === "check" || token === "rules")) args.command = token;
      else if (args.command === "check") args.paths.push(token);
      else throw new Error("unexpected argument " + token);
      continue;
    }
    const [flag, ...tail] = token.split("=");
    const inline = tail.length ? tail.join("=") : undefined;
    const value = () => {
      const input = inline ?? tokens[++index];
      if (!input || (inline === undefined && input.startsWith("-"))) throw new Error(flag + " requires a value");
      return input;
    };
    if (inline !== undefined && ["--help", "-h", "--version", "-v", "--no-color",
      "--no-security", "--no-strict", "--fix", "--fix-dry-run"].includes(flag ?? "")) {
      throw new Error(flag + " does not take a value");
    }
    switch (flag) {
      case "--help": case "-h": args.help = true; break;
      case "--version": case "-v": args.version = true; break;
      case "--no-color": args.color = false; break;
      case "--fix": case "--fix-dry-run": {
        const mode = flag === "--fix" ? "write" : "dry-run";
        if (args.fixMode && args.fixMode !== mode) throw new Error("--fix and --fix-dry-run cannot be combined");
        args.fixMode = mode;
        break;
      }
      case "--config": args.config = value(); break;
      case "--target": overrides.target = value(); break;
      case "--lang": overrides.lang = value(); break;
      case "--format": {
        const format = value();
        if (format !== "text" && format !== "json" && format !== "sarif") {
          throw new Error("--format must be text, json, or sarif");
        }
        args.format = format;
        break;
      }
      case "--security": case "--strict": {
        if (inline !== undefined && inline !== "true" && inline !== "false") {
          throw new Error(flag + " must be true or false");
        }
        overrides[flag.slice(2)] = inline !== "false";
        break;
      }
      case "--no-security": case "--no-strict":
        overrides[flag.slice(5)] = false;
        break;
      case "--rule": case "--rules":
        for (const setting of value().split(",")) {
          const parts = setting.trim().split("=");
          const [id, severity] = parts;
          if (parts.length !== 2 || !id || !severity) throw new Error(flag + " expects ID=severity");
          rules[id.toUpperCase()] = severity;
        }
        overrides.rules = rules;
        break;
      case "--global": case "--globals":
        globals.push(...value().split(",").map(name => name.trim()));
        overrides.globals = globals;
        break;
      case "--ignore-pattern": case "--ignorePatterns":
        ignorePatterns.push(value());
        overrides.ignorePatterns = ignorePatterns;
        break;
      default:
        throw new Error("unknown option " + flag);
    }
  }
  args.options = parseConfig(overrides);
  if (args.fixMode && args.command === "rules") throw new Error("--fix and --fix-dry-run require check");
  if (!args.help && !args.version) {
    if (!args.command) throw new Error("expected check or rules");
    if (args.command === "check" && !args.paths.length) throw new Error("check requires at least one path");
  }
  return args;
}

async function main(): Promise<number> {
  let lang: Language = "en";
  try {
    const args = parseArgs(process.argv.slice(2));
    lang = args.options.lang ?? lang;
    if (args.version) {
      const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
      process.stdout.write(manifest.version + "\n");
      return 0;
    }
    if (args.help) {
      process.stdout.write(help[lang] + "\n");
      return 0;
    }
    const cwd = process.cwd();
    const config = await loadConfig(cwd, args.config);
    const options = mergeConfig(config.options, args.options);
    lang = options.lang ?? lang;
    if (args.command === "rules") {
      const rules = listRules(lang);
      const output = args.format === "json" ? JSON.stringify(rules, null, 2) + "\n"
        : args.format === "sarif" ? formatSarif([], lang)
          : rules.map(({ id, severity, title }) => id + "  " + phrase(lang, severity) + "  " + title).join("\n") + "\n";
      process.stdout.write(output);
      return 0;
    }
    const ignoreDirectory = args.options.ignorePatterns === undefined ? config.directory : cwd;
    const { results, changedFiles, appliedFixes } = await scanPaths(
      args.paths, cwd, options, ignoreDirectory, args.fixMode,
    );
    const output = args.format === "json" ? formatJson(results)
      : args.format === "sarif" ? formatSarif(results, lang)
        : formatText(results, {
          lang, color: args.color && Boolean(process.stdout.isTTY) && process.env.NO_COLOR === undefined,
        });
    process.stdout.write(output);
    if (args.format === "text" && args.fixMode) {
      process.stdout.write(phrase(lang, args.fixMode === "write" ? "fixApplied" : "fixDryRun", {
        files: String(changedFiles), fixes: String(appliedFixes),
      }) + "\n");
    }
    const counts = summarize(results);
    return counts.error || (options.strict && counts.warning) ? 1 : 0;
  } catch (error) {
    const label = lang === "zh-TW" ? "執行錯誤" : "error";
    process.stderr.write("autolisp-lint: " + label + ": "
      + (error instanceof Error ? error.message : String(error)) + "\n");
    return 2;
  }
}

process.exitCode = await main();
