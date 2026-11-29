import {
  ancestors, bindings, contains, definitionsByOwner, form, functionDesignator, head,
  literalList, literalName, string, symbol, unquote,
} from "../ast-utils.js";
import type { Call, Definition } from "../ast-utils.js";
import { NIL_PRODUCERS, NON_NIL_ARGUMENTS } from "../knowledge/builtins.js";
import type { Expression, ListNode, SymbolNode } from "../types.js";
import type { RuleContext } from "./context.js";


function architectureTest(test: Expression | undefined, truthy: boolean): boolean {
  const check = form(test);
  if (!check) return false;
  const op = head(check);
  if (op === "not" || op === "null") return architectureTest(check.items[1], !truthy);
  if ((op === "and" && truthy) || (op === "or" && !truthy)) {
    return check.items.slice(1).some(item => architectureTest(item, truthy));
  }
  if (!op || !["=", "/=", "equal", "eq", "wcmatch"].includes(op)) return false;
  const [first, second] = check.items.slice(1);
  const source = form(first) ?? form(second);
  const pattern = (string(second) ?? string(first))?.value.toLowerCase();
  if (!source || !pattern) return false;
  const setting = string(source.items[1])?.value.toLowerCase();
  if (!(head(source) === "getvar" && setting === "platform")
    && !(head(source) === "getenv" && setting === "processor_architecture")) return false;
  const matches = truthy !== (op === "/=");
  return matches
    ? /^(?:x86|(?:\*)?32(?:-?bit)?(?:\*)?)$/u.test(pattern)
    : op === "wcmatch" && /^\*(?:64|-64|64-?bit)\*$/u.test(pattern);
}

function guardedObjectId(call: Call): boolean {
  for (const parent of ancestors(call)) {
    if (parent.name === "defun" || parent.name === "defun-q" || parent.name === "lambda") break;
    const [test, yes, no] = parent.args;
    if (parent.name === "if") {
      if (contains(yes, call.node) && architectureTest(test, true)) return true;
      if (contains(no, call.node)) {
        if (architectureTest(test, false)) return true;
        const method = form(test, "vlax-method-applicable-p")?.items[2];
        const methodName = string(method)?.value.toLowerCase() ?? symbol(unquote(method))?.name;
        if (yes && methodName === "getobjectidstring"
          && form(yes, "vla-getobjectidstring")) return true;
      }
    } else if (parent.name === "cond") {
      for (const branch of parent.args) {
        const [condition, ...body] = form(branch)?.items ?? [];
        if (body.some(item => contains(item, call.node)) && architectureTest(condition, true)) return true;
        if (!contains(branch, call.node) && branch.span.end.offset <= call.node.span.start.offset
          && architectureTest(condition, false)) return true;
      }
    } else if (parent.name === "and" || parent.name === "or" || parent.name === "while") {
      const guards = parent.name === "while" ? parent.args.slice(0, 1) : parent.args;
      if (guards.some(part => part.span.end.offset <= call.node.span.start.offset
        && architectureTest(part, parent.name !== "or"))) return true;
    }
  }
  return false;
}


interface Value {
  truth?: boolean | undefined;
  literal?: string | number | undefined;
  nullable?: ReadonlySet<SymbolNode> | undefined;
  ids?: ReadonlySet<SymbolNode> | undefined;
  pair?: readonly [Value, Value] | undefined;
  derivedFrom?: Value | undefined;
  identity?: Value | undefined;
}

const unknown: Value = {};
const nil: Value = { truth: false };
const truth: Value = { truth: true };

function union<T>(left: ReadonlySet<T> | undefined, right: ReadonlySet<T> | undefined) {
  return left && right ? new Set([...left, ...right]) : left ?? right;
}

function join(left: Value, right: Value): Value {
  return joinAtDepth(left, right, 0);
}

