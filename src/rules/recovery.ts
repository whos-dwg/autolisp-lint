import {
  bindings, caughtCall, contains, definitionsByOwner, form, functionDesignator, head, literalList,
  literalName, string, symbol, unquote,
} from "../ast-utils.js";
import type { Call, Definition } from "../ast-utils.js";
import { phrase } from "../i18n/index.js";
import { COMMAND_CALLS } from "../knowledge/builtins.js";
import { commandName, mutatesCommand, undoOption } from "../knowledge/commands.js";
import type { Expression } from "../types.js";
import type { RuleContext } from "./context.js";

interface Reference {
  node: Expression | undefined;
  frame: Frame;
}

interface Frame {
  id: number;
  parent?: Frame;
  params: Map<string, Reference>;
  locals: Set<string>;
  handler?: Definition;
  returnTarget?: string;
  definition?: Definition;
  attempt?: UndoAttempt | undefined;
}

interface Guard extends Reference {
  positive: boolean;
  fallthrough?: boolean;
}

interface UndoAttempt extends Reference {
  result?: string | undefined;
}

interface Event {
  call: Call;
  frame: Frame;
  guards: readonly Guard[];
  caught: boolean;
  assignment?: { target: string; value: Reference };
  attempt?: UndoAttempt | undefined;
  handler?: Event[];
  cleanup?: boolean;
}

function boundFrame(name: string, frame: Frame): Frame {
  for (let scope = frame; scope.parent; scope = scope.parent) {
    if (scope.locals.has(name) || scope.params.has(name)) return scope;
  }
  let root = frame;
  while (root.parent) root = root.parent;
  return root;
}

function resolve({ node, frame }: Reference): Reference {
  const name = symbol(node)?.name;
  const bound = name && boundFrame(name, frame).params.get(name);
  return bound ? resolve(bound) : { node, frame };
}

function variableKey(ref: Reference): string | undefined {
  const { node, frame } = resolve(ref);
  const name = symbol(node)?.name;
  return name ? boundFrame(name, frame).id + ":" + name : undefined;
}

function sysvarName(ref: Reference): string | undefined {
  const { node } = resolve(ref);
  return literalName(node)?.toUpperCase();
}

function commandCall(node: Expression | undefined): Call | undefined {
  const list = form(node);
  const callee = symbol(list?.items[0]);
  if (list && callee) return { node: list, name: callee.name, callee, args: list.items.slice(1) };
  return undefined;
}

function executableCall(node: Expression | undefined): Call | undefined {
  const call = commandCall(node);
  return call && (caughtCall(call) ?? call);
}

function literalKey(ref: Reference, source: string): string | undefined {
  const { node } = resolve(ref);
  if (node?.kind === "string") return JSON.stringify(node.value);
  if (node?.kind === "number") return node.numberType + ":" + node.value;
  if (node && unquote(node)) return source.slice(node.span.start.offset, node.span.end.offset);
  const name = symbol(node)?.name;
  return name === "nil" || name === "t" ? name : undefined;
}

function aborts(node: Expression | undefined): boolean {
  let call = commandCall(node);
  while (call?.name === "progn") call = commandCall(call.args.at(-1));
  return call?.name === "exit" || call?.name === "quit";
}

class CommandCalls {
  private frameId = 0;
  private depth = 0;
  private remainingInvocations = 0;
  private readonly stack = new Set<Definition>();
  private readonly expandedHandlers = new WeakMap<Frame, Event[]>();

  constructor(private readonly definitions: ReturnType<typeof definitionsByOwner>) {}

  expand(def: Definition): Event[] {
    const events: Event[] = [];
    const functions = [...this.definitions.values()].reduce((count, scope) => count + scope.size, 0);
    this.remainingInvocations = Math.max(100, functions * 30);
    this.invoke(def, [], undefined, [], events, false);
    return events;
  }

