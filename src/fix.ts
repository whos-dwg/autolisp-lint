import { lint } from "./engine.js";
import type { AppliedEdit, Fix, FixResult, LintOptions, LintResult, RuleId, TextEdit } from "./types.js";

const bom = "\uFEFF";

type OffsetEdit = Omit<AppliedEdit, "line" | "column"> & { start: number };

function locateEdits(source: string, edits: OffsetEdit[]): AppliedEdit[] {
  const newlines = source.matchAll(/[\r\n]/gu);
  let newline = newlines.next().value;
  let line = 1;
  let lineStart = 0;
  // Walk forward over line breaks, then return to the right-to-left application order.
  return edits.reverse().map(({ start, id, before, after }) => {
    while (newline && newline.index < start) {
      if (newline[0] === "\r" || source[newline.index - 1] !== "\r") line++;
      lineStart = newline.index + 1;
      newline = newlines.next().value;
    }
    return { id, line, column: start - lineStart + 1, before, after };
  }).reverse();
}

function applyPass(
  input: string, result: LintResult,
): { output: string; rules: RuleId[]; previews: AppliedEdit[] } {
  const fixes = new Map<Fix, RuleId>();
  for (const { fix, id } of result.diagnostics) {
    if (fix) fixes.set(fix, id);
  }
  if (!fixes.size) return { output: input, rules: [], previews: [] };
  const edits: { edit: TextEdit; fix: Fix; id: RuleId }[] = [];
  const previews: AppliedEdit[] = [];
  const applied = new Set<Fix>();
  let keepBom = input.startsWith(bom);
  for (const [fix, id] of fixes) {
    if (fix.stripBom && keepBom) {
      keepBom = false;
      applied.add(fix);
      previews.push({ id, line: 1, column: 1, before: "<UTF-8 BOM>", after: "" });
    }
    for (const edit of fix.edits) edits.push({ edit, fix, id });
  }
  edits.sort((a, b) => b.edit.start - a.edit.start || b.edit.end - a.edit.end);

  const { source } = result;
  const parts: string[] = [];
  const accepted: OffsetEdit[] = [];
  let cutoff = source.length;
  let insertion = -1;
  for (const { edit: { start, end, replacement }, fix, id } of edits) {
    if (end > cutoff || (start === end && start === insertion)) continue;
    const before = source.slice(start, end);
    if (before === replacement) continue;
    parts.push(source.slice(end, cutoff), replacement);
    cutoff = start;
    if (start === end) insertion = start;
    applied.add(fix);
    accepted.push({ start, id, before, after: replacement });
  }
  parts.push(source.slice(0, cutoff));
  return {
    output: (keepBom ? bom : "") + parts.reverse().join(""),
    rules: [...fixes].filter(([fix]) => applied.has(fix)).map(([, rule]) => rule),
    previews: previews.concat(locateEdits(source, accepted)),
  };
}

export function fixSource(source: string, options: LintOptions = {}, file = "<input>"): FixResult {
  const initial = lint(source, options, file);
  let result = initial;
  let output = source;
  let appliedFixes = 0;
  const appliedRules = new Set<RuleId>();
  const edits: AppliedEdit[] = [];
  // Nested replacements may require separate passes. Scale the bound with the
  // number of possible source positions so deep nests can also converge.
  for (let pass = 0; pass <= source.length; pass++) {
    const next = applyPass(output, result);
    if (next.output === output) {
      return { file, output, changed: source !== output, appliedFixes, appliedRules: [...appliedRules], edits, result };
    }
    output = next.output;
    appliedFixes += next.rules.length;
    for (const rule of next.rules) appliedRules.add(rule);
    for (const edit of next.previews) edits.push(edit);
    result = lint(output, options, file);
  }
  // Keep the original if an edit sequence ever fails to converge.
  return { file, output: source, changed: false, appliedFixes: 0, appliedRules: [], edits: [], result: initial };
}
