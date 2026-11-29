import {
  ancestors, assignments, bindings, callbackName, calls, contains, definitionsByOwner, form, functionDesignator, head,
  literalList, literalName, localBinding, string, symbol, unquote,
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
  nonNilSources?: readonly Value[] | undefined;
  entityData?: boolean | undefined;
  dxf?: { data: Value; code: number; entry: boolean } | undefined;
  curveEnd?: { curve: Value; revision: object | undefined } | undefined;
  maybeError?: boolean | undefined;
  identity?: Value | undefined;
  length?: SelectionLength | undefined;
  nonnegativeIndex?: boolean | undefined;
  integerLiteral?: boolean | undefined;
  temporaryPath?: boolean | undefined;
}

interface SelectionLength {
  selection: Value;
  revision: object | undefined;
  offset: number;
}

interface SelectionBound extends SelectionLength {
  minimum: 0 | 1;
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
    nonNilSources: left.truth === false ? right.nonNilSources
      : right.truth === false || left.nonNilSources === right.nonNilSources ? left.nonNilSources : undefined,
    entityData: left.truth === false ? right.entityData
      : right.truth === false ? left.entityData : left.entityData && right.entityData,
    dxf: left.dxf === right.dxf ? left.dxf : undefined,
    curveEnd: left.curveEnd === right.curveEnd ? left.curveEnd : undefined,
    maybeError: left.maybeError || right.maybeError,
    identity: leftIdentity === rightIdentity ? leftIdentity : undefined,
    length: left.length === right.length ? left.length
      : left.literal === 0 && right.length?.offset === 0 ? right.length
      : right.literal === 0 && left.length?.offset === 0 ? left.length : undefined,
    nonnegativeIndex: left.nonnegativeIndex && right.nonnegativeIndex,
    integerLiteral: left.integerLiteral && right.integerLiteral,
    temporaryPath: left.temporaryPath || right.temporaryPath,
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
  return {
    ...result, identity: undefined, nonNilSources: [value, ...result.nonNilSources ?? []],
    dxf: side === 1 && value.dxf?.entry ? { ...value.dxf, entry: false } : result.dxf,
  };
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
  bounds: Map<Value, SelectionBound>;
  revisions: Map<Value, object>;
  polylines: Set<Value>;
  curveRevision?: object | undefined;
  errorHandler?: Definition | undefined;
  terminated?: boolean;
}

interface GuardPaths {
  callee: SymbolNode;
  truthy: readonly Environment[];
  falsy: readonly Environment[];
}

function fork(env: Environment): Environment {
  return {
    values: new Map(env.values), checked: new Set(env.checked),
    bounds: new Map(env.bounds), revisions: new Map(env.revisions),
    polylines: new Set(env.polylines), curveRevision: env.curveRevision,
    errorHandler: env.errorHandler,
  };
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
  env.bounds = new Map([...first.bounds].filter(([index, bound]) =>
    branches.every(branch => branch.bounds.get(index) === bound)));
  env.polylines = new Set([...first.polylines].filter(data => branches.every(branch => branch.polylines.has(data))));
  env.curveRevision = branches.every(path => path.curveRevision === first.curveRevision) ? first.curveRevision : {};
  env.errorHandler = branches.every(branch => branch.errorHandler === first.errorHandler) ? first.errorHandler : undefined;
  for (const branch of branches) {
    for (const [selection, revision] of branch.revisions) {
      env.revisions.set(selection, branches.every(path => path.revisions.get(selection) === revision) ? revision : {});
    }
  }
}

function identity(value: Value): Value {
  return value.identity ?? value;
}

function newlyNonNil(env: Environment, paths: readonly Environment[]): Value[] {
  return [...env.values].flatMap(([name, previous]) => previous.truth !== true && paths.every(path => {
    const next = path.values.get(name);
    return next?.truth === true && identity(next) === identity(previous);
  }) ? [previous] : []);
}

function nonNil(value: Value): Value {
  return { ...value, truth: true, nullable: undefined, identity: identity(value) };
}

function validLength(length: SelectionLength, env: Environment): boolean {
  return env.revisions.get(length.selection) === length.revision;
}

