import { ancestors, contains, form, head, string, symbol, unquote } from "../ast-utils.js";
import type { Call } from "../ast-utils.js";
import { NIL_PRODUCERS } from "../knowledge/builtins.js";
import type { Expression } from "../types.js";
import type { RuleContext } from "./context.js";

const truthTests = new Set(["null", "not", "listp", "numberp", "type", "equal", "eq", "=", "/="]);
const flow = new Set(["if", "and", "or", "cond", "while", "progn", "repeat", "defun", "defun-q", "lambda"]);

function testProtects(test: Expression | undefined, name: string, truthy: boolean): boolean {
  if (symbol(test)?.name === name) return truthy;
  const check = form(test);
  if (!check) return false;
  const op = head(check);
  if (op === "not" || op === "null") return testProtects(check.items[1], name, !truthy);
  if (op === "setq") return truthy && symbol(check.items.at(-2))?.name === name;
  if ((op === "and" && truthy) || (op === "or" && !truthy)) {
    return check.items.slice(1).some(item => testProtects(item, name, truthy));
  }
  if (op === "eq" || op === "equal" || op === "=" || op === "/=") {
    const left = symbol(check.items[1])?.name;
    const right = symbol(check.items[2])?.name;
    return ((left === name && right === "nil") || (right === name && left === "nil"))
      && truthy === (op === "/=");
  }
  return false;
}

interface Use {
  node: Expression;
  guarded: boolean;
}

function uncheckedUse(next: Expression | undefined, name: string): string | undefined {
  if (!next) return undefined;
  const pending: Use[] = [{ node: next, guarded: false }];
  for (let item = pending.pop(); item; item = pending.pop()) {
    if (item.guarded) continue;
    const node = form(item.node);
    if (!node) continue;
    const op = head(node);
    if (!op || ["defun", "defun-q", "lambda", "quote", "function"].includes(op)) continue;
    const args = node.items.slice(1);
    const add = (child: Expression | undefined, guarded = false) => {
      if (child) pending.push({ node: child, guarded });
    };
    const [test] = args;
    if (op === "if" || op === "while") {
      add(test);
      for (const [index, child] of args.slice(1).entries()) {
        add(child, testProtects(test, name, op === "while" || index === 0));
      }
    } else if (op === "and" || op === "or") {
      let guarded = false;
      for (const child of args) {
        add(child, guarded);
        guarded ||= testProtects(child, name, op === "and");
      }
    } else if (op === "cond") {
      let guarded = false;
      for (const clause of args) {
        const [condition, ...body] = form(clause)?.items ?? [];
        add(condition, guarded);
        for (const child of body) add(child, guarded || testProtects(condition, name, true));
        guarded ||= testProtects(condition, name, false);
      }
    } else if (op === "setq") {
      for (let index = 1; index < args.length; index += 2) {
        const value = args[index];
        if (symbol(value)?.name === name) return op;
        add(value);
        if (symbol(args[index - 1])?.name === name) break;
      }
    } else {
      const operands = op === "foreach" ? args.slice(1) : args;
      if (!flow.has(op) && !truthTests.has(op) && operands.some(arg => symbol(arg)?.name === name)) {
        return op;
      }
      for (const child of operands) add(child);
    }
  }
  return undefined;
}

function nextInBlock(call: Call, root: readonly Expression[]): Expression | undefined {
  const parent = call.parent;
  let block = root;
  if (parent) {
    switch (parent.name) {
      case "defun":
      case "defun-q":
      case "foreach":
        block = parent.args.slice(2);
        break;
      case "lambda":
      case "repeat":
      case "while":
        block = parent.args.slice(1);
        break;
      case "progn":
      case "or":
        block = parent.args;
        break;
      case "cond":
        block = parent.args.map(clause => form(clause)?.items ?? [])
          .find(items => items.slice(1).includes(call.node))?.slice(1) ?? [];
        break;
      default:
        return undefined;
    }
  }
  const index = block.indexOf(call.node);
  return index < 0 ? undefined : block[index + 1];
}

function assignmentUse(call: Call, assignment: Call, root: readonly Expression[]): string | undefined {
  const index = assignment.args.indexOf(call.node);
  const variable = index % 2 === 1 ? symbol(assignment.args[index - 1])?.name : undefined;
  if (!variable) return undefined;
  const next = assignment.args[index + 2];
  if (symbol(next)?.name === variable) return "setq";
  if (next) return uncheckedUse(next, variable);
  return uncheckedUse(nextInBlock(assignment, root), variable);
}

function nilUse(call: Call, root: readonly Expression[]): string | undefined {
  const parent = call.parent;
  if (!parent) return undefined;
  if (parent.name === "setq") return assignmentUse(call, parent, root);
  if (parent.name === "foreach" && parent.args[1] === call.node) return undefined;
  if (flow.has(parent.name) || truthTests.has(parent.name)) return undefined;
  return parent.callee.raw;
}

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

export function checkActiveX({ calls, parsed, report }: RuleContext): void {
  for (const call of calls) {
    if (call.name === "vla-get-objectid" && !guardedObjectId(call)) {
      report("AL301", call.callee.span);
    }
    if (NIL_PRODUCERS.has(call.name)) {
      const use = nilUse(call, parsed.forms);
      if (use) report("AL302", call.callee.span, { name: call.callee.raw, use });
    }
  }
}
