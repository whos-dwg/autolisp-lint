import { describe, expect, test } from "vitest";
import { lint } from "../../src/index.js";
import type { RuleId } from "../../src/index.js";

function findings(id: RuleId, source: string) {
  return lint(source).diagnostics.filter(item => item.id === id);
}

describe("AL601 sysvar recovery", () => {
  test("follows CHSC-style catch-all saves and a same-file restore helper", () => {
    const source = `
      (defun reset (name value)
        (vl-catch-all-apply (function setvar) (list name value)))
      (defun c:viewport (/ *error* old)
        (setq old (vl-catch-all-apply 'getvar (list "CVPORT")))
        (defun *error* (msg) (if old (reset "CVPORT" old)))
        (vl-catch-all-apply 'setvar (list "CVPORT" 1))
        (*error* nil))
    `;
    expect(findings("AL601", source)).toEqual([]);
    const wrong = source.replace('(reset "CVPORT" old)', '(reset "CVPORT" 2)');
    expect(findings("AL601", wrong).map(item => item.message)).toEqual([
      "c:viewport restores CVPORT with a hardcoded value.",
      "c:viewport changes CVPORT without a local *error* handler that restores the saved value.",
    ]);
  });

  test.each(["(setvar (car pair) (cdr pair))",
    "(vl-catch-all-apply 'setvar (list (car pair) (cdr pair)))"])(
    "recognizes H2A and OUTLINE snapshots restored with %s", restore => {
      const source = `
        (defun save-vars (names)
          (mapcar '(lambda (name)
                     (cons name (vl-catch-all-apply (function getvar) (list name))))
                  names))
        (defun restore-vars (saved / pair)
          (foreach pair saved ${restore}))
        (defun c:setup (/ *error* saved)
          (setq saved (save-vars '("CMDECHO" "CLAYER" "HPBOUND")))
          (defun *error* (msg) (restore-vars saved))
          (setvar "CMDECHO" 0)
          (setvar "CLAYER" "temp")
          (setvar "HPBOUND" 1)
          (*error* nil))
      `;
      expect(findings("AL601", source)).toEqual([]);
      expect(findings("AL601", source.replace(' "HPBOUND"', ""))).toHaveLength(1);
      expect(findings("AL601", source.replace("(cdr pair)", "1"))).toHaveLength(3);
    },
  );

  test("recognizes normal CHSC cleanup after multiple temporary changes", () => {
    expect(findings("AL601", `
      (defun c:example (/ *error* old)
        (setq old (getvar "CMDECHO"))
        (defun *error* (msg) (vl-catch-all-apply 'setvar (list "CMDECHO" old)))
        (setvar "CMDECHO" 0)
        (setvar "CMDECHO" 1)
        (*error* nil))
    `)).toEqual([]);
  });

  test("requires saving before modification and restoration from the matching snapshot", () => {
    expect(findings("AL601", `
      (defun c:wrong (/ *error* saved)
        (defun *error* (msg) (setvar "OSMODE" saved))
        (setvar "OSMODE" 0)
        (setq saved (getvar "OSMODE")))
      (defun c:other (/ *error* saved)
        (setq saved (getvar "CMDECHO"))
        (defun *error* (msg) (setvar "OSMODE" saved))
        (setvar "OSMODE" 0))
      (defun c:conditional (/ *error* saved)
        (if condition (setq saved (getvar "OSMODE")))
        (defun *error* (msg) (if saved (setvar "OSMODE" saved)))
        (setvar "OSMODE" 0))
    `)).toHaveLength(3);
  });
});