function joinAtDepth(left: Value, right: Value, depth: number): Value {
  if (left === right) return left;
  const leftIdentity = left.identity ?? left;
  const rightIdentity = right.identity ?? right;
  return {
    truth: left.truth === right.truth ? left.truth : undefined,
    literal: left.literal === right.literal ? left.literal : undefined,
    nullable: union(left.nullable, right.nullable),
    ids: union(left.ids, right.ids),
    derivedFrom: left.truth === false ? right.derivedFrom
      : right.truth === false || left.derivedFrom === right.derivedFrom ? left.derivedFrom : undefined,
    identity: leftIdentity === rightIdentity ? leftIdentity : undefined,
    pair: left.pair && right.pair && depth < 64
      ? [joinAtDepth(left.pair[0], right.pair[0], depth + 1), joinAtDepth(left.pair[1], right.pair[1], depth + 1)]
      : left.pair ?? right.pair,
  };
}

function cons(first: Value, rest: Value): Value {
  return { truth: true, pair: [first, rest] };
}

function list(items: readonly Value[]): Value {
  return items.reduceRight((rest, first) => cons(first, rest), nil);
}

function access(value: Value, side: 0 | 1): Value {
  const selected = value.pair?.[side] ?? (value.truth === false ? nil : unknown);
  const result = value.nullable ? join(selected, { nullable: value.nullable }) : selected;
  return { ...result, derivedFrom: value, identity: undefined };
}

function elements(value: Value): Value[] {
  const items: Value[] = [];
  for (let cell = value.pair; cell; cell = cell[1].pair) items.push(cell[0]);
  return items;
}

function* objectIds(value: Value): Generator<SymbolNode> {
  const values = [value];
  for (let next = values.pop(); next; next = values.pop()) {
    if (next.ids) yield* next.ids;
    if (next.pair) values.push(...next.pair);
  }
}

interface Environment {
  values: Map<string, Value>;
  checked: Set<string>;
  terminated?: boolean;
}

function fork(env: Environment): Environment {
  return { values: new Map(env.values), checked: new Set(env.checked) };
}

function merge(env: Environment, branches: readonly Environment[]): void {
  branches = branches.filter(branch => !branch.terminated);
  const first = branches[0];
  if (!first) {
    env.terminated = true;
    return;
  }
  const names = new Set(branches.flatMap(branch => [...branch.values.keys()]));
  env.values = new Map([...names].map(name => [
    name, branches.map(branch => branch.values.get(name) ?? unknown).reduce(join),
  ]));
  env.checked = new Set([...first.checked].filter(key => branches.every(branch => branch.checked.has(key))));
}

const accessors = /^c[ad]+r$/u;
const repeatableReads = new Set(["entget", "assoc", "ssname", "tblsearch", "tblobjname"]);
const nilPredicates = new Set(["not", "null", "listp", "numberp", "atom", "type", "boundp"]);
const comparisons = new Set(["eq", "equal", "=", "/="]);
const invokedMethods = new Set(["vlax-invoke", "vlax-invoke-method"]);
const nativeIdParameters = new Map([
  ["objectidtoobject", [2, 1]],
  ["getblockattributevalue2", [5, 4]],
  ["setblockattributevalue2", [6, 4]],
  ["setblocktablerecordid", [5, 3]],
  ["setblocktablerecordid2", [6, 4]],
  ["settextstyleid", [3, 2]],
]);

function strictArgument(name: string, index: number): boolean {
  if (name === "ssadd") return true;
  if (name === "entget") return index === 0;
  if (name === "trans") return index < 3;
  if (name === "vlax-curve-getclosestpointto") return index < 2;
  if (name === "vlax-curve-getclosestpointtoprojection") return index < 3;
  return NON_NIL_ARGUMENTS.has(name) || /^(?:vla-|vlax-(?:get|put|invoke|curve-))/u.test(name);
}

function nativeIdArgument(name: string, args: readonly Expression[], arity: number): number | undefined {
  if (!name.startsWith("vla-") && !invokedMethods.has(name)) return undefined;
  const indirect = invokedMethods.has(name);
  const method = indirect ? literalName(args[1])?.toLowerCase() : name.replace(/^vla-/u, "");
  const length = arity - Number(indirect);
  const [expected, parameter] = nativeIdParameters.get(method ?? "") ?? [];
  if (parameter !== undefined && length === expected) return parameter + Number(indirect);
  if (method === "getblockattributevalue" || method === "setblockattributevalue") {
    const offset = length - (method === "getblockattributevalue" ? 1 : 2);
    if (offset === 1 || offset === 3) return offset + Number(indirect);
  }
  return undefined;
}

