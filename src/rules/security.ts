import { HIGH_RISK, isActiveX } from "../knowledge/builtins.js";
import type { RuleContext } from "./context.js";

export function checkSecurity({ calls, options, report }: RuleContext): void {
  const { target, security } = options;
  for (const call of calls) {
    const { name, callee } = call;
    if ((target === "lt" || target === "mac") && (name === "vl-load-com" || isActiveX(name))) {
      report("AL701", callee.span, { name: callee.raw, target });
    }
    if (security && HIGH_RISK.has(name)) report("AL702", callee.span, { name: callee.raw });
  }
}
