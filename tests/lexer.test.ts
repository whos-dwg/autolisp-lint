import { describe, expect, test } from "vitest";
import { lex } from "../src/lexer.js";

describe("lexer", () => {
  test("strips BOM before recording one-based coordinates and zero-based offsets", () => {
    const result = lex("\uFEFF; comment\r\n  Foo.Bar\n42");
    expect(result.hasBom).toBe(true);
    expect(result.source).toBe("; comment\r\n  Foo.Bar\n42");
    expect(result.comments).toMatchObject([{ kind: "line", text: "; comment" }]);
    expect(result.tokens).toMatchObject([
      { kind: "symbol", name: "foo.bar", raw: "Foo.Bar", span: {
        start: { offset: 13, line: 2, column: 3 }, end: { offset: 20, line: 2, column: 10 },
      } },
      { kind: "number", value: 42, span: { start: { line: 3, column: 1 } } },
    ]);
    expect(lex("a \uFEFFb").hasBom).toBe(false);
  });

  test("closes a block comment at the first terminator", () => {
    const result = lex("(list ;| outer\n;| inner |; 2) ; line comment");
    expect(result.comments.map(comment => comment.text)).toEqual([";| outer\n;| inner |;", "; line comment"]);
    expect(result.tokens.map(token => token.raw)).toEqual(["(", "list", "2", ")"]);
    expect(result.errors).toEqual([]);
  });

  test("preserves delimiters inside multiline strings and reads AutoLISP escapes", () => {
    const result = lex('"(\\";()\\\\\\n\\r\\t\\e\\101\r\nend)"\nT');
    expect(result.tokens).toMatchObject([
      { kind: "string", value: '(";()\\\n\r\t\x1bA\r\nend)', span: { end: { line: 2, column: 6 } } },
      { kind: "symbol", span: { start: { line: 3, column: 1 } } },
    ]);
    expect(result.comments).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  test("distinguishes numeric types, leading-dot reals, and symbols", () => {
    const result = lex("+1 -32 0.5 -0.5 1.5 1e-3 1.5E+2 1.0 .5 -.5 +.5 . foo.bar + -");
    expect(result.tokens.slice(0, 8)).toMatchObject([
      { value: 1, numberType: "int" }, { value: -32, numberType: "int" },
      { value: 0.5, numberType: "real" }, { value: -0.5, numberType: "real" },
      { value: 1.5, numberType: "real" }, { value: 0.001, numberType: "real" },
      { value: 150, numberType: "real" }, { value: 1, numberType: "real" },
    ]);
    expect(result.errors.map(({ code, raw }) => [code, raw])).toEqual([
      ["leading-dot-float", ".5"], ["leading-dot-float", "-.5"], ["leading-dot-float", "+.5"],
    ]);
    expect(result.tokens.slice(11).map(token => token.kind)).toEqual([".", "symbol", "symbol", "symbol"]);
  });

  test.each([
    ["\r;| no end", "unterminated-block-comment"],
    ['\r"no end\\', "unterminated-string"],
  ])("reports EOF errors with the opening position", (source, code) => {
    expect(lex(source).errors).toMatchObject([{ code, span: { start: { offset: 1, line: 2, column: 1 } } }]);
  });
});
