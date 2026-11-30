import { form, literalName, nearestName, symbol, unquote } from "../ast-utils.js";
import { phrase } from "../i18n/index.js";
import { KNOWN_SYSVAR_NAMES, SYSVAR_NAME_CORRECTIONS, SYSVARS } from "../knowledge/sysvars.js";
import type { SysvarType } from "../knowledge/sysvars.js";
import type { Expression, Fix, ListNode } from "../types.js";
import type { RuleContext } from "./context.js";

type ValueType = SysvarType | "other";

const integer = /^[+-]?\d+$/u;
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;

function coerceLiteral(name: string, expected: SysvarType, value: Expression): Fix | undefined {
  let replacement: string;
  if (name === "CECOLOR" && value.kind === "number" && value.numberType === "int") {
    replacement = '"' + value.raw + '"';
  } else if (value.kind === "string" && value.raw === '"' + value.value + '"'
    && ((expected === "int" && integer.test(value.value))
      || (expected === "real" && numeric.test(value.value)))
    && Number.isFinite(Number(value.value))) {
    const number = Number(value.value);
    if (expected === "int" && (number < -2147483648 || number > 2147483647)) return undefined;
    // AutoCAD 2026 accepts ByBlock (-2), ByLayer (-1), and percentages from 0 to 90.
    if (name === "CETRANSPARENCY" && (number < -2 || number > 90)) return undefined;
    replacement = value.value.replace(/^([+-]?)\./u, (_, sign: string) => sign + "0.");
  } else return undefined;
  return { edits: [{ start: value.span.start.offset, end: value.span.end.offset, replacement }] };
}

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

export function checkSysvars({ calls, lang, report, hasSyntaxError }: RuleContext): void {
  const suggestions = new Map<string, string | undefined>();
  for (const call of calls) {
    if (call.name !== "getvar" && call.name !== "setvar") continue;
    const argument = call.args[0];
    const name = literalName(argument)?.toUpperCase();
    if (!argument || !name) continue;
    if (!KNOWN_SYSVAR_NAMES.has(name) && name) {
      if (!suggestions.has(name)) {
        suggestions.set(name, SYSVAR_NAME_CORRECTIONS.get(name) ?? nearestName(name, KNOWN_SYSVAR_NAMES));
      }
      const expected = suggestions.get(name);
      if (expected) report("AL201", argument.span, { name, expected });
    }
    const sysvar = SYSVARS.get(name);
    if (call.name !== "setvar" || !sysvar) continue;
    if (sysvar.readOnly) report("AL203", argument.span, { name });
    const value = call.args[1];
    const actual = value && valueType(value);
    if (actual && actual !== sysvar.type && !(sysvar.type === "real" && actual === "int")) {
      const fix = !sysvar.readOnly && argument.kind === "string" && call.args.length === 2
        && !hasSyntaxError(call.node.span) ? coerceLiteral(name, sysvar.type, value) : undefined;
      report("AL202", value.span, {
        name, expected: phrase(lang, sysvar.type), actual: phrase(lang, actual),
      }, fix);
    }
  }
}