// Only repeatable reads qualify as equivalent tests. Selection and UI queries are fresh calls.
function readKey(node: Expression | undefined, depth = 0): string | undefined {
  const variable = symbol(node);
  if (variable) return variable.name;
  const quoted = unquote(node);
  const atom = quoted ?? node;
  if (atom?.kind === "number" || atom?.kind === "string") return atom.raw;
  if (quoted?.kind === "symbol") return "'" + quoted.name;
  const op = form(node);
  const name = op && head(op);
  if (!op || !name || depth >= 32 || !(repeatableReads.has(name) || accessors.test(name))) return undefined;
  const keys = op.items.slice(1).map(arg => readKey(arg, depth + 1));
  if (keys.every(key => key !== undefined)) return "(" + [name, ...keys].join(" ") + ")";
  return undefined;
}

class ActiveXFlow {
  private readonly definitions: Map<string, Definition>;
  private readonly scopes: ReturnType<typeof definitionsByOwner>;
  private readonly guardedIds: Set<SymbolNode>;
  private readonly origins: Set<SymbolNode>;
  private readonly safeIds = new Set<SymbolNode>();
  private readonly riskyIds = new Set<SymbolNode>();
  private readonly nilUses = new Map<SymbolNode, Set<string>>();
  private readonly stack = new Set<ListNode>();
  private remainingCalls = 0;
  private depth = 0;

  constructor(private readonly context: RuleContext) {
    this.scopes = definitionsByOwner(context.calls);
    this.definitions = this.scopes.get(undefined) ?? new Map();
    const sources = context.calls.filter(call => call.name === "vla-get-objectid");
    this.origins = new Set(sources.map(call => call.callee));
    this.guardedIds = new Set(sources.filter(guardedObjectId).map(call => call.callee));
  }

  check(): void {
    const env: Environment = { values: new Map(), checked: new Set() };
    this.remainingCalls = this.context.calls.length;
    this.sequence(this.context.parsed.forms, env, false);
    // Also analyze uncalled entry points. Calls within the file supply more precise parameter values.
    for (const def of this.definitions.values()) {
      this.remainingCalls = this.context.calls.length;
      this.evaluateFunction(def.node, def, [], fork(env), false);
    }
    for (const origin of this.origins) {
      if (!this.guardedIds.has(origin) && (this.riskyIds.has(origin) || !this.safeIds.has(origin))) {
        this.context.report("AL301", origin.span);
      }
    }
    for (const [origin, uses] of this.nilUses) {
      this.context.report("AL302", origin.span, { name: origin.raw, use: [...uses].join(", ") });
    }
  }

  private sequence(nodes: readonly Expression[], env: Environment, caught: boolean): Value {
    let value = nil;
    for (const node of nodes) {
      if (env.terminated) break;
      value = this.evaluate(node, env, caught);
    }
    return value;
  }

  private evaluateFunction(
    node: ListNode, def: Pick<Definition, "params" | "locals">,
    args: readonly Value[], env: Environment, caught: boolean,
  ): Value {
    if (this.stack.has(node) || this.stack.size >= 20 || this.remainingCalls-- <= 0) {
      for (const arg of args) for (const id of objectIds(arg)) this.riskyIds.add(id);
      return unknown;
    }
    const inner = fork(env);
    inner.checked.clear();
    const bindings = new Set([...def.params, ...def.locals]);
    [...def.params].forEach((name, index) => inner.values.set(name, args[index] ?? unknown));
    // Track nil from API calls, while still knowing the truth value of uninitialized locals.
    for (const name of def.locals) inner.values.set(name, nil);
    this.stack.add(node);
    const value = this.sequence(node.items.slice(head(node) === "lambda" ? 2 : 3), inner, caught);
    this.stack.delete(node);
    if (inner.terminated && !caught) env.terminated = true;
    for (const [name, value] of inner.values) {
      if (!bindings.has(name) && value !== env.values.get(name)) {
        env.values.set(name, value);
        env.checked.clear();
      }
    }
    return value;
  }

  private literal(node: Expression | undefined, depth = 0): Value {
    if (node?.kind === "string" || node?.kind === "number") return { truth: true, literal: node.value };
    if (node?.kind === "symbol") return node.name === "nil" ? nil : { truth: true, literal: "'" + node.name };
    if (node?.kind === "list" && depth < 256) {
      return node.items.reduceRight((rest, item) => cons(this.literal(item, depth + 1), rest),
        this.literal(node.tail, depth + 1));
    }
    return nil;
  }

