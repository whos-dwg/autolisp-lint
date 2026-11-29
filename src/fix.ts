import { lint } from "./engine.js";
import type { Fix, FixResult, LintOptions, LintResult, RuleId, TextEdit } from "./types.js";

const bom = "\uFEFF";

function applyPass(input: string, result: LintResult): { output: string; rules: RuleId[] } {
  const fixes = new Map<Fix, RuleId>();
  for (const { fix, id } of result.diagnostics) {
    if (fix) fixes.set(fix, id);
  }
  if (!fixes.size) return { output: input, rules: [] };
  const edits: { edit: TextEdit; fix: Fix }[] = [];
  const applied = new Set<Fix>();
  let keepBom = input.startsWith(bom);
  for (const fix of fixes.keys()) {
    if (fix.stripBom && keepBom) {
      keepBom = false;
      applied.add(fix);
    }
    for (const edit of fix.edits) edits.push({ edit, fix });
  }
  edits.sort((a, b) => b.edit.start - a.edit.start || b.edit.end - a.edit.end);

  const { source } = result;
  const parts: string[] = [];
  let cutoff = source.length;
  let insertion = -1;
  for (const { edit: { start, end, replacement }, fix } of edits) {
    if (end > cutoff || (start === end && start === insertion)) continue;
    if (source.slice(start, end) === replacement) continue;
    parts.push(source.slice(end, cutoff), replacement);
    cutoff = start;
    if (start === end) insertion = start;
    applied.add(fix);
  }
  parts.push(source.slice(0, cutoff));
  return {
    output: (keepBom ? bom : "") + parts.reverse().join(""),
    rules: [...fixes].filter(([fix]) => applied.has(fix)).map(([, rule]) => rule),
  };
}

export function fixSource(source: string, options: LintOptions = {}, file = "<input>"): FixResult {
  const initial = lint(source, options, file);
  let result = initial;
  let output = source;
  let appliedFixes = 0;
  const appliedRules = new Set<RuleId>();
  // Nested replacements may require separate passes. Scale the bound with the
  // number of possible source positions so deep nests can also converge.
  for (let pass = 0; pass <= source.length; pass++) {
    const next = applyPass(output, result);
    if (next.output === output) {
      return { file, output, changed: source !== output, appliedFixes, appliedRules: [...appliedRules], result };
    }
    output = next.output;
    appliedFixes += next.rules.length;
    for (const rule of next.rules) appliedRules.add(rule);
    result = lint(output, options, file);
  }
  // Keep the original if an edit sequence ever fails to converge.
  return { file, output: source, changed: false, appliedFixes: 0, appliedRules: [], result: initial };
}