  private invoke(
    def: Definition, args: Reference[], parent: Frame | undefined, guards: readonly Guard[],
    events: Event[], caught: boolean, result?: string, cleanup = false, attempt?: UndoAttempt,
  ): void {
    if (this.stack.has(def) || this.stack.size >= 20 || this.remainingInvocations-- <= 0) return;
    const frame: Frame = { id: this.frameId++, params: new Map(), locals: def.locals, definition: def };
    if (parent) frame.parent = parent;
    frame.attempt = attempt ?? parent?.attempt;
    if (result) frame.returnTarget = result;
    const handler = def.locals.has("*error*") && this.definitions.get(def.node)?.get("*error*");
    if (handler) frame.handler = handler;
    [...def.params].forEach((param, index) => {
      const arg = args[index];
      if (arg) frame.params.set(param, arg);
    });
    this.stack.add(def);
    this.walk(def.node.items.slice(3), frame, guards, events, caught, result, cleanup);
    this.stack.delete(def);
  }

  private handler(frame: Frame): { def: Definition; owner: Frame } | undefined {
    for (let scope: Frame | undefined = frame; scope; scope = scope.parent) {
      if (scope.locals.has("*error*")) return scope.handler && { def: scope.handler, owner: scope };
    }
    return undefined;
  }

  private lookup(name: string, frame: Frame): Definition | undefined {
    for (let scope: Frame | undefined = frame; scope; scope = scope.parent) {
      if (!scope.definition) continue;
      const def = this.definitions.get(scope.definition.node)?.get(name);
      if (def) return def;
    }
    return this.definitions.get(undefined)?.get(name);
  }

  private walk(
    nodes: readonly Expression[], frame: Frame, guards: readonly Guard[],
    events: Event[], caught: boolean, result?: string, cleanup = false,
  ): void {
    if (this.depth >= 256) return;
    this.depth++;
    this.walkExpressions(nodes, frame, guards, events, caught, result, cleanup);
    this.depth--;
  }

