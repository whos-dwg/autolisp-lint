import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { fixSource, formatJson, lex, lint, parse } from "../src/index.js";
import type { LintOptions, RuleId } from "../src/index.js";

function verifyFix(source: string, output: string, rules: RuleId[], appliedFixes = rules.length, options?: LintOptions) {
  const file = "example.lsp";
  const fixed = fixSource(source, options, file);
  expect(fixed).toEqual({
    file, output, changed: source !== output, appliedFixes,
    appliedRules: rules, edits: expect.any(Array), result: lint(output, options, file),
  });
  expect(fixSource(output, options, file)).toEqual({
    file, output, changed: false, appliedFixes: 0, appliedRules: [], edits: [], result: fixed.result,
  });
  return fixed.result.diagnostics;
}

describe("safe auto-fix", () => {
  test("AL001 normalizes leading dots without changing signs, exponents, strings, or comments", () => {
    verifyFix(
      '(list .5 -.5 +.5e-2 .5E+2 ".5") ; .5',
      '(list 0.5 -0.5 +0.5e-2 0.5E+2 ".5") ; .5',
      ["AL001"], 4,
    );
  });

  test.each(['(princ "unclosed', "(princ", ";| unclosed", "(. 1)", "(list 1 .)"])(
    "AL001 leaves other syntax errors in %s alone",
    source => {
      const diagnostics = verifyFix(source, source, []);
      expect(diagnostics.some(item => item.id === "AL001")).toBe(true);
      expect(diagnostics.every(item => item.fix === undefined)).toBe(true);
    },
  );

  test("AL002 removes BOM bytes and uses UTF-16 offsets after the BOM", () => {
    const source = '\uFEFF(list "文字😀" .5)\r\n';
    const output = '(list "文字😀" 0.5)\r\n';
    expect([...Buffer.from(source).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect([...Buffer.from(fixSource(source).output).subarray(0, 3)]).toEqual([0x28, 0x6c, 0x69]);
    verifyFix(source, output, ["AL002", "AL001"]);
    expect(fixSource(source + "(list .5)").edits).toEqual([
      { id: "AL002", line: 1, column: 1, before: "<UTF-8 BOM>", after: "" },
      { id: "AL001", line: 2, column: 7, before: ".5", after: "0.5" },
      { id: "AL001", line: 1, column: 14, before: ".5", after: "0.5" },
    ]);
  });

  test("AL102 preserves the exact inner form and leaves other accessors and comment-bearing wrappers alone", () => {
    const unchanged = "(cdr (last pts)) (caar (last pts)) (cadr (last pts))\n"
      + "(car (last pts) extra) (car (last pts extra)) (car (last pts) ; keep\n)\n"
      + "(car ; keep\n (last pts))\n";
    const inner = "(LaSt  ; inner\r\n pts)";
    const diagnostics = verifyFix('(CAR ' + inner + ')\r\n' + unchanged, inner + '\r\n' + unchanged, ["AL102"]);
    expect(diagnostics.filter(item => item.id === "AL102")).toHaveLength(7);
    expect(diagnostics.every(item => item.fix === undefined)).toBe(true);
  });

  test("converges through overlapping last replacements and a leading-dot edit", () => {
    const depth = 12;
    const source = "(car (last ".repeat(depth) + ".5" + "))".repeat(depth);
    const output = "(last ".repeat(depth) + "0.5" + ")".repeat(depth);
    verifyFix(source, output, ["AL001", "AL102"], depth + 1);
    expect(fixSource("(car (last (car (last x))))").edits).toEqual([
      { id: "AL102", line: 1, column: 12, before: "(car (last x))", after: "(last x)" },
      { id: "AL102", line: 1, column: 1, before: "(car (last (last x)))", after: "(last (last x))" },
    ]);
  });

  test("AL103 inserts once after CRLF header comments and blank lines", () => {
    const header = "\r\n; 中文 header\r\n;| block\r\ncomment |;\r\n\r\n";
    const code = "  (vlax-get-acad-object)\r\n(vla-get-color object)\r\n";
    verifyFix(header + code, header + "(vl-load-com)\r\n" + code, ["AL103"]);
    expect(fixSource(header + code).edits).toEqual([
      { id: "AL103", line: 6, column: 1, before: "", after: "(vl-load-com)\r\n" },
    ]);
  });

  test("AL103 handles the first source position and an inline block header", () => {
    verifyFix("(vlax-get-acad-object)", "(vl-load-com)\n(vlax-get-acad-object)", ["AL103"]);
    verifyFix(
      ";| header |;(vlax-get-acad-object)\n",
      ";| header |;\n(vl-load-com)\n(vlax-get-acad-object)\n",
      ["AL103"],
    );
    verifyFix(
      "(car (last (vlax-get-acad-object)))",
      "(vl-load-com)\n(last (vlax-get-acad-object))",
      ["AL102", "AL103"],
    );
  });

  test("strips consecutive BOMs before inserting the initializer", () => {
    verifyFix("\uFEFF\uFEFF(vlax-get-acad-object)", "(vl-load-com)\n(vlax-get-acad-object)", ["AL002", "AL103"], 3);
  });

  test("AL103 preserves an existing initializer and requires manual edits on LT and Mac targets", () => {
    const code = "(vlax-get-acad-object)\n";
    verifyFix("(VL-LOAD-COM)\n" + code, "(VL-LOAD-COM)\n" + code, []);
    for (const target of ["lt", "mac"] as const) verifyFix(code, code, [], 0, { target });
  });

  test("AL202 coerces the specified sysvar literals", () => {
    const source = '(setvar "CECOLOR" 1) (setvar "CETRANSPARENCY" "-1")\n'
      + '(setvar "osmode" "+0") (setvar "TEXTSIZE" "2.5") (setvar "TEXTSIZE" "-.5e1")';
    const output = '(setvar "CECOLOR" "1") (setvar "CETRANSPARENCY" -1)\n'
      + '(setvar "osmode" +0) (setvar "TEXTSIZE" 2.5) (setvar "TEXTSIZE" -0.5e1)';
    expect(verifyFix(source, output, ["AL202"], 5)).toEqual([]);
  });

  test.each(["ByLayer", "-3", "91"])("AL202 leaves invalid transparency strings (%s) for review", value => {
    const source = `(setvar "CETRANSPARENCY" "${value}")`;
    const [diagnostic] = verifyFix(source, source, []);
    expect(diagnostic?.id).toBe("AL202");
    expect(diagnostic?.fix).toBeUndefined();
  });

  test("AL202 leaves DIMDSEP strings and integers unchanged", () => {
    const source = '(setvar "DIMDSEP" "4") (setvar "DIMDSEP" ",") (setvar "DIMDSEP" 4)';
    const diagnostics = verifyFix(source, source, []);
    expect(diagnostics.map(item => item.id)).toEqual(["AL202"]);
    expect(diagnostics[0]?.fix).toBeUndefined();
  });

  test("AL202 leaves expressions, other string sysvars, overflow, and read-only sysvars alone", () => {
    const source = [
      '(setvar "CECOLOR" (getvar "OSMODE")) (setvar "CECOLOR" n)',
      '(setvar "CECOLOR" (quote 1)) (setvar "CLAYER" 1)',
      '(setvar "OSMODE" "0.0") (setvar "OSMODE" " 0") (setvar "OSMODE" "2147483648")',
      '(setvar "TEXTSIZE" "1e999") (setvar "TEXTSIZE" "2.5mm")',
      '(setvar "DATE" "10.5")',
    ].join("\n");
    expect(verifyFix(source, source, []).filter(item => item.id === "AL202")).toHaveLength(9);
  });

  test("AL501 normalizes command and option literals and preserves operand text", () => {
    const layerCommand = '(command "-LAYER" "Make" "Color" "Color" "2" "Layer" "")';
    const source = [
      layerCommand,
      '(command "_-HATCHEDIT" ss "B" "P" "N")',
      '(command ".-LAYER" "Make" "New" "")',
      '(command "-insert" "Tag" p "1" "1" "0")',
      '(command "LINE" p1 p2 "Close")',
      '(command "_.CONVERTPOLY" "Light" ss "")',
      '(command "_.-LAYER" "_New" "Make" "")',
    ].join("\n");
    const output = [
      '(command "_.-LAYER" "_Make" "Color" "_Color" "2" "Layer" "")',
      '(command "_.-HATCHEDIT" ss "_B" "_P" "_N")',
      '(command "_.-LAYER" "_Make" "New" "")',
      '(command "_.-insert" "Tag" p "1" "1" "0")',
      '(command "_.LINE" p1 p2 "_Close")',
      '(command "_.CONVERTPOLY" "_Light" ss "")',
      '(command "_.-LAYER" "_New" "Make" "")',
    ].join("\n");
    verifyFix(source, output, ["AL501"], 13);
    const fixed = fixSource(layerCommand);
    expect(fixed.appliedFixes).toBe(3);
    expect(fixed.edits).toEqual([
      { id: "AL501", line: 1, column: 35, before: "", after: "_" },
      { id: "AL501", line: 1, column: 20, before: "", after: "_" },
      { id: "AL501", line: 1, column: 11, before: "", after: "_." },
    ]);
  });

  test("AL501 leaves non-command strings and parser-recovered command calls alone", () => {
    const source = '(command "^C^C") (command ".") (command "LINE" p .)';
    expect(verifyFix(source, source, []).filter(item => item.id === "AL501")).toHaveLength(3);
  });

  test("leaves other rule diagnostics untouched", () => {
    const source = '(vl-load-com)\n(defun c:demo (/ obj)\n'
      + ' (setq leak (tan 1)) (getvar "ATREQ") (itoa (vla-get-objectid obj)))\n';
    const diagnostics = verifyFix(source, source, []);
    expect(diagnostics.map(item => item.id)).toEqual(["AL401", "AL101", "AL201", "AL301"]);
    expect(diagnostics.every(item => item.fix === undefined)).toBe(true);
  });

  test("respects rule overrides and all inline suppression forms, including a suppressed BOM", () => {
    const unchanged = '\uFEFF; autolisp-lint-disable-line AL002\r\n'
      + '; autolisp-lint-disable-next-line AL001, AL102 -- sample\r\n'
      + '(list .5 (car (last x)))\r\n'
      + '(setvar "CECOLOR" 1) ; autolisp-lint-disable-line AL202\r\n'
      + '; autolisp-lint-disable AL501\r\n'
      + '(command "-LAYER" "Make" "A" "")\r\n'
      + '; autolisp-lint-enable AL501\r\n';
    verifyFix(unchanged + '(command "LINE")\r\n', unchanged + '(command "_.LINE")\r\n', ["AL501"]);
    verifyFix(unchanged + '(command "LINE")\r\n', unchanged + '(command "LINE")\r\n', [], 0, {
      rules: { AL501: "off" },
    });
    verifyFix("\uFEFF(list .5)", "\uFEFF(list 0.5)", ["AL001"], 1, { rules: { AL002: "off", AL001: "info" } });
  });

  test("keeps a next-line ignore attached across AL103 insertion", () => {
    const header = "; Header\n";
    const ignored = '; autolisp-lint-disable-next-line AL202\n(setvar "CECOLOR" 1)\n';
    const code = "(vlax-get-acad-object)\n";
    verifyFix(header + ignored + code, header + "(vl-load-com)\n" + ignored + code, ["AL103"]);
    const inlineBlock = ignored.replace("(setvar", ";| header |; (setvar");
    verifyFix(header + inlineBlock + code, header + "(vl-load-com)\n" + inlineBlock + code, ["AL103"]);
    const ignoredCom = "; autolisp-lint-disable-next-line AL103\n" + code;
    verifyFix(ignoredCom, ignoredCom, []);
    const ignoredBom = "\uFEFF(vlax-get-acad-object) ; autolisp-lint-disable-line AL002\n";
    verifyFix(ignoredBom, ignoredBom, []);
  });

  test("exposes fix edits through lint without adding properties to JSON diagnostics", () => {
    const result = lint("\uFEFF(list .5)");
    expect(result.diagnostics.map(item => item.fix)).toEqual([
      { edits: [], stripBom: true },
      { edits: [{ start: 6, end: 8, replacement: "0.5" }] },
    ]);
    expect(JSON.parse(formatJson([result])).files[0].diagnostics)
      .toEqual(result.diagnostics.map(({ fix, ...item }) => item));
  });
});

const golden = [
  ["bad_chsc_bom", 1], ["bad_cll_cln", 1], ["bad_cv2d_sxx", 0], ["bad_h2a", 1],
  ["bad_incblock", 1], ["bad_layer_director", 1], ["bad_mbp_mbi", 0],
  ["bad_smart_import", 4], ["bad_syntax_and_security", 1], ["clean_modern", 0],
] as const;

describe("fixes on golden fixtures", () => {
  function syntaxCodes(source: string) {
    const lexed = lex(source);
    return [...lexed.errors, ...parse(lexed).errors].map(issue => issue.code);
  }

  test.each(golden)("%s has the expected fixes, no new syntax errors and a stable output", (name, count) => {
    const file = name + ".lsp";
    const source = readFileSync(new URL("./fixtures/" + file, import.meta.url), "utf8");
    const options = { security: true };
    const fixed = fixSource(source, options, file);
    expect(fixed).toMatchObject({ appliedFixes: count, changed: count > 0 });
    expect(syntaxCodes(fixed.output)).toEqual(syntaxCodes(source).filter(code => code !== "leading-dot-float"));
    expect(fixSource(fixed.output, options, file)).toEqual({
      file, output: fixed.output, changed: false, appliedFixes: 0, appliedRules: [], edits: [], result: fixed.result,
    });
  });
});
