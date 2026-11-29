import { calls } from "./ast-utils.js";
import { interpolate, ruleText } from "./i18n/index.js";
import { filterInlineIgnores } from "./inline-ignore.js";
import { lex } from "./lexer.js";
import { parse } from "./parser.js";
import { checks, ruleSeverity } from "./rules/index.js";
import type { Diagnostic, LintOptions, LintResult, Severity } from "./types.js";
import type { RuleContext } from "./rules/context.js";

export function lint(source: string, options: LintOptions = {}, file = "<input>"): LintResult {
  const lexed = lex(source);
  const parsed = parse(lexed);
  const syntaxErrors = [...lexed.errors, ...parsed.errors];
  const lang = options.lang ?? "en";
  const diagnostics: Diagnostic[] = [];
  const context: RuleContext = {
    lexed, parsed, lang, options, calls: [...calls(parsed.forms)],
    hasSyntaxError(span) {
      return syntaxErrors.some(({ span: issue }) =>
        issue.start.offset < span.end.offset && span.start.offset < issue.end.offset);
    },
    report(id, span, values = {}, fix) {
      const severity = ruleSeverity(id, options);
      if (!severity) return;
      const [, message, suggestion] = ruleText(lang, id);
      diagnostics.push({
        id, severity, span, file,
        message: interpolate(message, values),
        suggestion: interpolate(suggestion, values),
        ...(fix ? { fix } : {}),
      });
    },
  };
  for (const check of checks) check(context);
  diagnostics.sort((a, b) => a.span.start.offset - b.span.start.offset
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    || a.span.end.offset - b.span.end.offset);
  return { file, source: lexed.source, diagnostics: filterInlineIgnores(diagnostics, lexed.comments) };
}

export function summarize(results: readonly LintResult[]): Record<Severity, number> {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const result of results) {
    for (const diagnostic of result.diagnostics) counts[diagnostic.severity]++;
  }
  return counts;
}