  private walkExpressions(
    nodes: readonly Expression[], frame: Frame, guards: readonly Guard[],
    events: Event[], caught: boolean, result?: string, cleanup = false,
  ): void {
    let continuing = guards;
    const walk = (nodes: readonly Expression[], conditions = continuing, target?: string) => {
      this.walk(nodes, frame, conditions, events, caught, target, cleanup);
    };
    const guard = (node: Expression | undefined, positive: boolean): Guard => ({ node, frame, positive });
    for (const [index, node] of nodes.entries()) {
      const call = commandCall(node);
      if (!call) continue;
      const target = index === nodes.length - 1 ? result : undefined;
      const [first, ...rest] = call.args;
      switch (call.name) {
        case "defun": case "defun-q":
        case "quote": case "function": case "lambda": continue;
        case "if": {
          if (first) walk([first]);
          if (rest[0]) walk([rest[0]], [...continuing, guard(first, true)], target);
          if (rest[1]) walk([rest[1]], [...continuing, guard(first, false)], target);
          if (aborts(rest[0]) && aborts(rest[1])) return;
          if (aborts(rest[0])) continuing = [...continuing, { ...guard(first, false), fallthrough: true }];
          if (aborts(rest[1])) continuing = [...continuing, { ...guard(first, true), fallthrough: true }];
          continue;
        }
        case "cond": {
          const prior = [...continuing];
          for (const branch of call.args) {
            const [test, ...body] = form(branch)?.items ?? [];
            if (!test) continue;
            walk([test], prior);
            walk(body, [...prior, guard(test, true)], target);
            prior.push(guard(test, false));
          }
          continue;
        }
        case "and": case "or": {
          const prior = [...continuing];
          for (const arg of call.args) {
            walk([arg], prior);
            prior.push(guard(arg, call.name === "and"));
          }
          continue;
        }
        case "while":
          if (first) walk([first]);
          walk(rest, [...continuing, guard(first, true)]);
          continue;
        case "repeat":
          if (first) walk([first]);
          if (first?.kind !== "number" || first.value > 0) walk(rest);
          continue;
        case "vlax-for": case "foreach":
          if (rest[0]) walk([rest[0]]);
          // Keep the foreach call for recognizing alist restoration in its body.
          events.push({ call, frame, guards: continuing, caught, cleanup });
          walk(rest.slice(1), [...continuing, guard(rest[0], true)]);
          continue;
        case "exit": case "quit":
          return;
        case "setq":
          for (let index = 0; index < call.args.length; index += 2) {
            const target = variableKey({ node: call.args[index], frame });
            const value = call.args[index + 1];
            if (value) walk([value], continuing, target);
            if (target) events.push({ call, frame, guards: continuing, caught, cleanup,
              assignment: { target, value: { node: value, frame } } });
          }
          continue;
        case "progn":
          walk(call.args.slice(0, -1));
          walk(call.args.slice(-1), continuing, target);
          continue;
      }
      walk(call.args);
      const wrapped = caughtCall(call);
      const executed = wrapped ?? call;
      const inCatch = caught || wrapped !== undefined;
      const attempt = call.name === "vl-catch-all-apply" ? { node, frame, result: target } : frame.attempt;
      const handler = this.handler(frame);
      const def = executed.name === "*error*" ? handler?.def : this.lookup(executed.name, frame);
      if (def) {
        const owner = executed.name === "*error*" ? handler?.owner : frame;
        this.invoke(def, executed.args.map(node => ({ node, frame })), owner, continuing,
          events, inCatch, target, cleanup || executed.name === "*error*", attempt);
        continue;
      }
      const callback = functionDesignator(first);
      const lambda = form(callback, "lambda");
      if (lambda && (call.name === "vl-catch-all-apply" || call.name === "mapcar")) {
        walkLambda(this, lambda, call, frame, continuing, events,
          caught || call.name === "vl-catch-all-apply", cleanup, attempt);
      }
      const event: Event = { call: executed, frame, guards: continuing, caught: inCatch, attempt, cleanup };
      if (!cleanup && executed.name === "setvar" && handler) {
        let restores = this.expandedHandlers.get(handler.owner);
        if (!restores) {
          restores = [];
          this.invoke(handler.def, [], handler.owner, [], restores, false, undefined, true);
          this.expandedHandlers.set(handler.owner, restores);
        }
        event.handler = restores;
      }
      events.push(event);
    }

    function walkLambda(
      scanner: CommandCalls, lambda: NonNullable<ReturnType<typeof form>>, call: Call, frame: Frame,
      guards: readonly Guard[], events: Event[], caught: boolean, cleanup: boolean, attempt?: UndoAttempt,
    ): void {
      const { params, locals } = bindings(lambda.items[1]);
      const args = call.name === "vl-catch-all-apply" ? literalList(call.args[1]) ?? [] : [];
      const scope: Frame = { id: scanner.frameId++, params: new Map(), locals, parent: frame, attempt };
      [...params].forEach((name, index) => {
        if (args[index]) scope.params.set(name, { node: args[index], frame });
      });
      scanner.walk(lambda.items.slice(2), scope, guards, events, caught, undefined, cleanup);
    }
  }
}

function savedValue(ref: Reference, definitions: ReadonlyMap<string, Definition>, depth = 0): Reference {
  const value = resolve(ref);
  const call = executableCall(value.node);
  const def = call && definitions.get(call.name);
  if (!call || !def || depth >= 5) return value;
  const frame: Frame = { id: -1 - depth, locals: def.locals, params: new Map(), parent: value.frame };
  [...def.params].forEach((param, index) => frame.params.set(param, { node: call.args[index], frame: value.frame }));
  return savedValue({ node: def.node.items.at(-1), frame }, definitions, depth + 1);
}

function snapshotNames(ref: Reference): string[] {
  const map = form(ref.node, "mapcar");
  const lambda = form(functionDesignator(map?.items[1]), "lambda");
  const param = symbol(form(lambda?.items[1])?.items[0])?.name;
  const pair = form(lambda?.items.at(-1), "cons");
  const get = executableCall(pair?.items[2]);
  if (!param || symbol(pair?.items[1])?.name !== param
    || get?.name !== "getvar" || symbol(get.args[0])?.name !== param) return [];
  const keys = resolve({ node: map?.items[2], frame: ref.frame }).node;
  return (literalList(keys) ?? []).flatMap(item => string(item)?.value.toUpperCase() ?? []);
}

