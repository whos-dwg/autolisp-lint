import { form, literalName, nearestName, symbol, unquote } from "../ast-utils.js";
import { phrase } from "../i18n/index.js";
import { KNOWN_SYSVAR_NAMES, SYSVARS } from "../knowledge/sysvars.js";
import type { SysvarType } from "../knowledge/sysvars.js";
import type { Expression, ListNode } from "../types.js";
import type { RuleContext } from "./context.js";

type ValueType = SysvarType | "other";

function pointType(list: ListNode, quoted: boolean): ValueType | undefined {
  const items = quoted ? list.items : list.items.slice(1);
  if (list.tail || (items.length !== 2 && items.length !== 3)) return "other";
  for (const item of items) {
    if (item.kind === "number") continue;
    const type = quoted ? "other" : valueType(item);
    if (type === undefined) continue;
    if (type !== "int" && type !== "real") return "other";
  }
  return items.length === 2 ? "point2d" : "point3d";
}

function valueType(node: Expression): ValueType | undefined {
  const literal = unquote(node);
  if (literal) {
    if (literal.kind === "list") return pointType(literal, true);
    if (literal.kind === "string") return "string";
    if (literal.kind === "number") return literal.numberType;
    return "other";
  }
  if (node.kind === "number") return node.numberType;
  if (node.kind === "string") return "string";
  if (["nil", "t"].includes(symbol(node)?.name ?? "")) return "other";
  const list = form(node, "list");
  if (list) return pointType(list, false);
  const read = form(node, "getvar");
  const name = literalName(read?.items[1])?.toUpperCase();
  return name ? SYSVARS.get(name)?.type : undefined;
}

export function checkSysvars({ calls, lang, report }: RuleContext): void {
  const suggestions = new Map<string, string | undefined>();
  for (const call of calls) {
    if (call.name !== "getvar" && call.name !== "setvar") continue;
    const argument = call.args[0];
    const name = literalName(argument)?.toUpperCase();
    if (!argument || !name) continue;
    if (!KNOWN_SYSVAR_NAMES.has(name) && name) {
      if (!suggestions.has(name)) suggestions.set(name, nearestName(name, KNOWN_SYSVAR_NAMES));
      const expected = suggestions.get(name);
      if (expected) report("AL201", argument.span, { name, expected });
    }
    const sysvar = SYSVARS.get(name);
    if (call.name !== "setvar" || !sysvar) continue;
    if (sysvar.readOnly) report("AL203", argument.span, { name });
    const value = call.args[1];
    const actual = value && valueType(value);
    if (actual && actual !== sysvar.type && !(sysvar.type === "real" && actual === "int")) {
      report("AL202", value.span, {
        name, expected: phrase(lang, sysvar.type), actual: phrase(lang, actual),
      });
    }
  }
}
