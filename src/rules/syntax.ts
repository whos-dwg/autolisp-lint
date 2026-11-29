import { syntaxText } from "../i18n/index.js";
import type { RuleContext } from "./context.js";

export function checkSyntax(context: RuleContext): void {
  const { lexed, parsed, lang, report } = context;
  for (const issue of [...lexed.errors, ...parsed.errors]) {
    const name = issue.raw ?? "";
    const expected = name.replace(".", "0.");
    report("AL001", issue.span, syntaxText(lang, issue.code, {
      name, expected,
    }), issue.code === "leading-dot-float" ? {
      edits: [{ start: issue.span.start.offset, end: issue.span.end.offset, replacement: expected }],
    } : undefined);
  }
  if (lexed.hasBom) {
    const origin = { offset: 0, line: 1, column: 1 };
    report("AL002", { start: origin, end: origin }, undefined, { edits: [], stripBom: true });
  }
}