function snapshotRestore(event: Event, sequence: readonly Event[]): string | undefined {
  const { call, frame } = event;
  const pair = savedPair(call, frame);
  if (!pair) return undefined;
  // A foreach executing this setvar must consume the snapshot and supply both halves of the pair.
  for (const { call: loop, frame: loopFrame } of sequence) {
    if (loop.name === "foreach" && loop.node.span.start.offset < call.node.span.start.offset
      && loop.node.span.end.offset >= call.node.span.end.offset
      && pair === variableKey({ node: loop.args[0], frame: loopFrame })) {
      return variableKey({ node: loop.args[1], frame: loopFrame });
    }
  }
  return undefined;
}

function savedPair(call: Call, frame: Frame): string | undefined {
  const key = resolve({ node: call.args[0], frame });
  const value = resolve({ node: call.args[1], frame });
  const pair = variableKey({ ...key, node: form(key.node, "car")?.items[1] });
  if (pair === variableKey({ ...value, node: form(value.node, "cdr")?.items[1] })) return pair;
  return undefined;
}

function checkRestoration(
  command: Definition, body: readonly Event[], definitions: ReadonlyMap<string, Definition>,
  { lang, lexed, report }: RuleContext,
): void {
  const saves = new Map<string, { name: string; guards: Fact[] }>();
  const snapshots = new Map<string, { names: string[]; guards: Fact[] }>();
  const normalRestores = new Set<string>();
  const writes = new Map<string, Event[]>();
  const missing = new Set<string>();
  const alreadyReported = new Set<Call["node"]>();
  for (const event of body) {
    const { call, frame, assignment, handler } = event;
    const facts = guardFacts(event.guards);
    if (impossible(facts)) continue;
    if (assignment) {
      const value = savedValue(assignment.value, definitions);
      const get = executableCall(value.node);
      const name = get?.name === "getvar" && sysvarName({ node: get.args[0], frame: value.frame });
      saves.delete(assignment.target);
      snapshots.delete(assignment.target);
      if (name) saves.set(assignment.target, { name, guards: facts });
      const names = snapshotNames(value);
      if (names.length) snapshots.set(assignment.target, { names, guards: facts });
    }
    if (call.name !== "setvar" || !call.args[1]) continue;
    const literal = sysvarName({ node: call.args[0], frame });
    const destination = variableKey({ node: call.args[1], frame });
    const saved = destination ? saves.get(destination) : undefined;
    if (event.cleanup) {
      const snapshot = snapshotRestore(event, body);
      if (snapshot) for (const name of snapshots.get(snapshot)?.names ?? []) normalRestores.add(name);
      if (literal && saved?.name === literal) normalRestores.add(literal);
      continue;
    }
    // Restoring a pair from an existing snapshot doesn't introduce a statically identifiable write.
    if (!literal && savedPair(call, frame)) continue;
    const name = literal ?? phrase(lang, "dynamicSysvar");
    const series = writes.get(name) ?? [];
    series.push(event);
    writes.set(name, series);
    if (saved?.name === name && implied(saved.guards, facts)) {
      normalRestores.add(name);
      continue;
    }
    normalRestores.delete(name);
    const restores = handler?.filter(item => item.call.name === "setvar") ?? [];
    const hasRestore = restores.some(restore => {
      const [key, value] = restore.call.args;
      const snapshot = snapshotRestore(restore, handler ?? []);
      const collection = snapshot ? snapshots.get(snapshot) : undefined;
      if (collection?.names.includes(name) && implied(collection.guards, facts)) return true;
      const saved = saves.get(variableKey({ node: value, frame: restore.frame }) ?? "");
      return sysvarName({ node: key, frame: restore.frame }) === name
        && saved?.name === name && implied(saved.guards, facts) && !impossible(guardFacts(restore.guards));
    });
    const fields = { name, scope: command.name.raw };
    const fix = phrase(lang, "saveRestore", fields);
    if (!hasRestore && !missing.has(name)) {
      report("AL601", call.callee.span, { issue: phrase(lang, "missingRestore", fields), fix });
      missing.add(name);
    }
    for (const restore of restores) {
      const [key, value] = restore.call.args;
      if (alreadyReported.has(restore.call.node)
        || sysvarName({ node: key, frame: restore.frame }) !== name
        || literalKey({ node: value, frame: restore.frame }, lexed.source) === undefined) continue;
      report("AL601", value?.span ?? restore.call.callee.span, { issue: phrase(lang, "constantRestore", fields), fix });
      alreadyReported.add(restore.call.node);
    }
  }

  for (const [name, series] of writes) {
    const first = series[0];
    const last = series.at(-1);
    if (!first || !last || last === first || normalRestores.has(name)) continue;
    const value = literalKey({ node: last.call.args[1], frame: last.frame }, lexed.source);
    if (value !== undefined && value !== literalKey({ node: first.call.args[1], frame: first.frame }, lexed.source)) {
      const fields = { name, scope: command.name.raw };
      report("AL601", last.call.args[1]?.span ?? last.call.callee.span, {
        issue: phrase(lang, "constantRestore", fields), fix: phrase(lang, "saveRestore", fields),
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



interface Fact {
  key: string;
  positive: boolean;
}

const undoGroup = "undoctl:group";

function undoControlTest(node: Expression | undefined): boolean | undefined {
  const test = form(node);
  const name = test && head(test);
  if (!name || !["=", "eq", "equal", "/=", ">", "<", "zerop"].includes(name)) return undefined;
  const left = test?.items[1];
  const right = test?.items[2];
  const reversed = left?.kind === "number";
  const bit = form(reversed ? right : left, "logand");
  if (!bit) return undefined;
  const mask = bit.items.slice(1).find(arg => arg.kind === "number");
  const get = bit.items.slice(1).map(arg => form(arg, "getvar")).find(Boolean);
  if (mask?.kind !== "number" || mask.value !== 8
    || literalName(get?.items[1])?.toUpperCase() !== "UNDOCTL") return undefined;
  if (name === "zerop") return false;
  const value = reversed ? left : right;
  if (value?.kind !== "number" || (value.value !== 0 && value.value !== 8)) return undefined;
  if (name === ">" || name === "<") return (name === ">") !== reversed && value.value === 0 ? true : undefined;
  return (value.value === 8) !== (name === "/=");
}

function undoFacts(guard: Guard, depth = 0): Fact[] {
  const { node, frame } = resolve(guard);
  if (!node) return [];
  const test = form(node);
  const name = test && head(test);
  if (test && depth < 32 && (name === "not" || name === "null")) {
    return undoFacts({ node: test.items[1], frame, positive: !guard.positive }, depth + 1);
  }
  if (test && depth < 32 && ((name === "and" && guard.positive) || (name === "or" && !guard.positive))) {
    return test.items.slice(1).flatMap(node => undoFacts({ node, frame, positive: guard.positive }, depth + 1));
  }
  const group = undoControlTest(node);
  if (group !== undefined) return [{ key: undoGroup, positive: group === guard.positive }];
  const variable = variableKey({ node, frame });
  return [{ key: variable ?? frame.id + "@" + node.span.start.offset, positive: guard.positive }];
}

function guardFacts(guards: readonly Guard[]): Fact[] {
  return guards.flatMap(guard => undoFacts(guard));
}

function impossible(facts: readonly Fact[]): boolean {
  return facts.some(fact => fact.key.endsWith(":nil") && fact.positive
    || fact.key.endsWith(":t") && !fact.positive);
}

function implied(required: readonly Fact[], known: readonly Fact[]): boolean {
  return required.every(fact => known.some(other => other.key === fact.key && other.positive === fact.positive));
}

function compatible(left: readonly Fact[], right: readonly Fact[]): boolean {
  return !left.some(fact => right.some(other => other.key === fact.key && other.positive !== fact.positive));
}

function branchCases(guards: readonly Guard[]): Fact[][] {
  let paths: Fact[][] = [[]];
  for (const guard of guards) {
    const { node, frame } = resolve(guard);
    const test = guard.positive ? form(node, "or") : form(node, "and");
    if (test && test.items.length > 1 && paths.length * test.items.length <= 32) {
      const options = test.items.slice(1).map(node => undoFacts({ node, frame, positive: guard.positive }));
      paths = paths.flatMap(path => options.map(option => [...path, ...option]));
    } else {
      const facts = undoFacts(guard);
      paths = paths.map(path => [...path, ...facts]);
    }
  }
  return paths;
}

function succeeds(guard: Guard, begin: Event): boolean {
  let { node, frame } = resolve(guard);
  let positive = guard.positive;
  for (let not = form(node, "not") ?? form(node, "null"); not; not = form(node, "not") ?? form(node, "null")) {
    ({ node, frame } = resolve({ node: not.items[1], frame }));
    positive = !positive;
  }
  const test = form(node, "vl-catch-all-error-p");
  const attempt = begin.attempt;
  if (!test || positive || !attempt) return false;
  const result = resolve({ node: test.items[1], frame });
  return result.node === attempt.node && result.frame === attempt.frame
    || attempt.result !== undefined && variableKey(result) === attempt.result;
}

interface PositionedMark {
  event: Event;
  index: number;
  mark: Mark;
  facts: Fact[];
  flag?: string;
  flagSetAt?: number;
}

function returnConfirmsUndo(node: Expression | undefined, begin: Event): boolean {
  if (symbol(node)?.name === "t") return true;
  if (undoControlTest(node) === true) return true;
  const block = form(node);
  if (!block) return false;
  if (head(block) === "progn") return returnConfirmsUndo(block.items.at(-1), begin);
  if (head(block) === "if") {
    const branch = block.items.slice(2).find(item => contains(item, begin.call.node));
    return returnConfirmsUndo(branch, begin);
  }
  return false;
}

function undoFlags(begins: PositionedMark[], body: readonly Event[]): void {
  for (const begin of begins) {
    const { event } = begin;
    const next = body[begin.index + 1];
    const nextAssignment = next?.assignment;
    if (!event.caught && nextAssignment && symbol(nextAssignment.value.node)?.name === "t"
      && implied(guardFacts(next.guards), begin.facts)) {
      begin.flag = nextAssignment.target;
      begin.flagSetAt = begin.index + 1;
      continue;
    }
    if (event.caught) {
      for (let index = begin.index + 1; index < body.length; index++) {
        const later = body[index]!;
        const assignment = later.assignment;
        if (!assignment) continue;
        const setsResult = succeeds({ ...assignment.value, positive: true }, event);
        const setsOnSuccess = symbol(assignment.value.node)?.name === "t"
          && later.guards.some(guard => succeeds(guard, event));
        const earlier = body.slice(0, index).filter(item => item.assignment?.target === assignment.target);
        if (setsResult || (setsOnSuccess && earlier.every(item => symbol(item.assignment?.value.node)?.name === "nil"))) {
          begin.flag = assignment.target;
          begin.flagSetAt = index;
          break;
        }
      }
    } else if (event.frame.returnTarget
      && returnConfirmsUndo(event.frame.definition?.node.items.at(-1), event)) {
      begin.flag = event.frame.returnTarget;
      begin.flagSetAt = begin.index;
    }
  }
}

function localInitializedAfter(
  fact: Fact, begin: PositionedMark, mutation: Event, intervening: readonly Event[],
  earlier: readonly Event[], prerequisites: readonly Fact[],
): boolean {
  if (!fact.positive || !fact.key.includes(":")) return false;
  const separator = fact.key.indexOf(":");
  const id = fact.key.slice(0, separator);
  const name = fact.key.slice(separator + 1);
  if (!name) return false;
  let scope: Frame | undefined = mutation.frame;
  while (scope && String(scope.id) !== id) scope = scope.parent;
  if (!scope?.locals.has(name)) return false;
  const maySet = (event: Event) => event.assignment?.target === fact.key
    && symbol(event.assignment.value.node)?.name !== "nil";
  if (earlier.some(maySet)) return false;
  const setters = intervening.filter(maySet);
  return setters.length > 0 && setters.every(event =>
    implied(prerequisites, guardFacts(event.guards))
    && (!begin.event.caught || event.guards.some(guard => succeeds(guard, begin.event))));
}

function hasExistingGroup(
  path: readonly Fact[], body: readonly Event[], ends: readonly PositionedMark[], before: number,
): boolean {
  return path.some(fact => {
    if (!fact.positive) return false;
    if (fact.key === undoGroup) return true;
    for (let index = before - 1; index >= 0; index--) {
      const event = body[index]!;
      const assignment = event.assignment;
      if (assignment?.target !== fact.key) continue;
      if (!compatible(guardFacts(event.guards), path)) continue;
      return implied(guardFacts(event.guards), path) && undoControlTest(resolve(assignment.value).node) === true
        && !ends.some(end => index < end.index && end.index < before && compatible(end.facts, path));
    }
    return false;
  });
}

function firstUncoveredMutation(body: readonly Event[]): Event | undefined {
  const begins: PositionedMark[] = [];
  const ends: PositionedMark[] = [];
  const mutations: Array<{ event: Event; index: number }> = [];
  for (const [index, event] of body.entries()) {
    const mark = undoMark(event.call);
    if (mark) {
      const key = mark.key.startsWith("vla:")
        ? "vla:" + (variableKey({ node: event.call.args[0], frame: event.frame }) ?? mark.key.slice(4))
        : mark.key;
      const entry = { event, index, mark: { ...mark, key }, facts: guardFacts(event.guards) };
      (mark.kind === "begin" ? begins : ends).push(entry);
    } else if (mutatesDrawing(event.call)) mutations.push({ event, index });
  }
  undoFlags(begins, body);

  for (const { event: mutation, index } of mutations) {
    for (const path of branchCases(mutation.guards)) {
      if (impossible(path)) continue;
      if (hasExistingGroup(path, body, ends, index)) continue;
      const covered = begins.some(begin => {
        if (begin.index >= index) return false;
        const flag = begin.flag;
        const prerequisites = begin.facts.filter(fact => {
          // A helper that skips Begin in an existing group is covered on that branch as well.
          if (!begin.event.caught && fact.key === undoGroup && !fact.positive) return false;
          // A lazily opened group can already be open from a previous loop iteration.
          return !(flag && fact.key === flag && !fact.positive);
        });
        const intervening = body.slice(begin.index + 1, index);
        const initializedInGroup = mutation.cleanup && path.some(fact =>
          localInitializedAfter(fact, begin, mutation, intervening, body.slice(0, begin.index), prerequisites));
        if (!initializedInGroup && !implied(prerequisites, path)) return false;
        const flagTest = flag && implied([{ key: flag, positive: true }], path)
          && (begin.flagSetAt ?? index) < index
          && body.slice(begin.flagSetAt, index).every((event, offset) => offset === 0
            || event.assignment?.target !== flag || !compatible(guardFacts(event.guards), path));
        if (begin.event.caught && !flagTest && !mutation.guards.some(guard => succeeds(guard, begin.event))) {
          return false;
        }
        if (ends.some(end => end.mark.key === begin.mark.key && end.index > begin.index && end.index < index
          && compatible(end.facts, path))) return false;
        const known = [...path, ...begin.facts];
        if (flag) {
          const reset = intervening.some(event => event.assignment?.target === flag
            && symbol(event.assignment.value.node)?.name === "nil"
            && compatible(guardFacts(event.guards), path));
          if (!reset) known.push({ key: flag, positive: true });
        }
        return ends.some(end => {
          if (end.mark.key !== begin.mark.key || end.index <= index) return false;
          // An abort before End isn't a normal exit through this branch.
          const onNormalExit = guardFacts(end.event.guards.filter(guard => !guard.fallthrough));
          return implied(onNormalExit.filter(fact => !(fact.key.endsWith(":t") && fact.positive)), known);
        });
      });
      if (!covered) return mutation;
    }
  }
  return undefined;
}

export function checkRecovery(context: RuleContext): void {
  const scopes = definitionsByOwner(context.calls);
  const definitions = scopes.get(undefined);
  if (!definitions) return;
  const scanner = new CommandCalls(scopes);
  for (const command of definitions.values()) {
    if (!command.name.name.startsWith("c:")) continue;
    const events = scanner.expand(command);
    checkRestoration(command, events, definitions, context);
    const mutation = firstUncoveredMutation(events);
    if (mutation) context.report("AL602", mutation.call.callee.span, { scope: command.name.raw });
  }
}
