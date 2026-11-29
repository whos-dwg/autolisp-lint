import type { Call } from "../ast-utils.js";
import type { Values } from "../i18n/index.js";
import type { Language, LexResult, LintOptions, ParseResult, RuleId, SourceSpan } from "../types.js";

export interface RuleContext {
  lexed: LexResult;
  parsed: ParseResult;
  calls: readonly Call[];
  lang: Language;
  options: LintOptions;
  report(id: RuleId, span: SourceSpan, values?: Values): void;
}
