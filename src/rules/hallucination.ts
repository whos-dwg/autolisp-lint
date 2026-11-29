import { form, nearestName } from "../ast-utils.js";
import { phrase } from "../i18n/index.js";
import { BUILTINS, HALLUCINATIONS, isActiveX } from "../knowledge/builtins.js";
import type { RuleContext } from "./context.js";

const lastConsumers = new Set(["car", "cdr", "caar", "cadr"]);
const vlNames = [...BUILTINS].filter(name => name.startsWith("vl-"));
const vlaxNames = [...BUILTINS].filter(name => name.startsWith("vlax-"));

export function checkHallucination({ calls, lang, report }: RuleContext): void {
  const definitions = new Set(calls.flatMap(call => {
    const def = call.definition;
    return call.name === "defun" && def ? [def.name.name] : [];
  }));
  const loadsCom = calls.some(call => call.name === "vl-load-com");
  const suggestions = new Map<string, string | undefined>();
  for (const call of calls) {
    const { name, callee, args } = call;
    const def = call.definition;
    if (name === "defun-q" && def?.name.name.startsWith("c:")) {
      report("AL101", callee.span, {
        name, fix: phrase(lang, "defunQ", { name: def.name.raw }),
      });
    } else if (!definitions.has(name) && !BUILTINS.has(name)) {
      const blocked = HALLUCINATIONS.has(name);
      if (!suggestions.has(name) && /^(?:vl|vlax)-/u.test(name)) {
        suggestions.set(name, nearestName(name, name.startsWith("vlax-") ? vlaxNames : vlNames));
      }
      const replacement = HALLUCINATIONS.get(name) ?? suggestions.get(name);
      if (blocked || replacement) {
        report("AL101", callee.span, {
          name: callee.raw,
          fix: replacement
            ? phrase(lang, "use", { expected: replacement })
            : phrase(lang, "checkFunction", { name: callee.raw }),
        });
      }
    }
    if (lastConsumers.has(name) && form(args[0], "last")) {
      report("AL102", callee.span, { name: callee.raw });
    }
    if (!loadsCom && isActiveX(name)) {
      report("AL103", callee.span, { name: callee.raw });
    }
  }
}
