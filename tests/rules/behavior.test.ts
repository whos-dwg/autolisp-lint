import { describe, expect, test } from "vitest";
import { lint } from "../../src/index.js";
import type { LintOptions, RuleId } from "../../src/index.js";

function findings(id: RuleId, source: string, options?: LintOptions) {
  return lint(source, options).diagnostics.filter(diagnostic => diagnostic.id === id);
}

describe("ActiveX, scope, locale, and recovery", () => {
  test("AL301 requires a 32-bit guard for legacy ObjectID even if another call uses a string ID", () => {
    const get = "(vla-get-ObjectID obj)";
    expect(findings("AL301", "(vla-GetObjectIdString util obj :vlax-false) " + get)).toHaveLength(1);
    const conditional = '(if (wcmatch (getvar "PLATFORM") "*64*") ';
    expect(findings("AL301", conditional + "(vla-GetObjectIdString util obj :vlax-false) " + get + ")")).toEqual([]);
    expect(findings("AL301", conditional + get + " nil)")).toHaveLength(1);
    expect(findings("AL301", "(if (vlax-method-applicable-p util 'GetObjectIdString) "
      + "(vla-GetObjectIdString util obj :vlax-false) " + get + ")")).toEqual([]);
  });

  test("AL302 catches direct consumers and adjacent unguarded uses", () => {
    const source = [
      "(vlax-ename->vla-object (car (entsel)))", "(trans (cadr (nentsel)) 0 1)", "(sslength (ssget))",
      "(strcase (cdr (assoc 8 (entget ename))))",
      "(vla-get-Color (vlax-ename->vla-object (car (entsel))))",
      "(progn (setq s (ssget)) (if unrelated (sslength s)))",
      "(setq s (ssget) n (sslength s))",
      "(or (setq s (ssget)) (sslength s))",
    ].join("\n");
    expect(findings("AL302", source)).toHaveLength(8);
  });

  test("AL302 accepts explicit truth checks and standalone calls", () => {
    expect(findings("AL302", [
      "(entsel)", "(if (ssget) (princ))", "(if (setq p (entsel)) (car p))",
      "(car (entsel))", "(cadr (nentsel))", "(assoc 8 (entget ename))",
      "(vla-get-Color (vlax-ename->vla-object ename))",
      "(progn (setq s (ssget)) (if (not (null s)) (sslength s)))",
      "(progn (setq s (ssget)) (and s (sslength s)))",
      "(progn (setq s (ssget)) (cond ((null s) nil) (t (sslength s))))",
      "(progn (setq s (ssget)) (while s (sslength s) (setq s nil)))",
    ].join("\n"))).toEqual([]);
  });

  test("AL401 respects lexical bindings, configured globals and first occurrence per defun", () => {
    const source = [
      "(defun Demo (p / x)",
      "  (setq p 1 x 2 custom 3 *shared* 4 leak 5)",
      "  (foreach v items (setq v (list 1)))",
      "  (mapcar '(lambda (w / z) (setq w 2 z 3)) items)",
      "  (setq LEAK 6))",
      "(defun other () (setq leak 7))",
    ].join("\n");
    const diagnostics = findings("AL401", source, { globals: ["CUSTOM"] });
    expect(diagnostics.map(diagnostic => diagnostic.span.start.line)).toEqual([2, 6]);
    expect(findings("AL401", "(setq x 1) (defun ok (/ x) (setq x 1))")).toEqual([]);
  });

  test("AL402 flags global error handler definitions, with or without an enclosing command", () => {
    expect(findings("AL402", "(defun *error* (msg) msg) (defun c:Bad () (defun *ERROR* (e) e))")).toHaveLength(2);
    expect(findings("AL402", "(defun c:Good (/ *error*) (defun *error* (e) e))")).toEqual([]);
    expect(findings("AL402", "(defun helper (/ *error*) (defun *error* (e) e))")).toEqual([]);
  });

  test("AL403 excludes localized helpers, error handlers, and standalone functions", () => {
    const source = "(defun plain () nil) (defun c:Demo (/ local *error*) "
      + "(defun *error* (e) e) (defun local () nil) (defun leaked () nil))";
    expect(findings("AL403", source).map(diagnostic => diagnostic.message)).toEqual([
      "leaked is defined inside c:Demo without a local binding.",
    ]);
    expect(findings("AL403", "(defun c:Demo (/ local) (defun local () nil))")).toEqual([]);
  });

  test("AL501 reports bare command names and options but preserves operands", () => {
    const flagged = '(command "_-HATCHEDIT" ss "B" "P" "N") (command-s "-LAYER" "Make" "On" "") '
      + '(vl-cmdf "_.UNDO" "End")';
    expect(findings("AL501", flagged).map(diagnostic => diagnostic.suggestion)).toEqual([
      'Use "_.-HATCHEDIT".', 'Use "_B".', 'Use "_P".', 'Use "_N".', 'Use "_.-LAYER".', 'Use "_Make".', 'Use "_End".',
    ]);
    expect(findings("AL501", [
      '(command "_.-LAYER" "_Rename" "On" "Off" "_Make" "New" "")',
      '(command "._-HATCHEDIT" ss "_Layer" "P")',
      '(command "_.-INSERT" "P" "0,0" "1" "1" "0")',
      '(command "_.-INSERT" "C:/assets/B.dwg" "")',
      '(command "_.LINE" "1,1" "0,0" "_Close" "")', '(command commandName "On")',
    ].join("\n"))).toEqual([]);
  });

  test("AL502 checks the handler's cancellation tests and accepts localized cancellation text", () => {
    const handler = "(defun *error* (msg) (if (not (member msg '(";
    expect(findings("AL502", handler + '"Function cancelled" "console break"))) (princ msg)))')).toHaveLength(1);
    expect(findings("AL502", handler + '"Function cancelled" "函式已取消"))) (princ msg)))')).toEqual([]);
    expect(findings("AL502", handler + '"Function cancelled" "函數被取消"))) (princ msg)))')).toEqual([]);
    expect(findings("AL502", '(defun *error* (msg) (princ "Function cancelled"))')).toEqual([]);
  });

  test("AL601 identifies missing handler restoration and hardcoded restores", () => {
    const bad = '(defun c:Demo () (setvar "CMDECHO" 0) (setvar "CMDECHO" 1))';
    expect(findings("AL601", bad).map(diagnostic => diagnostic.message)).toEqual([
      "c:Demo changes CMDECHO without a local *error* handler that restores the saved value.",
      "c:Demo restores CMDECHO with a hardcoded value.",
    ]);
    const noRestore = '(defun c:Demo (/ *error*) (defun *error* (msg) (princ msg)) (setvar "CMDECHO" 0))';
    expect(findings("AL601", noRestore)).toHaveLength(1);
    const good = '(defun c:Demo (/ *error* old) (setq old (getvar "CMDECHO")) '
      + '(defun *error* (msg) (setvar "CMDECHO" old)) (setvar "cmdecho" 0) (setvar "CMDECHO" old))';
    expect(findings("AL601", good)).toEqual([]);
  });

  test("AL602 recognizes mutating calls and requires Undo to enclose them", () => {
    for (const mutation of ["(entmake data)", "(entmakex data)", "(entmod data)", "(entdel ent)",
      "(vla-put-Color obj 2)", "(vla-Delete obj)", '(command-s "_.LINE" p q "")', '(vl-cmdf "_.ERASE" ent "")']) {
      expect(findings("AL602", "(defun c:demo () " + mutation + ")")).toHaveLength(1);
      expect(findings("AL602", '(defun c:demo () (command "_.UNDO" "_Begin") ' + mutation
        + ' (command "_.UNDO" "_End"))')).toEqual([]);
    }
    expect(findings("AL602", '(defun c:demo () (entdel ent) (vla-StartUndoMark d) (vla-EndUndoMark d))')).toHaveLength(1);
    expect(findings("AL602", '(defun c:demo () (vla-StartUndoMark d) (entdel ent) (vla-EndUndoMark d))')).toEqual([]);
    expect(findings("AL602", '(defun c:demo () (command-s "_.UNDO" "_Group") (entdel ent) (vl-cmdf "._UNDO" "_E"))')).toEqual([]);
    expect(findings("AL602", '(defun c:demo () (command "_.ZOOM" "_E") (vla-get-Color obj))')).toEqual([]);
  });

  test("AL701 follows the LT and Mac target selection", () => {
    const source = "(vl-load-com) (vla-get-color obj) (vlax-get-acad-object)"
      + " (vlax-curve-getEndPoint curve) (vlr-data reactor) (vl-sort x f)";
    expect(findings("AL701", source)).toEqual([]);
    expect(findings("AL701", source, { target: "lt" })).toEqual([]);
    expect(findings("AL701", source, { target: "mac" })).toHaveLength(5);
  });

  test.each(["lt", "mac"] as const)("AL701 reports external COM and VBA calls on %s", target => {
    const names = [
      "vlax-create-object", "VLAX-GET-OBJECT", "vlax-get-or-create-object",
      "vlax-import-type-library", "vla-GetInterfaceObject", "vl-vbarun",
      "vla-LoadDVB", "vla-RunMacro", "vla-UnloadDVB", "vl-vbaload",
    ];
    const source = names.slice(0, -1).map(name => `(${name} input)`).join(" ")
      + " (vl-catch-all-apply 'vl-vbaload (list file))";
    expect(findings("AL701", source)).toEqual([]);
    expect(findings("AL701", source, { target }).map(diagnostic => diagnostic.message))
      .toEqual(names.map(name => `${name} is not supported for target ${target}.`));
  });

  test("AL702 is opt-in and reports each specified high-risk function", () => {
    const source = '(startapp "example.exe") (vlax-create-object clsid) (vlax-get-or-create-object clsid) '
      + '(vl-registry-write key v) (vl-registry-delete key) (vl-file-delete path) (vl-file-size path)';
    expect(findings("AL702", source)).toEqual([]);
    expect(findings("AL702", source, { security: true })).toHaveLength(6);
  });
});
