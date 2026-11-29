import { ancestors, bindings, contains, symbol } from "../ast-utils.js";
import type { Call } from "../ast-utils.js";
import type { RuleContext } from "./context.js";

function isBound(call: Call, name: string): boolean {
  for (const parent of ancestors(call)) {
    const def = parent.definition;
    if (def && (def.params.has(name) || def.locals.has(name))) return true;
    if (parent.name === "foreach" && name === symbol(parent.args[0])?.name
      && parent.args.slice(2).some(body => contains(body, call.node))) return true;
    if (parent.name === "lambda") {
      const local = bindings(parent.args[0]);
      if (local.params.has(name) || local.locals.has(name)) return true;
    }
  }
  return false;
}

export function checkScope({ calls, options, report }: RuleContext): void {
  const globals = new Set(options.globals?.map(name => name.toLowerCase()));
  const warned = new Map<number, Set<string>>();
  for (const call of calls) {
    const { owner, definition: def } = call;
    if (def) {
      const command = [...ancestors(call)].map(parent => parent.definition)
        .find(outer => outer?.name.name.startsWith("c:"));
      if (def.name.name === "*error*") {
        const localized = command ? command.locals.has("*error*") : isBound(call, "*error*");
        if (!localized) report("AL402", def.name.span);
      } else if (command && !command.locals.has(def.name.name)) {
        report("AL403", def.name.span, { name: def.name.raw, scope: command.name.raw });
      }
    }
    if (call.name !== "setq" || !owner) continue;
    const offset = owner.node.span.start.offset;
    const seen = warned.get(offset) ?? new Set<string>();
    warned.set(offset, seen);
    for (let index = 0; index + 1 < call.args.length; index += 2) {
      const variable = symbol(call.args[index]);
      if (!variable) continue;
      const { name, raw, span } = variable;
      if (seen.has(name) || globals.has(name) || /^\*.+\*$/u.test(name) || isBound(call, name)) continue;
      seen.add(name);
      report("AL401", span, { name: raw, scope: owner.name.raw });
    }
  }
}
