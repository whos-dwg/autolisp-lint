import { summarize } from "../engine.js";
import type { FixReport, LintResult } from "../types.js";

export function formatJson(results: readonly LintResult[], fixes?: FixReport): string {
  const fileFixes = fixes && new Map(fixes.files.map(({ file, ...details }) => [file, details]));
  const files = results.map(({ file, diagnostics }) => ({
    file,
    diagnostics: diagnostics.map(({ fix, ...diagnostic }) => diagnostic),
    ...fileFixes?.get(file),
  }));
  const report = { files, summary: summarize(results) };
  if (!fixes) return JSON.stringify(report, null, 2) + "\n";
  const { mode, filesChanged, appliedFixes } = fixes;
  return JSON.stringify({ ...report, fixes: { mode, filesChanged, appliedFixes } }, null, 2) + "\n";
}