function* testParts(test: Expression): Generator<Expression> {
  const pending = [test];
  for (let part = pending.pop(); part; part = pending.pop()) {
    const conjunction = form(part, "and");
    if (conjunction) pending.push(...conjunction.items.slice(1).reverse());
    else yield part;
  }
}

function stepOf(value: Expression, name: string, operation: string): boolean {
  const step = form(value, operation);
  return step?.items.length === 2 && symbol(step.items[1])?.name === name;
}

const accessors = /^c[ad]+r$/u;
const repeatableReads = new Set(["entget", "assoc", "ssname", "tblsearch", "tblobjname"]);
const nilPredicates = new Set(["not", "null", "listp", "numberp", "atom", "type", "boundp"]);
const comparisons = new Set(["eq", "equal", "=", "/="]);
const numericResults = new Set(["+", "-", "*", "/", "abs", "logand", "logior", "min", "max", "rem", "fix", "float"]);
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
  private readonly bodies = new Map<string, Definition[]>();
  private readonly errorHandlers = new Map<ListNode, Definition>();
  private readonly temporaryDeletes = new Set<SymbolNode>();
  private readonly stack = new Set<ListNode>();
  private readonly unbound = new Map<string, Value>();
  private readonly guardPaths = new WeakMap<Value, GuardPaths>();
  private auditingHandler = false;
  private remainingCalls = 0;
  private depth = 0;

  constructor(private readonly context: RuleContext) {
    this.scopes = definitionsByOwner(context.calls);
    this.definitions = this.scopes.get(undefined) ?? new Map();
    for (const { definition: def } of context.calls) {
      if (!def) continue;
      const definitions = this.bodies.get(def.name.name) ?? [];
      definitions.push(def);
      this.bodies.set(def.name.name, definitions);
      if (def.name.name === "*error*") this.errorHandlers.set(def.node, def);
    }
    const sources = context.calls.filter(call => call.name === "vla-get-objectid");
    this.origins = new Set(sources.map(call => call.callee));
    this.guardedIds = new Set(sources.filter(guardedObjectId).map(call => call.callee));
  }

  check(): ReadonlySet<SymbolNode> {
    const env: Environment = {
      values: new Map(), checked: new Set(), bounds: new Map(), revisions: new Map(), polylines: new Set(),
    };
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
    return this.temporaryDeletes;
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
      if (!this.auditingHandler) {
        for (const arg of args) for (const id of objectIds(arg)) this.riskyIds.add(id);
      }
      return unknown;
    }
    const inner = fork(env);
    inner.checked.clear();
    const bindings = new Set([...def.params, ...def.locals]);
    [...def.params].forEach((name, index) => {
      const value = args[index];
      inner.values.set(name, value && value !== unknown ? value : {});
    });
    // Track nil from API calls, while still knowing the truth value of uninitialized locals.
    for (const name of def.locals) inner.values.set(name, nil);
    this.stack.add(node);
    const value = this.sequence(node.items.slice(head(node) === "lambda" ? 2 : 3), inner, caught);
    this.stack.delete(node);
    if ([...inner.revisions].some(([selection, revision]) => env.revisions.get(selection) !== revision)) {
      env.checked.clear();
    }
    env.revisions = inner.revisions;
    env.curveRevision = inner.curveRevision;
    if (inner.terminated && !caught) env.terminated = true;
    for (const [name, value] of inner.values) {
      if (!bindings.has(name) && value !== env.values.get(name)) {
        env.values.set(name, value);
        env.checked.clear();
      }
    }
    return value;
  }

  private auditErrorHandler(env: Environment): void {
    const handler = env.errorHandler;
    if (!this.context.options.security || this.auditingHandler || !handler
      || ![...env.values.values()].some(value => value.temporaryPath)) return;
    this.auditingHandler = true;
    const budget = this.remainingCalls;
    this.evaluateFunction(handler.node, handler, [], fork(env), false);
    this.remainingCalls = budget;
    this.auditingHandler = false;
  }

  private literal(node: Expression | undefined, depth = 0): Value {
    if (node?.kind === "string" || node?.kind === "number") return {
      truth: true, literal: node.value,
      nonnegativeIndex: node.kind === "number" && Number.isInteger(node.value) && node.value >= 0,
      integerLiteral: node.kind === "number" && node.numberType === "int",
    };
    if (node?.kind === "symbol") return node.name === "nil" ? nil : { truth: true, literal: "'" + node.name };
    if (node?.kind === "list" && depth < 256) {
      return node.items.reduceRight((rest, item) => cons(this.literal(item, depth + 1), rest),
        this.literal(node.tail, depth + 1));
    }
    return nil;
  }

  private variableValue(name: string, env: Environment): Value {
    const bound = env.values.get(name) ?? this.unbound.get(name);
    if (bound) return bound;
    const value: Value = {};
    this.unbound.set(name, value);
    return value;
  }

  private requireNonNil(value: Value, env: Environment): void {
    const pending = [value];
    const required = new Set<Value>();
    for (let next = pending.pop(); next; next = pending.pop()) {
      if (required.has(next) || next.truth === false) continue;
      required.add(next);
      pending.push(...next.nonNilSources ?? []);
    }
    const identities = new Set([...required].map(identity));
    for (const [name, other] of env.values) {
      if (other.truth !== true && identities.has(identity(other))) env.values.set(name, nonNil(other));
    }
  }

  private refine(test: Expression | undefined, env: Environment, positive: boolean, result?: Value): void {
    const op = form(test);
    const paths = result && this.guardPaths.get(result);
    // Use the actual short-circuit paths when later operands may have changed earlier tests.
    if (paths && paths.callee === op?.items[0]) {
      merge(env, positive ? paths.truthy : paths.falsy);
      return;
    }
    if (positive && result?.nonNilSources) this.requireNonNil(result, env);
    const variable = symbol(test);
    if (variable) {
      if (variable.name === "t" || variable.name === "nil") return;
      const value = this.variableValue(variable.name, env);
      if (positive) this.requireNonNil(value, env);
      env.values.set(variable.name, positive ? nonNil(value)
        : { ...value, truth: false, identity: identity(value), temporaryPath: undefined });
      return;
    }
    const name = op && head(op);
    if (!op) return;
    const args = op.items.slice(1);
    if (name === "not" || name === "null") this.refine(args[0], env, !positive);
    else if (name === "setq") this.refine(args.at(-2), env, positive);
    else if ((name === "and" && positive) || (name === "or" && !positive)) {
      for (const part of args) this.refine(part, env, positive);
    } else if (name === "numberp" && positive) {
      this.refine(args[0], env, true);
    } else if (name === "vl-catch-all-error-p" && !positive) {
      const variable = symbol(args[0]);
      const value = variable && env.values.get(variable.name);
      if (!value?.maybeError) return;
      for (const [name, other] of env.values) {
        if (identity(other) === identity(value)) {
          env.values.set(name, { ...other, identity: identity(other), maybeError: undefined });
        }
      }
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
        const polyline = args.findIndex(arg => string(arg)?.value === "POLYLINE");
        if (polyline >= 0) this.refinePolyline(args[1 - polyline], env);
      }
    } else if (positive) {
      const key = readKey(test);
      if (key) env.checked.add(key);
      if (name === "entget" || (name && accessors.test(name))) this.refine(args[0], env, true);
      if (name === "assoc") this.refine(args[1], env, true);
    }
  }

  private refinePolyline(test: Expression | undefined, env: Environment): void {
    const variable = symbol(test);
    const field = variable && env.values.get(variable.name)?.dxf;
    if (field?.code === 0 && !field.entry) {
      env.polylines.add(identity(field.data));
      return;
    }
    const accessor = form(test, "cdr");
    const assoc = form(accessor?.items[1], "assoc");
    const code = assoc?.items[1];
    const record = symbol(assoc?.items[2]);
    const data = record && env.values.get(record.name);
    if (accessor?.items.length === 2 && assoc?.items.length === 3
      && code?.kind === "number" && code.numberType === "int" && code.value === 0 && data?.entityData) {
      env.polylines.add(identity(data));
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
      this.refine(test, path, positive, condition);
      const sources = newlyNonNil(env, [path]);
      let result = positive && !body.length ? nonNil(condition) : this.sequence(body, path, caught);
      if (result.truth !== false && sources.length) {
        result = { ...result, nonNilSources: [...result.nonNilSources ?? [], ...sources] };
      }
      if (!path.terminated) results.push(result);
      outcomes.push(path);
    }
    merge(env, outcomes);
    return results.length ? results.reduce(join) : nil;
  }

  private shortCircuit(callee: SymbolNode, args: readonly Expression[], env: Environment, caught: boolean): Value {
    const and = callee.name === "and";
    const stops: Environment[] = [];
    let fallthrough: Value["nullable"];
    let canContinue = true;
    const branch = fork(env);
    for (const arg of args) {
      const result = this.evaluate(arg, branch, caught);
      if (branch.terminated) {
        canContinue = false;
        break;
      }
      if (result.truth !== and) {
        const stop = fork(branch);
        this.refine(arg, stop, !and, result);
        stops.push(stop);
      }
      if (result.truth === !and) {
        canContinue = false;
        break;
      }
      if (!and) fallthrough = union(fallthrough, result.nullable);
      this.refine(arg, branch, and, result);
    }
    const continues = canContinue ? [branch] : [];
    const truthy = and ? continues : stops;
    const falsy = and ? stops : continues;
    merge(env, [...stops, ...continues]);
    const result: Value = {
      truth: truthy.length ? falsy.length ? undefined : true : false,
      nullable: !and && falsy.length ? fallthrough : undefined,
    };
    this.guardPaths.set(result, { callee, truthy, falsy });
    return result;
  }

  private conditional(args: readonly Expression[], env: Environment, caught: boolean): Value {
    const outcomes: Environment[] = [];
    const values: Value[] = [];
    const next = fork(env);
    let canContinue = true;
    let fallthrough: Value["nullable"];
    for (const clause of args) {
      const [test, ...body] = form(clause)?.items ?? [];
      if (!test) continue;
      const condition = this.evaluate(test, next, caught);
      if (condition.truth !== false) {
        const branch = fork(next);
        this.refine(test, branch, true, condition);
        const value = body.length ? this.sequence(body, branch, caught) : nonNil(condition);
        if (!branch.terminated) values.push(value.truth === true || !fallthrough ? value
          : { ...value, nullable: union(value.nullable, fallthrough) });
        outcomes.push(branch);
      }
      if (condition.truth === true) {
        canContinue = false;
        break;
      }
      if (!body.length) fallthrough = union(fallthrough, condition.nullable);
      this.refine(test, next, false, condition);
    }
    if (canContinue) {
      values.push(fallthrough ? { ...nil, nullable: fallthrough } : nil);
      outcomes.push(next);
    }
    merge(env, outcomes);
    return values.length ? values.reduce(join) : nil;
  }

  private *writes(
    nodes: readonly Expression[], name: string, visited = new Set<ListNode>(), indirect = false,
  ): Generator<{ step?: Expression }> {
    for (const call of calls(nodes)) {
      if (call.owner || localBinding(call, name)) continue;
      const dynamicTarget = call.name === "set" ? symbol(unquote(call.args[0])) : undefined;
      if (call.name === "eval" || (call.name === "set" && (!dynamicTarget || dynamicTarget.name === name))
        || (["foreach", "vlax-for"].includes(call.name) && symbol(call.args[0])?.name === name)) yield {};
      for (const [target, value] of assignments(call)) {
        if (target.name !== name) continue;
        const nested = [...ancestors(call)].some(parent =>
          ["repeat", "while", "foreach", "vlax-for", "lambda"].includes(parent.name));
        yield indirect || nested ? {} : { step: value };
      }
      for (const target of new Set([call.name, callbackName(call)])) {
        if (!target) continue;
        for (const def of this.bodies.get(target) ?? []) {
          if (visited.has(def.node) || def.params.has(name) || def.locals.has(name)) continue;
          visited.add(def.node);
          yield* this.writes(def.node.items.slice(3), name, visited, true);
        }
      }
    }
  }

  private repeatIndices(body: readonly Expression[], env: Environment): string[] {
    return [...env.values].filter(([name, value]) => {
      if (value.literal !== 0 || !value.nonnegativeIndex) return false;
      const writes = [...this.writes(body, name)];
      return !writes.length || (writes.length === 1 && writes[0]?.step && stepOf(writes[0].step, name, "1+"));
    }).map(([name]) => name);
  }

  private whileBounds(
    test: Expression | undefined, body: readonly Expression[], env: Environment,
    revisionsBeforeTest: ReadonlyMap<Value, object>, caught: boolean,
  ): void {
    if (!test) return;
    for (const part of testParts(test)) {
      const comparison = form(part);
      if (comparison?.items.length !== 3) continue;
      const [, left, right] = comparison.items;
      if (head(comparison) === "<") {
        const index = symbol(left)?.name;
        if (!index || [...this.writes([test], index)].length) continue;
        const current = env.values.get(index);
        if (!current?.nonnegativeIndex) continue;
        const writes = [...this.writes(body, index)];
        if (writes.some(write => !write.step || !stepOf(write.step, index, "1+"))) continue;
        const selection = symbol(form(right, "sslength")?.items[1])?.name;
        const count = symbol(right)?.name;
        const boundName = selection ?? count;
        if (!boundName || [...this.writes([test], boundName)].length) continue;
        const length = selection
          ? this.lengthOf(env.values.get(selection) ?? unknown, env, caught)
          : env.values.get(boundName)?.length;
        // A later conjunct can shrink the set after the comparison.
        if (length && (!selection || revisionsBeforeTest.get(length.selection) === length.revision)) {
          env.bounds.set(identity(current), { ...length, offset: length.offset - 1, minimum: 0 });
        }
      } else if (head(comparison) === ">" && right?.kind === "number" && right.value === 0) {
        const index = symbol(left)?.name;
        if (!index || [...this.writes([test], index)].length) continue;
        const writes = [...this.writes(body, index)];
        if (writes.length > 1 || writes.some(write => !write.step || !stepOf(write.step, index, "1-"))) continue;
        const current = env.values.get(index);
        if (current?.length) env.bounds.set(identity(current), { ...current.length, minimum: 1 });
      } else if (head(comparison) === ">=" && right?.kind === "number" && right.value === 0) {
        const decrement = form(left, "setq");
        const index = symbol(decrement?.items[1])?.name;
        const step = decrement?.items[2];
        if (decrement?.items.length !== 3 || !index || !step || !stepOf(step, index, "1-")) continue;
        const writes = [...this.writes([test], index)];
        if (writes.length !== 1 || writes[0]?.step !== step) continue;
        if ([...this.writes(body, index)].length) continue;
        const current = env.values.get(index);
        if (current?.length) env.bounds.set(identity(current), { ...current.length, minimum: 0 });
      }
    }
  }

  private lengthOf(selection: Value, env: Environment, caught: boolean): SelectionLength | undefined {
    if (caught || selection === unknown || selection.truth === false) return undefined;
    const source = identity(selection);
    return { selection: source, revision: env.revisions.get(source), offset: 0 };
  }

  private loop(name: string, args: readonly Expression[], env: Environment, caught: boolean): Value {
    const [test, ...body] = args;
    const revisionsBeforeTest = new Map(env.revisions);
    const variable = name === "foreach" || name === "vlax-for" ? symbol(test) : undefined;
    const value = this.evaluate(variable ? body[0] : test, env, caught);
    const branch = fork(env);
    const length = name === "repeat" ? value.length : undefined;
    const indices = length ? this.repeatIndices(body, branch) : [];
    const boundIteration = (path: Environment, revisions: ReadonlyMap<Value, object>) => {
      if (name === "while") this.whileBounds(test, body, path, revisions, caught);
      if (length) for (const index of indices) {
        const current = path.values.get(index);
        if (current) path.bounds.set(identity(current), { ...length, offset: length.offset - 1, minimum: 0 });
      }
    };
    if (variable) {
      if (value.truth === false) return nil;
      branch.values.set(variable.name, elements(value).reduce(join, unknown));
    } else if (name === "while") {
      if (value.truth === false) return nil;
      this.refine(test, branch, true, value);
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
    boundIteration(branch, revisionsBeforeTest);
    let result = this.sequence(loopBody, branch, caught);
    const paths = [env, branch];
    // A second pass checks uses of values saved by the previous iteration.
    if (!branch.terminated && (name === "while" || name === "repeat" && value.literal !== 1)) {
      const next = fork(branch);
      // Previous-iteration comparisons do not constrain the next test.
      next.bounds = new Map(env.bounds);
      const revisionsBeforeNextTest = new Map(next.revisions);
      const condition = name === "while" ? this.evaluate(test, next, caught) : unknown;
      if (condition.truth !== false) {
        if (name === "while") this.refine(test, next, true, condition);
        boundIteration(next, revisionsBeforeNextTest);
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
      if (variable.name === "pi" && !env.values.has("pi")) return truth;
      return this.variableValue(variable.name, env);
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
      case "defun": case "defun-q": {
        const handler = this.errorHandlers.get(call);
        if (handler && this.context.options.security) {
          env.errorHandler = handler;
          this.auditErrorHandler(env);
        }
        return unknown;
      }
      case "lambda": case "function": return unknown;
      case "exit": case "quit":
        env.terminated = true;
        return nil;
      case "progn": return this.sequence(args, env, caught);
      case "if": return this.branch(args[0], args.slice(1, 2), args.slice(2, 3), env, caught);
      case "cond": return this.conditional(args, env, caught);
      case "and": case "or": return this.shortCircuit(callee, args, env, caught);
      case "while": case "repeat": case "foreach": case "vlax-for": return this.loop(callee.name, args, env, caught);
      case "setq": {
        let value = nil;
        for (let index = 0; index < args.length; index += 2) {
          const target = symbol(args[index]);
          value = this.evaluate(args[index + 1], env, caught);
          if (target) env.values.set(target.name, value === unknown ? {} : value);
          if (target && value.temporaryPath) this.auditErrorHandler(env);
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
          const result = target ? this.apply(target, operands ?? [], evaluated, env, callCaught)
            : lambda ? this.evaluateFunction(lambda, bindings(lambda.items[1]), evaluated, env, callCaught) : unknown;
          return callee.name === "vl-catch-all-apply" && result.curveEnd
            ? { ...result, identity: undefined, maybeError: true } : result;
        }
        break;
      }
    }
    const key = readKey(node);
    const values = args.map(arg => this.evaluate(arg, env, caught));
    const result = this.apply(callee, args, values, env, caught);
    return key && env.checked.has(key) ? nonNil(result) : result;
  }

  private definitionOf(name: string): Definition | undefined {
    let def = this.definitions.get(name);
    for (const owner of this.stack) def = this.scopes.get(owner)?.get(name) ?? def;
    return def;
  }

  private apply(
    callee: SymbolNode, args: readonly Expression[], values: readonly Value[], env: Environment, caught: boolean,
  ): Value {
    const name = callee.name;
    const def = this.definitionOf(name);
    if (def) return this.evaluateFunction(def.node, def, values, env, caught);

    const first = values[0] ?? unknown;
    const second = values[1] ?? unknown;
    if (this.context.options.security) {
      if (name === "vl-filename-mktemp") return { temporaryPath: true };
      if (name === "vl-file-delete" && first.temporaryPath) this.temporaryDeletes.add(callee);
    }
    if (name === "vla-get-objectid") {
      if (!this.auditingHandler) this.origins.add(callee);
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
      const code = first.literal;
      const dxf = second.entityData && first.integerLiteral && (code === 0 || code === 70)
        ? { data: second, code, entry: true } : selection.dxf;
      return {
        ...selection, nullable: union(selection.nullable, second.nullable),
        nonNilSources: [second, ...selection.nonNilSources ?? []], dxf,
      };
    }
    if (name === "not" || name === "null") {
      const paths = this.guardPaths.get(first);
      if (paths && paths.callee === form(args[0])?.items[0]) {
        const result: Value = { truth: first.truth === undefined ? undefined : !first.truth };
        this.guardPaths.set(result, { callee, truthy: paths.falsy, falsy: paths.truthy });
        return result;
      }
      return first.truth === undefined ? unknown : first.truth ? nil : truth;
    }

    const nativeArgument = nativeIdArgument(name, args, values.length);
    const testsNil = comparisons.has(name) && args.some(arg => symbol(arg)?.name === "nil");
    const testsValue = testsNil || nilPredicates.has(name);
    for (const [index, value] of values.entries()) {
      if (!testsValue && !this.auditingHandler) {
        const outcomes = index === nativeArgument ? this.safeIds : this.riskyIds;
        for (const id of objectIds(value)) {
          // A list that contains an ID does not itself satisfy a Long_PTR parameter.
          if (outcomes === this.safeIds && !value.ids?.has(id)) this.riskyIds.add(id);
          else outcomes.add(id);
        }
      }
      const dxf = value.dxf;
      const hasPolylineFlags = dxf?.code === 70 && !dxf.entry && env.polylines.has(identity(dxf.data));
      if (!caught && !this.auditingHandler && strictArgument(name, index) && !hasPolylineFlags) {
        for (const origin of value.nullable ?? []) {
          const uses = this.nilUses.get(origin) ?? new Set<string>();
          uses.add(callee.raw);
          this.nilUses.set(origin, uses);
        }
      }
    }
    if (["entdel", "entmod", "ssadd", "ssdel", "command", "command-s", "vl-cmdf"].includes(name)
      || /^vla-(?:delete|erase)/u.test(name)) env.checked.clear();
    if (["entdel", "entmod", "command", "command-s", "vl-cmdf"].includes(name)
      || /^(?:vla-(?:put-|delete|erase|transformby|scaleentity|mirror|offset|reverse)|vlax-(?:put|invoke))/u.test(name)) {
      env.curveRevision = {};
    }
    if (name === "tblsearch" && string(args[0])?.value.toLowerCase() === "layer" && !this.definitionOf("getvar")) {
      const layer = form(args[1], "getvar");
      if (layer?.items.length === 2 && string(layer.items[1])?.value.toLowerCase() === "clayer") return truth;
    }
    if (name === "vlax-curve-getendparam" && values.length === 1 && first !== unknown) {
      return { curveEnd: { curve: identity(first), revision: env.curveRevision } };
    }
    if (name === "vlax-curve-getdistatparam" && values.length === 2
      && second.curveEnd?.curve === identity(first) && second.curveEnd.revision === env.curveRevision
      && second.truth !== false && !second.maybeError) return truth;
    if (numericResults.has(name)) return truth;
    if (name === "ssadd") return values.length < 2 ? { truth: true } : second;
    if (name === "ssdel" && second !== unknown) env.revisions.set(identity(second), {});
    if (name === "sslength") return { truth: true, length: this.lengthOf(first, env, caught) };
    if (name === "1+" || name === "1-") {
      const step = name === "1+" ? 1 : -1;
      const literal = typeof first.literal === "number" ? first.literal + step : undefined;
      const result: Value = {
        truth: true, literal,
        length: first.length && { ...first.length, offset: first.length.offset + step },
        nonnegativeIndex: first.nonnegativeIndex && (step === 1 || (literal !== undefined && literal >= 0)),
        integerLiteral: first.integerLiteral,
      };
      const bound = env.bounds.get(identity(first));
      if (step === -1 && bound?.minimum === 1) {
        env.bounds.set(result, { ...bound, offset: bound.offset - 1, minimum: 0 });
      }
      return result;
    }
    // A successful length read also establishes the non-nil contract for an
    // incoming parameter. Tracked nullable producers still require a guard.
    if (name === "ssname" && first.truth !== false && !first.nullable) {
      const bound = env.bounds.get(identity(second));
      const needsReal = second.integerLiteral && typeof second.literal === "number" && second.literal > 32767;
      if (!needsReal && bound && bound.offset < 0 && bound.selection === identity(first)
        && validLength(bound, env)) return truth;
    }
    return NIL_PRODUCERS.has(name) ? {
      nullable: new Set([callee]),
      entityData: name === "entget",
      nonNilSources: name === "entget" && !caught ? [first] : undefined,
    } : unknown;
  }
}

export function checkActiveX(context: RuleContext): ReadonlySet<SymbolNode> {
  return new ActiveXFlow(context).check();
}