  private refine(test: Expression | undefined, env: Environment, positive: boolean): void {
    const variable = symbol(test);
    if (variable) {
      const value = env.values.get(variable.name) ?? unknown;
      if (positive && value.nullable) {
        let checked: Value | undefined = value;
        while (checked?.nullable) {
          const identity: Value = checked.identity ?? checked;
          for (const [name, other] of env.values) {
            if (other.nullable && (other.identity ?? other) === identity) {
              env.values.set(name, { ...other, truth: true, nullable: undefined, identity });
            }
          }
          checked = checked.derivedFrom;
        }
      }
      env.values.set(variable.name, {
        ...value, truth: positive, nullable: positive ? undefined : value.nullable, identity: value.identity ?? value,
      });
      return;
    }
    const op = form(test);
    const name = op && head(op);
    if (!op) return;
    const args = op.items.slice(1);
    if (name === "not" || name === "null") this.refine(args[0], env, !positive);
    else if (name === "setq") this.refine(args.at(-2), env, positive);
    else if ((name === "and" && positive) || (name === "or" && !positive)) {
      for (const part of args) this.refine(part, env, positive);
    } else if (name === "numberp" && positive) {
      this.refine(args[0], env, true);
    } else if (name === "member" && positive) {
      const items = form(unquote(args[1]))?.items;
      if (items?.length && items.every(item => item.kind === "string" || item.kind === "number")) {
        this.refine(args[0], env, true);
      }
    } else if (name && comparisons.has(name)) {
      const nilIndex = args.findIndex(arg => symbol(arg)?.name === "nil");
      if (args.length === 2 && nilIndex >= 0) {
        this.refine(args[1 - nilIndex], env, positive === (name === "/="));
      } else if (args.length === 2 && positive !== (name === "/=")
        && args.some(arg => arg.kind === "string" || arg.kind === "number" || symbol(arg)?.name === "t")) {
        for (const part of args) this.refine(part, env, true);
      }
    } else if (positive) {
      const key = readKey(test);
      if (key) env.checked.add(key);
      if (name === "entget" || (name && accessors.test(name))) this.refine(args[0], env, true);
      if (name === "assoc") this.refine(args[1], env, true);
    }
  }

  private branch(
    test: Expression | undefined, yes: readonly Expression[], no: readonly Expression[],
    env: Environment, caught: boolean,
  ): Value {
    const condition = this.evaluate(test, env, caught);
    const outcomes: Environment[] = [];
    const results: Value[] = [];
    for (const [positive, body] of [[true, yes], [false, no]] as const) {
      if (condition.truth === !positive) continue;
      const path = fork(env);
      this.refine(test, path, positive);
      const result = positive && !body.length ? condition : this.sequence(body, path, caught);
      if (!path.terminated) results.push(result);
      outcomes.push(path);
    }
    merge(env, outcomes);
    return results.length ? results.reduce(join) : nil;
  }

  private shortCircuit(args: readonly Expression[], env: Environment, caught: boolean, and: boolean): Value {
    const outcomes: Environment[] = [];
    let canContinue = true;
    const branch = fork(env);
    for (const arg of args) {
      const result = this.evaluate(arg, branch, caught);
      if (result.truth !== and) {
        const stop = fork(branch);
        this.refine(arg, stop, !and);
        outcomes.push(stop);
      }
      if (result.truth === !and) {
        canContinue = false;
        break;
      }
      this.refine(arg, branch, and);
    }
    const canStop = outcomes.length > 0;
    if (canContinue) outcomes.push(branch);
    merge(env, outcomes);
    return canContinue && canStop ? unknown : canContinue === and ? truth : nil;
  }

