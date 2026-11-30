import { appliedCall } from "../ast-utils.js";
import { phrase } from "../i18n/index.js";
import { HIGH_RISK, isActiveX, LT_UNSUPPORTED_AUTOMATION } from "../knowledge/builtins.js";
import type { SymbolNode } from "../types.js";
import type { RuleContext } from "./context.js";

export function checkSecurity(
  { calls, lang, options, report }: RuleContext, temporaryDeletes: ReadonlySet<SymbolNode>,
): void {
  const { target, security } = options;
  for (const call of calls) {
    const { name, callee } = appliedCall(call) ?? call;
    if ((target === "lt" || target === "mac") &&
      (LT_UNSUPPORTED_AUTOMATION.has(name) || (target === "mac" && (name === "vl-load-com" || isActiveX(name))))) {
      report("AL701", callee.span, { name: callee.raw, target });
    }
    if (security && HIGH_RISK.has(name)) {
      const note = temporaryDeletes.has(callee) ? " " + phrase(lang, "temporaryFileCleanup") : "";
      report("AL702", callee.span, { name: callee.raw, note });
    }
  }
}
