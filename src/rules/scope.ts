import { ancestors, assignments, bindings, callbackName, contains, localBinding, symbol } from "../ast-utils.js";
import type { Call, Definition } from "../ast-utils.js";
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

function moduleState(calls: readonly Call[]): Set<string> {
  const loadHelpers = new Set(calls.filter(call => !call.parent && !call.definition).map(call => call.name));
  const state = new Set<string>();
  const resetters = new Map<string, Set<Definition>>();
  const writers = new Map<string, Set<Definition>>();
  for (const call of calls) {
    for (const [target, value] of assignments(call)) {
      const { name } = target;
      if (!call.owner && ![...ancestors(call)].some(parent => parent.name === "lambda")) {
        state.add(name);
      } else if (call.owner && !localBinding(call, name)) {
        if (symbol(value)?.name !== "nil") {
          const owners = writers.get(name) ?? new Set<Definition>();
          owners.add(call.owner);
          writers.set(name, owners);
          continue;
        }
        if (!loadHelpers.has(call.owner.name.name)) continue;
        // A load-time reset can leave an already-nil variable alone.
        const path = [...ancestors(call)];
        if (path.at(-1)?.definition === call.owner && path.slice(0, -1).every(parent =>
          parent.name === "progn" || (parent.name === "if" && symbol(parent.args[0])?.name === name
            && contains(parent.args[1], call.node)))) {
          const owners = resetters.get(name) ?? new Set<Definition>();
          owners.add(call.owner);
          resetters.set(name, owners);
        }
      }
    }
  }
  for (const [name, owners] of resetters) {
    if ([...(writers.get(name) ?? [])].some(owner => !owners.has(owner))) state.add(name);
  }
  return state;
}

function dynamicallyBound(owner: Definition, name: string, callers: ReadonlyMap<string, Call[]>): boolean {
  const pending = [owner];
  const dependents = new Map<Definition, Definition[]>();
  const visited = new Set<Definition>();
  const rooted = new Set<Definition>();
  for (let def = pending.pop(); def; def = pending.pop()) {
    if (visited.has(def)) continue;
    visited.add(def);
    const sites = callers.get(def.name.name);
    if (def.name.name.startsWith("c:") || !sites?.length) return false;
    for (const call of sites) {
      if (!call.owner) return false;
      if (localBinding(call, name)) {
        rooted.add(def);
      } else {
        const targets = dependents.get(call.owner) ?? [];
        targets.push(def);
        dependents.set(call.owner, targets);
        pending.push(call.owner);
      }
    }
  }
  // A recursive cycle must have a path to an actual parameter or local binding.
  for (const def of rooted) {
    for (const dependent of dependents.get(def) ?? []) rooted.add(dependent);
  }
  return rooted.size === visited.size;
}

export function checkScope({ calls, options, report }: RuleContext): void {
  const globals = new Set(options.globals?.map(name => name.toLowerCase()));
  const state = moduleState(calls);
  const functions = new Set(calls.flatMap(call => call.definition ? [call.definition.name.name] : []));
  const callers = new Map<string, Call[]>();
  for (const call of calls) {
    for (const name of new Set([call.name, callbackName(call)])) {
      if (!name || !functions.has(name) || call.definition) continue;
      const sites = callers.get(name) ?? [];
      sites.push(call);
      callers.set(name, sites);
    }
  }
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
    for (const [variable] of assignments(call)) {
      const { name, raw, span } = variable;
      if (seen.has(name) || globals.has(name) || state.has(name) || /^\*.+\*$/u.test(name)
        || localBinding(call, name) || (owner.name.name === "*error*" && isBound(call, name))
        || dynamicallyBound(owner, name, callers)) continue;
      seen.add(name);
      report("AL401", span, { name: raw, scope: owner.name.raw });
    }
  }
}