describe("AL602 Undo coverage", () => {
  test("follows the CV2D begin/end helpers and preserves an existing group", () => {
    const source = `
      (defun begin-undo ()
        (if (= 0 (logand 8 (getvar "UNDOCTL")))
          (progn (command-s "_.UNDO" "_Begin") (= 8 (logand 8 (getvar "UNDOCTL"))))))
      (defun end-undo (opened)
        (if opened (command-s "_.UNDO" "_End")))
      (defun edit () (vl-cmdf "_.CONVERTPOLY" "_Light" ss "") (entmod data))
      (defun c:convert (/ *error* opened)
        (defun *error* (msg) (end-undo opened))
        (setq opened (begin-undo))
        (edit)
        (*error* nil))
    `;
    expect(findings("AL602", source)).toEqual([]);
    expect(findings("AL602", source.replace("(*error* nil)", "(end-undo opened)"))).toEqual([]);
    expect(findings("AL602", source.replace("(*error* nil)", "(princ)"))).toHaveLength(1);
    expect(findings("AL602", source.replace("(setq opened (begin-undo))", "(setq opened nil)"))).toHaveLength(1);
  });

  test("pairs H2A and OUTLINE marks with the actual normal exit cleanup", () => {
    const source = `
      (defun c:boundary (/ *error* doc made opened)
        (defun *error* (msg)
          (if made (entdel made))
          (if opened (vl-catch-all-apply 'vla-EndUndoMark (list doc))))
        (if ss
          (progn (vla-StartUndoMark doc)
                 (setq opened T)
                 (setq made (entmakex data))))
        (*error* nil))
    `;
    expect(findings("AL602", source)).toEqual([]);
    expect(findings("AL602", source.replace("(*error* nil)", "(princ)"))).toHaveLength(1);
    expect(findings("AL602", source.replace("(list doc)", "(list other)"))).toHaveLength(1);
  });

  const vp = `
    (defun write-scale (attr) (vl-catch-all-apply 'vla-put-TextString (list attr "1:100")))
    (defun run (/ *error* undoStarted doc result)
      (defun *error* (msg)
        (if undoStarted (vl-catch-all-apply 'vla-EndUndoMark (list doc))))
      (setq undoStarted nil)
      START
      WRITE
      (*error* nil))
    (defun c:viewport () (run))
  `;

  test.each([
    "(if (not (vl-catch-all-error-p (vl-catch-all-apply 'vla-StartUndoMark (list doc)))) (setq undoStarted T))",
    "(setq result (vl-catch-all-apply (function vla-StartUndoMark) (list doc))) "
      + "(if (not (vl-catch-all-error-p result)) (setq undoStarted T))",
    "(setq undoStarted (not (vl-catch-all-error-p (vl-catch-all-apply 'vla-StartUndoMark (list doc)))))",
    "(setq result (vl-catch-all-apply '(lambda () (vla-StartUndoMark doc)) nil)) "
      + "(if (not (vl-catch-all-error-p result)) (setq undoStarted T))",
  ])("checks the VP2BlkScale failure path with %s", start => {
    const source = vp.replace("START", start);
    expect(findings("AL602", source.replace("WRITE", "(write-scale attr)"))).toHaveLength(1);
    expect(findings("AL602", source.replace("WRITE", "(if undoStarted (write-scale attr))"))).toEqual([]);
    expect(findings("AL602", source.replace("WRITE",
      '(if (or undoStarted (/= 0 (logand 8 (getvar "UNDOCTL")))) (write-scale attr))'))).toEqual([]);
    expect(findings("AL602", source.replace("WRITE",
      '(setq already (= 8 (logand 8 (getvar "UNDOCTL")))) '
        + '(if (or undoStarted already) (write-scale attr))'))).toEqual([]);
  });

  test("recognizes an early abort when the start fails", () => {
    expect(findings("AL602", `
      (defun c:early (/ doc)
        (if (vl-catch-all-error-p
              (vl-catch-all-apply 'vla-StartUndoMark (list doc)))
          (progn (prompt "Unable to start Undo") (exit)))
        (entdel e)
        (vla-EndUndoMark doc))
    `)).toEqual([]);
  });

  test("checks a local mutation helper reached through a no-argument catch-all", () => {
    const source = `
      (defun c:edit (/ apply-change)
        (defun apply-change () (entdel ename))
        (vl-catch-all-apply 'apply-change nil))
    `;
    expect(findings("AL602", source)).toHaveLength(1);
    expect(findings("AL602", source.replace("(vl-catch-all-apply 'apply-change nil)",
      "(vla-StartUndoMark doc) (vl-catch-all-apply 'apply-change nil) (vla-EndUndoMark doc)"))).toEqual([]);
  });

  test("does not pair marks across an unrelated branch or an intervening End", () => {
    expect(findings("AL602", `
      (defun c:unrelated () (if choice (vla-StartUndoMark doc)) (entdel e) (vla-EndUndoMark doc))
      (defun c:closed () (vla-StartUndoMark doc) (vla-EndUndoMark doc) (entdel e))
    `)).toHaveLength(2);
  });
});

