import { RULE_IDS } from "./types.js";
import type { Comment, Diagnostic, RuleId } from "./types.js";

interface Directive {
  line: number;
  ids: RuleId[];
  disable: boolean;
}

const directivePattern = /^;+\s*autolisp-lint-(disable-next-line|disable-line|disable|enable)(?:\s+(.*))?$/u;

export function inlineIgnoreCommand(comment: Comment): string | undefined {
  return comment.kind === "line" ? directivePattern.exec(comment.text)?.[1] : undefined;
}

export function filterInlineIgnores(
  diagnostics: Diagnostic[], comments: readonly Comment[],
): Diagnostic[] {
  const lines = new Map<number, Set<RuleId>>();
  const directives: Directive[] = [];
  for (const comment of comments) {
    if (comment.kind !== "line") continue;
    const match = directivePattern.exec(comment.text);
    if (!match) continue;
    const argument = match[2]?.split(/(?:^|\s)--(?:\s|$)/u, 1)[0]?.trim();
    const tokens = argument?.toUpperCase().split(/[\s,]+/u) ?? [];
    const ids = RULE_IDS.filter(id => !argument || tokens.includes(id));
    if (!ids.length) continue;
    const line = comment.span.start.line;
    if (match[1] === "disable" || match[1] === "enable") {
      directives.push({ line, ids, disable: match[1] === "disable" });
    } else {
      const target = match[1] === "disable-next-line" ? line + 1 : line;
      const disabled = lines.get(target) ?? new Set<RuleId>();
      for (const id of ids) disabled.add(id);
      lines.set(target, disabled);
    }
  }

  const active = new Set<RuleId>();
  let index = 0;
  return diagnostics.filter(diagnostic => {
    const line = diagnostic.span.start.line;
    for (let next = directives[index]; next && next.line <= line; next = directives[++index]) {
      for (const id of next.ids) {
        if (next.disable) active.add(id);
        else active.delete(id);
      }
    }
    return !active.has(diagnostic.id) && !lines.get(line)?.has(diagnostic.id);
  });
}
