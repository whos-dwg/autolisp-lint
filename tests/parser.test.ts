import { describe, expect, test } from "vitest";
import { lex } from "../src/lexer.js";
import { parse } from "../src/parser.js";
import { lint } from "../src/index.js";

describe("parser", () => {
  test("produces quoted and improper lists with precise spans", () => {
    const result = parse(lex("'(A b . C)\r\n(a . b) () ''sym"));
    expect(result.errors).toEqual([]);
    expect(result.forms).toMatchObject([
      { kind: "quote", expression: {
        kind: "list", items: [{ name: "a", raw: "A" }, { name: "b" }], tail: { name: "c" },
      }, span: { start: { offset: 0 }, end: { offset: 10 } } },
      { kind: "list", items: [{ name: "a" }], tail: { name: "b" }, span: { start: { line: 2 } } },
      { kind: "list", items: [] },
      { kind: "quote", expression: { kind: "quote", expression: { name: "sym" } } },
    ]);
  });

  test("recovers after unmatched parentheses, invalid tails, dangling quotes and leading-dot floats", () => {
    const result = parse(lex(") (. a) (a .) (a . b c) (foo ') (x .5) (princ) (bad"));
    expect(result.errors.map(error => error.code)).toEqual([
      "unmatched-close", "misplaced-dot", "malformed-dotted-pair",
      "malformed-dotted-pair", "dangling-quote", "unclosed-list",
    ]);
    expect(result.forms.at(-2)).toMatchObject({ items: [{ name: "princ" }] });
  });

  test("handles deeply nested lists without overflowing the parser or AST walk", () => {
    const depth = 10_000;
    const source = "(list ".repeat(depth) + "1" + ")".repeat(depth);
    expect(lint(source).diagnostics).toEqual([]);
  });

  test("treats literal lists and defun bindings as data, but visits executable lambdas and cond tests", () => {
    const source = "(defun demo (tan / format) '(tan 1) (quote (format 1)) "
      + "(mapcar '(lambda (x) (tan x)) xs) (cond ((format a) (princ))))";
    expect(lint(source).diagnostics.map(diagnostic => diagnostic.message)).toEqual([
      "tan is not a supported AutoLISP function here.",
      "format is not a supported AutoLISP function here.",
    ]);
  });
});