  private conditional(args: readonly Expression[], env: Environment, caught: boolean): Value {
    const outcomes: Environment[] = [];
    const values: Value[] = [];
    const next = fork(env);
    let canContinue = true;
    for (const clause of args) {
      const [test, ...body] = form(clause)?.items ?? [];
      if (!test) continue;
      const condition = this.evaluate(test, next, caught);
      if (condition.truth !== false) {
        const branch = fork(next);
        this.refine(test, branch, true);
        const value = body.length ? this.sequence(body, branch, caught) : condition;
        if (!branch.terminated) values.push(value);
        outcomes.push(branch);
      }
      if (condition.truth === true) {
        canContinue = false;
        break;
      }
      this.refine(test, next, false);
    }
    if (canContinue) {
      values.push(nil);
      outcomes.push(next);
    }
    merge(env, outcomes);
    return values.length ? values.reduce(join) : nil;
  }

  private loop(name: string, args: readonly Expression[], env: Environment, caught: boolean): Value {
    const [test, ...body] = args;
    const variable = name === "foreach" || name === "vlax-for" ? symbol(test) : undefined;
    const value = this.evaluate(variable ? body[0] : test, env, caught);
    const branch = fork(env);
    if (variable) {
      if (value.truth === false) return nil;
      branch.values.set(variable.name, elements(value).reduce(join, unknown));
    } else if (name === "while") {
      if (value.truth === false) return nil;
      this.refine(test, branch, true);
    } else {
      if (value.literal === 0) return nil;
      // In (repeat (if selection (sslength selection) 0) ...), an iteration implies selection exists.
      const count = form(test, "if");
      const whenFalse = count?.items[3];
      const whenTrue = count?.items[2];
      if (whenFalse?.kind === "number" && whenFalse.value === 0) this.refine(count?.items[1], branch, true);
      if (whenTrue?.kind === "number" && whenTrue.value === 0) this.refine(count?.items[1], branch, false);
    }
    const loopBody = variable ? body.slice(1) : body;
    let result = this.sequence(loopBody, branch, caught);
    const paths = [env, branch];
    // A second pass checks uses of values saved by the previous iteration.
    if (!branch.terminated && (name === "while" || name === "repeat" && value.literal !== 1)) {
      const next = fork(branch);
      const condition = name === "while" ? this.evaluate(test, next, caught) : unknown;
      if (condition.truth !== false) {
        if (name === "while") this.refine(test, next, true);
        result = join(result, this.sequence(loopBody, next, caught));
        paths.push(next);
      }
    }
    merge(env, paths);
    if (name === "while") this.refine(test, env, false);
    return join(result, nil);
  }

  private evaluate(node: Expression | undefined, env: Environment, caught: boolean): Value {
    if (this.depth >= 256) return unknown;
    this.depth++;
    const result = this.evaluateExpression(node, env, caught);
    this.depth--;
    return result;
  }

  private evaluateExpression(node: Expression | undefined, env: Environment, caught: boolean): Value {
    if (!node) return nil;
    const variable = symbol(node);
    if (variable) {
      if (variable.name === "nil") return nil;
      if (variable.name === "t") return truth;
      return env.values.get(variable.name) ?? unknown;
    }
    const quoted = unquote(node);
    if (quoted || node.kind === "string" || node.kind === "number") return this.literal(quoted ?? node);
    const call = form(node);
    if (!call) return unknown;
    const [calleeNode, ...args] = call.items;
    const callee = symbol(calleeNode);
    if (!callee) {
      const lambda = form(calleeNode, "lambda");
      if (lambda) return this.evaluateFunction(lambda, bindings(lambda.items[1]),
        args.map(arg => this.evaluate(arg, env, caught)), env, caught);
      return unknown;
    }
    switch (callee.name) {
      case "defun": case "defun-q": case "lambda": case "function": return unknown;
      case "exit": case "quit":
        env.terminated = true;
        return nil;
      case "progn": return this.sequence(args, env, caught);
      case "if": return this.branch(args[0], args.slice(1, 2), args.slice(2, 3), env, caught);
      case "cond": return this.conditional(args, env, caught);
      case "and": case "or": return this.shortCircuit(args, env, caught, callee.name === "and");
      case "while": case "repeat": case "foreach": case "vlax-for": return this.loop(callee.name, args, env, caught);
      case "setq": {
        let value = nil;
        for (let index = 0; index < args.length; index += 2) {
          const target = symbol(args[index]);
          value = this.evaluate(args[index + 1], env, caught);
          if (target) env.values.set(target.name, value);
          env.checked.clear();
        }
        return value;
      }
      case "apply": case "vl-catch-all-apply": {
        const callback = functionDesignator(args[0]);
        const target = symbol(callback);
        const lambda = form(callback, "lambda");
        if (target || lambda) {
          const operands = literalList(args[1]);
          const evaluated = elements(this.evaluate(args[1], env, caught));
          const callCaught = caught || callee.name === "vl-catch-all-apply";
          if (target) return this.apply(target, operands ?? [], evaluated, env, callCaught);
          if (lambda) return this.evaluateFunction(lambda, bindings(lambda.items[1]), evaluated, env, callCaught);
        }
        break;
      }
    }
    const key = readKey(node);
    const values = args.map(arg => this.evaluate(arg, env, caught));
    const result = this.apply(callee, args, values, env, caught);
    return key && env.checked.has(key) ? { ...result, nullable: undefined, truth: true } : result;
  }

