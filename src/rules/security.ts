import { appliedCall } from "../ast-utils.js";
import { phrase } from "../i18n/index.js";
import { HIGH_RISK, isActiveX } from "../knowledge/builtins.js";
import type { SymbolNode } from "../types.js";
import type { RuleContext } from "./context.js";

export function checkSecurity(
  { calls, lang, options, report }: RuleContext, temporaryDeletes: ReadonlySet<SymbolNode>,
): void {
  const { target, security } = options;
  for (const call of calls) {
    const { name, callee } = call;
    if ((target === "lt" || target === "mac") && (name === "vl-load-com" || isActiveX(name))) {
      report("AL701", callee.span, { name: callee.raw, target });
    }
    if (!security) continue;
    const operation = appliedCall(call) ?? call;
    if (HIGH_RISK.has(operation.name)) {
      const note = temporaryDeletes.has(operation.callee) ? " " + phrase(lang, "temporaryFileCleanup") : "";
      report("AL702", operation.callee.span, { name: operation.callee.raw, note });
    }
  }
}
