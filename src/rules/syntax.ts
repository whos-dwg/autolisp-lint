import { syntaxText } from "../i18n/index.js";
import type { RuleContext } from "./context.js";

export function checkSyntax(context: RuleContext): void {
  const { lexed, parsed, lang, report } = context;
  for (const issue of [...lexed.errors, ...parsed.errors]) {
    const name = issue.raw ?? "";
    report("AL001", issue.span, syntaxText(lang, issue.code, {
      name, expected: name.replace(".", "0."),
    }));
  }
  if (lexed.hasBom) {
    const origin = { offset: 0, line: 1, column: 1 };
    report("AL002", { start: origin, end: origin });
  }
}
