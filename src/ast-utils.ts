import type { Expression, ListNode, StringNode, SymbolNode } from "./types.js";

export function symbol(node: Expression | undefined): SymbolNode | undefined {
  return node?.kind === "symbol" ? node : undefined;
}

export function string(node: Expression | undefined): StringNode | undefined {
  return node?.kind === "string" ? node : undefined;
}

export function form(node: Expression | undefined, name?: string): ListNode | undefined {
  if (node?.kind !== "list" || node.tail !== undefined) return undefined;
  return name === undefined || head(node) === name ? node : undefined;
}

export function head(node: ListNode): string | undefined {
  return symbol(node.items[0])?.name;
}

export function unquote(node: Expression | undefined): Expression | undefined {
  return node?.kind === "quote" ? node.expression : form(node, "quote")?.items[1];
}

export function literalName(node: Expression | undefined): string | undefined {
  return string(node)?.value ?? symbol(unquote(node))?.raw;
}

export function functionDesignator(node: Expression | undefined): Expression | undefined {
  return unquote(node) ?? form(node, "function")?.items[1];
}

export function literalList(node: Expression | undefined): readonly Expression[] | undefined {
  const quoted = unquote(node);
  if (symbol(quoted ?? node)?.name === "nil") return [];
  return form(node, "list")?.items.slice(1) ?? form(quoted)?.items;
}

export interface Definition {
  node: ListNode;
  name: SymbolNode;
  params: Set<string>;
  locals: Set<string>;
}

export function bindings(list: Expression | undefined): Pick<Definition, "params" | "locals"> {
  const params = new Set<string>();
  const locals = new Set<string>();
  let names = params;
  for (const item of form(list)?.items ?? []) {
    const name = symbol(item)?.name;
    if (name === "/") names = locals;
    else if (name) names.add(name);
  }
  return { params, locals };
}

export function definition(node: ListNode): Definition | undefined {
  const name = symbol(node.items[1]);
  if (!name || (head(node) !== "defun" && head(node) !== "defun-q")) return undefined;
  return { node, name, ...bindings(node.items[2]) };
}

export interface Call {
  node: ListNode;
  name: string;
  callee: SymbolNode;
  args: Expression[];
  parent?: Call;
  definition?: Definition;
  owner?: Definition;
}

export function caughtCall(call: Call): Call | undefined {
  return call.name === "vl-catch-all-apply" ? appliedCall(call) : undefined;
}

export function appliedCall(call: Call): Call | undefined {
  if (call.name !== "apply" && call.name !== "vl-catch-all-apply") return undefined;
  const callee = symbol(functionDesignator(call.args[0]));
  const args = literalList(call.args[1]);
  if (!callee || !args) return undefined;
  return { ...call, callee, name: callee.name, args: [...args] };
}

const callbacks = new Set([
  "apply", "vl-catch-all-apply", "mapcar", "vl-some", "vl-every",
  "vl-remove-if", "vl-remove-if-not", "vl-sort", "vl-sort-i",
]);

export function callbackName(call: Call): string | undefined {
  if (!callbacks.has(call.name)) return undefined;
  const index = call.name === "vl-sort" || call.name === "vl-sort-i" ? 1 : 0;
  return symbol(functionDesignator(call.args[index]))?.name;
}

export function* assignments(call: Call): Generator<readonly [SymbolNode, Expression]> {
  if (call.name !== "setq") return;
  for (let index = 0; index + 1 < call.args.length; index += 2) {
    const target = symbol(call.args[index]);
    const value = call.args[index + 1];
    if (target && value) yield [target, value];
  }
}

export function localBinding(call: Call, name: string): boolean {
  for (const parent of ancestors(call)) {
    if (parent.definition) {
      return parent.definition.params.has(name) || parent.definition.locals.has(name);
    }
    if (parent.name === "foreach" && name === symbol(parent.args[0])?.name
      && parent.args.slice(2).some(body => contains(body, call.node))) return true;
    if (parent.name === "lambda") {
      const local = bindings(parent.args[0]);
      if (local.params.has(name) || local.locals.has(name)) return true;
    }
  }
  return false;
}