  private apply(
    callee: SymbolNode, args: readonly Expression[], values: readonly Value[], env: Environment, caught: boolean,
  ): Value {
    const name = callee.name;
    let def = this.definitions.get(name);
    for (const owner of this.stack) def = this.scopes.get(owner)?.get(name) ?? def;
    if (def) return this.evaluateFunction(def.node, def, values, env, caught);

    const first = values[0] ?? unknown;
    const second = values[1] ?? unknown;
    if (name === "vla-get-objectid") {
      this.origins.add(callee);
      return { truth: true, ids: new Set([callee]) };
    }
    if (name === "list") return list(values);
    if (name === "cons") return cons(first, second);
    if (name === "append") {
      const last = values.at(-1) ?? nil;
      const appended = values.slice(0, -1).reduceRight((tail, value) =>
        elements(value).reduceRight((rest, item) => cons(item, rest), tail), last);
      const nullable = values.some(value => value.truth === true) ? undefined
        : values.reduce<ReadonlySet<SymbolNode> | undefined>((origins, value) => union(origins, value.nullable), undefined);
      return { ...appended, nullable, truth: nullable ? undefined : appended.truth };
    }
    if (name === "reverse") {
      const reversed = list(elements(first).reverse());
      return first.pair ? reversed : { ...first };
    }
    if (accessors.test(name)) {
      return [...name.slice(1, -1)].reduceRight((value, part) => access(value, part === "a" ? 0 : 1), first);
    }
    if (name === "nth" && typeof first.literal === "number") {
      return elements(second)[first.literal] ?? { nullable: second.nullable };
    }
    if (name === "assoc") {
      const matches = elements(second).filter(pair => first.literal === undefined
        || pair.pair?.[0].literal === undefined || pair.pair[0].literal === first.literal);
      const selection = matches.length ? matches.reduce(join) : unknown;
      return { ...selection, nullable: union(selection.nullable, second.nullable), derivedFrom: second };
    }
    if (name === "not" || name === "null") {
      return first.truth === undefined ? unknown : first.truth ? nil : truth;
    }

    const nativeArgument = nativeIdArgument(name, args, values.length);
    const testsNil = comparisons.has(name) && args.some(arg => symbol(arg)?.name === "nil");
    const testsValue = testsNil || nilPredicates.has(name);
    for (const [index, value] of values.entries()) {
      if (!testsValue) {
        const outcomes = index === nativeArgument ? this.safeIds : this.riskyIds;
        for (const id of objectIds(value)) {
          // A list that contains an ID does not itself satisfy a Long_PTR parameter.
          if (outcomes === this.safeIds && !value.ids?.has(id)) this.riskyIds.add(id);
          else outcomes.add(id);
        }
      }
      if (!caught && strictArgument(name, index)) {
        for (const origin of value.nullable ?? []) {
          const uses = this.nilUses.get(origin) ?? new Set<string>();
          uses.add(callee.raw);
          this.nilUses.set(origin, uses);
        }
      }
    }
    if (["entdel", "entmod", "ssadd", "ssdel", "command", "command-s", "vl-cmdf"].includes(name)
      || /^vla-(?:delete|erase)/u.test(name)) env.checked.clear();
    return NIL_PRODUCERS.has(name) ? {
      nullable: new Set([callee]),
      derivedFrom: name === "entget" && !caught ? first : undefined,
    } : unknown;
  }
}

export function checkActiveX(context: RuleContext): void {
  new ActiveXFlow(context).check();
}
