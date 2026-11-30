import { describe, expect, test } from "vitest";
import { lint, listRules } from "../../src/index.js";
import type { LintOptions, RuleId } from "../../src/index.js";
import { KNOWN_SYSVAR_NAMES, SYSVARS } from "../../src/knowledge/sysvars.js";

function findings(id: RuleId, source: string, options?: LintOptions) {
  return lint(source, options).diagnostics.filter(diagnostic => diagnostic.id === id);
}

describe("syntax, unsupported functions and system variables", () => {
  test("lists all 19 unique rule IDs and the approved default severities", () => {
    const rules = listRules();
    expect(rules).toHaveLength(19);
    expect(new Set(rules.map(rule => rule.id)).size).toBe(19);
    expect(rules.find(rule => rule.id === "AL602")?.severity).toBe("warning");
  });

  test("AL001 reports leading-dot floats and comment errors with fixes", () => {
    const diagnostics = findings("AL001", "(list .5 -.5 +.5)\n;| unclosed");
    expect(diagnostics.map(diagnostic => diagnostic.suggestion)).toEqual([
      "Add a leading zero: 0.5.", "Add a leading zero: -0.5.",
      "Add a leading zero: +0.5.", "Close the comment with |;.",
    ]);
    expect(diagnostics[0]?.span.start).toEqual({ offset: 6, line: 1, column: 7 });
    expect(findings("AL001", ";| opener ;| |; (list 0.5 1e-3)")).toEqual([]);
  });

  test("AL002 detects a BOM at file start only", () => {
    expect(findings("AL002", "\uFEFF(princ)")).toMatchObject([{
      severity: "warning", span: { start: { line: 1, column: 1, offset: 0 } },
    }]);
    expect(findings("AL002", '"\uFEFF"')).toEqual([]);
  });

  test("AL101 catches blocklisted names, defun-q commands and close VL typos", () => {
    const diagnostics = findings("AL101", '(TAN 1) (defun-q c:sample () (princ)) (vl-strng-trim " " x) (vlax-get-acad-objct)');
    expect(diagnostics).toHaveLength(4);
    expect(diagnostics.map(diagnostic => diagnostic.suggestion)).toEqual([
      "Use (/ (sin x) (cos x)).", "Use defun for command functions such as c:sample.",
      "Use vl-string-trim.", "Use vlax-get-acad-object.",
    ]);
    expect(findings("AL101", "(TAN 1) (defun tan (x) x) (defun-q helper () nil) "
      + "(vlax-get-acad-object) (vla-get-Color obj) (acet-ui-message msg) (company-func)")).toEqual([]);
  });

  test("AL102 reports only the selected accessors applied to last", () => {
    expect(findings("AL102", "(car (LAST pts)) (cdr (last x)) (caar (last x)) (cadr (last x))")).toHaveLength(4);
    expect(findings("AL102", "(last pts) (car pts) '(cdr (last x))")).toEqual([]);
  });

  test("AL103 distinguishes executed vl-load-com from a quoted spelling", () => {
    expect(findings("AL103", "'(vl-load-com) (vlax-get-acad-object) (vla-get-Color obj) (vlr-data reactor)")).toHaveLength(3);
    expect(findings("AL103", "(VL-LOAD-COM) (vla-get-color obj) (vl-cmdf \"_.LINE\")")).toEqual([]);
  });

  test("AL201 only suggests nearby names outside the expanded whitelist", () => {
    expect(SYSVARS.size).toBeGreaterThanOrEqual(160);
    expect(KNOWN_SYSVAR_NAMES.size).toBeGreaterThan(SYSVARS.size);
    const diagnostics = findings("AL201", [
      '(getvar "ATREQ")', '(setvar "OSMD" 1)', '(getvar "DIMEXE")', '(getvar "DIMEXO")',
      '(getvar "OSNAPZ")', '(getvar "DELOBJ")', '(getvar "AECWALLHEIGHT")',
      '(getvar "DIMTXTRULER")', '(getvar "CANNOSCALE")', '(getvar "ZZUNKNOWN_BK703")', "(getvar sysvar)",
    ].join("\n"));
    expect(diagnostics.map(diagnostic => diagnostic.suggestion)).toEqual([
      "Check whether you meant ATTREQ.", "Check whether you meant OSMODE.",
    ]);
  });

  test("AL201 suggests documented replacements for incorrect sysvar names", () => {
    const diagnostics = findings("AL201", '(getvar "ISAVBAK") (getvar "MENU") (getvar "TOOLPALETTEPATH")');
    expect(diagnostics.map(diagnostic => diagnostic.suggestion)).toEqual([
      expect.stringContaining("ISAVEBAK"), expect.stringContaining("MENUNAME"),
      expect.stringContaining("*_TOOLPALETTEPATH"),
    ]);
    expect(lint('(getvar "ISAVEBAK") (getvar "MENUNAME") (getvar "*_TOOLPALETTEPATH")').diagnostics).toEqual([]);
  });

  test("keeps DXF-only and unsupported names out of the AutoLISP sysvar catalog", () => {
    const names = [
      "DCTCUSTMODE", "HPSNAP", "HPSTYLE", "ISAVBAK", "TILEMODELIGHTING", "FUZZ",
      "MENU", "TOOLPALETTEPATH", "PLIMMIN", "PLIMMAX", "PEXTMAX", "PEXTMIN",
    ];
    expect(names.filter(name => KNOWN_SYSVAR_NAMES.has(name))).toEqual([]);
    expect(SYSVARS.get("ISAVEBAK")).toEqual({ type: "int", readOnly: false });
    expect(SYSVARS.get("MENUNAME")).toEqual({ type: "string", readOnly: true });
    expect(SYSVARS.get("*_TOOLPALETTEPATH")).toEqual({ type: "string", readOnly: false });
  });

  test("DIMDSEP accepts character strings and reports an AL202 error for an integer", () => {
    expect(lint('(setvar "DIMDSEP" "4") (setvar "DIMDSEP" ",")').diagnostics).toEqual([]);
    expect(lint('(setvar "DIMDSEP" 4)').diagnostics).toEqual([
      expect.objectContaining({ id: "AL202", severity: "error" }),
    ]);
  });

  test("AL202 rejects bad literal values and recognizes string, integer, real and point values", () => {
    const invalid = [
      '(setvar "CECOLOR" 1)', '(setvar "CETRANSPARENCY" "ByLayer")', '(setvar "OSMODE" 1.0)',
      '(setvar "CETRANSPARENCY" "-1")',
      '(setvar "CMDECHO" "1")', '(setvar "TEXTSIZE" "2.2")', '(setvar "GRIDUNIT" (list 1 2 3))',
      '(setvar "INSBASE" (quote (1 2)))', '(setvar "INSBASE" (list "x" 2 3))',
    ];
    expect(findings("AL202", invalid.join("\n"))).toHaveLength(invalid.length);
    expect(findings("AL202", [
      '(setvar "cecolor" "1")', '(setvar "CETRANSPARENCY" -1)', '(setvar "OSMODE" 1)',
      '(setvar "TEXTSIZE" 2.2)', '(setvar "TEXTSIZE" 2)', "(setvar \"GRIDUNIT\" '(1 2))",
      '(setvar "INSBASE" (list x y z))', '(setvar "CECOLOR" chosen)', '(setvar sysvar 123)',
    ].join("\n"))).toEqual([]);
    expect(lint('(setvar "CETRANSPARENCY" -1)').diagnostics).toEqual([]);
  });

  test("AL203 catches writing read-only sysvars and permits reads", () => {
    expect(findings("AL203", '(setvar "acadver" "x") (setvar "DWGNAME" "x") (setvar "CMDACTIVE" 1)')).toHaveLength(3);
    expect(findings("AL203", '(getvar "ACADVER") (setvar "CMDECHO" 1)')).toEqual([]);
    expect(findings("AL203", "(setvar 'ACADVER \"x\")")).toHaveLength(1);
  });
});
