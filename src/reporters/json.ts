import { summarize } from "../engine.js";
import type { LintResult } from "../types.js";

export function formatJson(results: readonly LintResult[]): string {
  const files = results.map(({ file, diagnostics }) => ({
    file,
    diagnostics: diagnostics.map(({ fix, ...diagnostic }) => diagnostic),
  }));
  return JSON.stringify({ files, summary: summarize(results) }, null, 2) + "\n";
}
