import { listRules } from "../rules/index.js";
import type { Language, LintResult, Severity } from "../types.js";

function level(severity: Severity): "error" | "warning" | "note" {
  return severity === "info" ? "note" : severity;
}

function artifactUri(file: string): string {
  const path = file.replace(/\\/gu, "/");
  const encode = (value: string) => value.split("/").map(encodeURIComponent).join("/");
  if (/^[a-z]:\//iu.test(path)) return "file:///" + path.slice(0, 2) + encode(path.slice(2));
  if (path.startsWith("//")) return "file:" + encode(path);
  return (path.startsWith("/") ? "file://" : "") + encode(path);
}

export function formatSarif(results: readonly LintResult[], lang: Language = "en"): string {
  const rules = listRules(lang).map(({ id, severity, title }) => ({
    id, shortDescription: { text: title }, defaultConfiguration: { level: level(severity) },
  }));
  const ruleIndexes = new Map(rules.map(({ id }, index) => [id, index]));
  const findings = results.flatMap(({ diagnostics }) => diagnostics.map(diagnostic => {
    const { file, id, severity, message, suggestion, span: { start, end } } = diagnostic;
    return {
      ruleId: id,
      ruleIndex: ruleIndexes.get(id),
      level: level(severity),
      message: { text: message },
      locations: [{
        physicalLocation: {
          artifactLocation: { uri: artifactUri(file) },
          region: {
            startLine: start.line, startColumn: start.column,
            ...(start.offset < end.offset ? { endLine: end.line, endColumn: end.column } : {}),
          },
        },
      }],
      properties: { suggestion },
    };
  }));
  return JSON.stringify({
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "autolisp-lint", language: lang, rules } },
      columnKind: "utf16CodeUnits",
      results: findings,
    }],
  }, null, 2) + "\n";
}
