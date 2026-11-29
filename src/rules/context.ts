import type { Call } from "../ast-utils.js";
import type { Values } from "../i18n/index.js";
import type { Fix, Language, LexResult, LintOptions, ParseResult, RuleId, SourceSpan } from "../types.js";

export interface RuleContext {
  lexed: LexResult;
  parsed: ParseResult;
  calls: readonly Call[];
  lang: Language;
  options: LintOptions;
  hasSyntaxError(span: SourceSpan): boolean;
  report(id: RuleId, span: SourceSpan, values?: Values, fix?: Fix): void;
}
