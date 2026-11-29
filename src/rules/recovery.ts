import { form, literalName, string, symbol, unquote } from "../ast-utils.js";
import type { Call, Definition } from "../ast-utils.js";
import { phrase } from "../i18n/index.js";
import { COMMAND_CALLS } from "../knowledge/builtins.js";
import { commandName, mutatesCommand, undoOption } from "../knowledge/commands.js";
import type { Expression } from "../types.js";
import type { RuleContext } from "./context.js";

function sysvarName(argument: Expression | undefined): string | undefined {
  const literal = literalName(argument);
  if (literal) return literal.toUpperCase();
  const variable = symbol(argument);
  return variable ? variable.name : undefined;
}

interface Save {
  variable: string;
  offset: number;
}

function savedValues(calls: readonly Call[]): Map<string, Save[]> {
  const saves = new Map<string, Save[]>();
  for (const { name, args } of calls) {
    if (name !== "setq") continue;
    for (let index = 1; index < args.length; index += 2) {
      const destination = symbol(args[index - 1]);
      const get = form(args[index], "getvar");
      const sysvar = sysvarName(get?.items[1]);
      if (!destination || !sysvar || !get) continue;
      const saved = saves.get(sysvar) ?? [];
      saved.push({ variable: destination.name, offset: get.span.end.offset });
      saves.set(sysvar, saved);
    }
  }
  return saves;
}

function literalKey(value: Expression | undefined, source: string): string | undefined {
  if (!value) return undefined;
  if (value.kind === "string") return JSON.stringify(value.value);
  if (value.kind === "number") return value.numberType + ":" + value.value;
  if (unquote(value)) return source.slice(value.span.start.offset, value.span.end.offset);
  const name = symbol(value)?.name;
  return name === "nil" || name === "t" ? name : undefined;
}

function checkRestoration(
  command: Definition, body: readonly Call[], handler: readonly Call[], { lang, lexed, report }: RuleContext,
) {
  const writes = new Map<string, Call[]>();
  for (const call of body) {
    if (call.name !== "setvar" || !call.args[1]) continue;
    const name = sysvarName(call.args[0]) ?? phrase(lang, "dynamicSysvar");
    const series = writes.get(name) ?? [];
    series.push(call);
    writes.set(name, series);
  }
  if (!writes.size) return;
  const saves = savedValues(body);
  for (const [name, series] of writes) {
    const first = series[0];
    if (!first) continue;
    const saved = new Set(saves.get(name)
      ?.filter(save => save.offset <= first.node.span.start.offset).map(save => save.variable));
    const restores = handler.filter(call => call.name === "setvar" && sysvarName(call.args[0]) === name);
    const hasRestore = restores.some(call => saved.has(symbol(call.args[1])?.name ?? ""));
    const fields = { name, scope: command.name.raw };
    const fix = phrase(lang, "saveRestore", fields);
    if (!hasRestore) {
      report("AL601", first.callee.span, { issue: phrase(lang, "missingRestore", fields), fix });
    }
    const last = series.at(-1);
    const lastValue = literalKey(last?.args[1], lexed.source);
    const hardcoded = restores.filter(call => literalKey(call.args[1], lexed.source) !== undefined);
    if (last && last !== first && lastValue !== undefined && lastValue !== literalKey(first.args[1], lexed.source)) {
      hardcoded.push(last);
    }
    for (const call of hardcoded) {
      report("AL601", call.args[1]?.span ?? call.callee.span, {
        issue: phrase(lang, "constantRestore", fields), fix,
      });
    }
  }
}

const entityMutations = new Set(["entmake", "entmakex", "entmod", "entdel"]);
const vlaMutations = /^(?:vla-(?:put-|add|delete|erase|copy|move|rotate|scale|mirror|array|insert|append|transform|offset|explode|highlight|update|set|attach|detach|reorder|clear|remove|bind|convert|purg|replac)|vlax-put(?:-property)?$)/u;

function mutatesDrawing(call: Call): boolean {
  if (entityMutations.has(call.name) || vlaMutations.test(call.name)) return true;
  if (!COMMAND_CALLS.has(call.name)) return false;
  const command = string(call.args[0]);
  return command !== undefined && mutatesCommand(command.value, call.args.slice(1));
}

interface Mark {
  kind: "begin" | "end";
  key: string;
}

function undoMark(call: Call): Mark | undefined {
  if (call.name === "vla-startundomark" || call.name === "vla-endundomark") {
    return {
      kind: call.name === "vla-startundomark" ? "begin" : "end",
      key: "vla:" + (symbol(call.args[0])?.name ?? ""),
    };
  }
  if (!COMMAND_CALLS.has(call.name)) return undefined;
  const command = string(call.args[0]);
  const option = string(call.args[1]);
  if (!command || !option || commandName(command.value) !== "undo") return undefined;
  const kind = undoOption(option.value);
  return kind ? { kind, key: "undo" } : undefined;
}

function firstUncoveredMutation(body: readonly Call[]): Call | undefined {
  const active = new Map<string, number[]>();
  const ranges: Array<{ start: number; end: number }> = [];
  const mutations: Call[] = [];
  for (const call of body) {
    const mark = undoMark(call);
    if (mark?.kind === "begin") {
      const stack = active.get(mark.key) ?? [];
      stack.push(call.node.span.end.offset);
      active.set(mark.key, stack);
    } else if (mark?.kind === "end") {
      const start = active.get(mark.key)?.pop();
      if (start !== undefined) ranges.push({ start, end: call.node.span.start.offset });
    } else if (mutatesDrawing(call)) {
      mutations.push(call);
    }
  }
  return mutations.find(call => !ranges.some(range =>
    range.start <= call.node.span.start.offset && call.node.span.end.offset <= range.end));
}

export function checkRecovery(context: RuleContext): void {
  const commands = new Map<number, { command: Definition; body: Call[]; handler: Call[] }>();
  const localHandlers = new Map<number, Call[]>();
  for (const call of context.calls) {
    const { owner, definition: def } = call;
    const ownerKey = owner?.node.span.start.offset;
    const body = ownerKey === undefined ? undefined : commands.get(ownerKey);
    if (def?.name.name.startsWith("c:")) {
      commands.set(def.node.span.start.offset, { command: def, body: [], handler: [] });
    } else if (def?.name.name === "*error*" && body?.command.locals.has("*error*")) {
      localHandlers.set(def.node.span.start.offset, body.handler);
    } else if (body) {
      body.body.push(call);
    } else if (ownerKey !== undefined) {
      localHandlers.get(ownerKey)?.push(call);
    }
  }
  for (const { command, body, handler } of commands.values()) {
    checkRestoration(command, body, handler, context);
    const mutation = firstUncoveredMutation(body);
    if (mutation) context.report("AL602", mutation.callee.span, { scope: command.name.raw });
  }
}