export function definitionsByOwner(fileCalls: readonly Call[]): Map<ListNode | undefined, Map<string, Definition>> {
  const scopes = new Map<ListNode | undefined, Map<string, Definition>>();
  for (const { definition: def, owner } of fileCalls) {
    if (!def) continue;
    const scope = scopes.get(owner?.node) ?? new Map<string, Definition>();
    scope.set(def.name.name, def);
    scopes.set(owner?.node, scope);
  }
  return scopes;
}

interface Pending {
  node: Expression;
  parent?: Call;
}

export function* calls(expressions: readonly Expression[]): Generator<Call> {
  const pending: Pending[] = [];
  function push(nodes: readonly Expression[], parent?: Call) {
    for (let index = nodes.length - 1; index >= 0; index--) {
      const node = nodes[index];
      if (node) pending.push(parent ? { node, parent } : { node });
    }
  }
  push(expressions);
  for (let item = pending.pop(); item; item = pending.pop()) {
    const node = form(item.node);
    if (!node) continue;
    const callee = symbol(node.items[0]);
    if (!callee) {
      // A lambda can appear directly in function position.
      if (form(node.items[0], "lambda")) push(node.items, item.parent);
      continue;
    }
    const args = node.items.slice(1);
    const call: Call = { node, name: callee.name, callee, args };
    const def = definition(node);
    if (def) call.definition = def;
    if (item.parent) {
      call.parent = item.parent;
      const owner = item.parent.definition ?? item.parent.owner;
      if (owner) call.owner = owner;
    }
    yield call;

    switch (call.name) {
      case "quote":
        break;
      case "function":
        if (form(args[0], "lambda")) push(args.slice(0, 1), call);
        break;
      case "defun":
      case "defun-q":
        push(args.slice(2), call);
        break;
      case "lambda":
      case "foreach":
        push(args.slice(1), call);
        break;
      case "cond":
        for (let index = args.length - 1; index >= 0; index--) {
          push(form(args[index])?.items ?? [], call);
        }
        break;
      case "mapcar":
      case "apply":
      case "vl-some":
      case "vl-every":
      case "vl-remove-if":
      case "vl-remove-if-not":
      case "vl-sort":
      case "vl-sort-i": {
        const functionIndex = call.name.startsWith("vl-sort") ? 1 : 0;
        const callback = unquote(args[functionIndex]);
        if (form(callback, "lambda") && callback) args[functionIndex] = callback;
        push(args, call);
        break;
      }
      default:
        push(args, call);
    }
  }
}

export function* ancestors(call: Call): Generator<Call> {
  for (let parent = call.parent; parent; parent = parent.parent) yield parent;
}

export function contains(outer: Expression | undefined, inner: Expression): boolean {
  return outer !== undefined
    && outer.span.start.offset <= inner.span.start.offset
    && outer.span.end.offset >= inner.span.end.offset;
}

export function nearestName(
  value: string, names: Iterable<string>, maxDistance = 2,
): string | undefined {
  let best: string | undefined;
  let distance = maxDistance + 1;
  for (const name of names) {
    if (Math.abs(value.length - name.length) > Math.min(distance, maxDistance)) continue;
    let previous = Array.from({ length: name.length + 1 }, (_, index) => index);
    for (let i = 1; i <= value.length; i++) {
      const row = [i];
      for (let j = 1; j <= name.length; j++) {
        row.push(Math.min(
          (row[j - 1] ?? 0) + 1,
          (previous[j] ?? 0) + 1,
          (previous[j - 1] ?? 0) + Number(value[i - 1] !== name[j - 1]),
        ));
      }
      previous = row;
    }
    const score = previous[name.length] ?? 0;
    if (score < distance || (score === distance && best !== undefined && name < best)) {
      best = name;
      distance = score;
    }
  }
  return best;
}
