import { summarize } from "../engine.js";
import { phrase } from "../i18n/index.js";
import type { FixReport, Language, LintResult, Severity } from "../types.js";

export interface TextOptions {
  lang?: Language;
  color?: boolean;
  fixes?: FixReport;
}

const ansi: Record<Severity, number> = { error: 31, warning: 33, info: 36 };
const wide = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Extended_Pictographic}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u;
const combining = /[\p{Mark}\u200d]/u;

function displayWidth(character: string): number {
  if (combining.test(character)) return 0;
  return wide.test(character) ? 2 : 1;
}

export function formatText(results: readonly LintResult[], options: TextOptions = {}): string {
  const lang = options.lang ?? "en";
  const lines: string[] = [];
  for (const result of results) {
    if (result.diagnostics.length === 0) continue;
    const source = result.source.split(/\r\n|\n|\r/u);
    for (const diagnostic of result.diagnostics) {
      const { file, severity, message, suggestion, id, span: { start, end } } = diagnostic;
      const label = phrase(lang, severity);
      const colored = options.color ? "\x1b[" + ansi[severity] + "m" + label + "\x1b[0m" : label;
      lines.push(file + ":" + start.line + ":" + start.column + " " + colored + " " + id + " " + message);
      const excerpt = source[start.line - 1] ?? "";
      const length = start.line === end.line ? end.column - start.column : excerpt.length - start.column + 1;
      lines.push("  " + excerpt);
      const padding = Array.from(excerpt.slice(0, start.column - 1),
        character => character === "\t" ? "\t" : " ".repeat(displayWidth(character))).join("");
      const width = Array.from(excerpt.slice(start.column - 1, start.column - 1 + length), displayWidth)
        .reduce((sum, cells) => sum + cells, 0);
      lines.push("  " + padding + "^".repeat(Math.max(1, width)));
      lines.push("  " + suggestion, "");
    }
  }
  if (lines.length) {
    const { error, warning, info } = summarize(results);
    lines.push(phrase(lang, "summary", { error: String(error), warning: String(warning), info: String(info) }));
  } else {
    lines.push(phrase(lang, "clean"));
  }
  const { fixes } = options;
  if (fixes?.mode === "dry-run") {
    for (const { file, edits } of fixes.files) {
      for (const { id, line, column, before, after } of edits) {
        const preview = phrase(lang, "fixPreview", {
          id, before: JSON.stringify(before), after: JSON.stringify(after),
        });
        lines.push(file + ":" + line + ":" + column + " " + preview);
      }
    }
  }
  if (fixes) {
    lines.push(phrase(lang, fixes.mode === "write" ? "fixApplied" : "fixDryRun", {
      files: String(fixes.filesChanged), fixes: String(fixes.appliedFixes),
    }));
  }
  return lines.join("\n") + "\n";
}
