import { describe, expect, test } from "vitest";
import { lint } from "../../src/index.js";
import type { RuleId } from "../../src/index.js";

function findings(id: RuleId, source: string) {
  return lint(source).diagnostics.filter(item => item.id === id);
}

describe("AL301 ObjectID consumers", () => {
  test("allows Document, MLeader and Table Long_PTR parameters", () => {
    expect(findings("AL301", `
      (vla-ObjectIDToObject doc (vla-get-ObjectID ent))
      (vla-GetBlockAttributeValue ml (vla-get-ObjectID attr))
      (vla-SetBlockAttributeValue table 0 1 (vla-get-ObjectID attr) "text")
      (vla-SetBlockTableRecordId table 0 1 (vla-get-ObjectID block) :vlax-true)
      (vlax-invoke-method ml 'SetBlockAttributeValue (vla-get-ObjectID attr) "text")
    `)).toEqual([]);
  });

  const mml = `
    (defun get-id (obj) (vla-get-ObjectID obj))
    (defun read-attr (ml oid)
      (vl-catch-all-apply 'vla-GetBlockAttributeValue (list ml oid)))
    (defun write-attr (ml oid val / args)
      (setq args (list ml oid val))
      (vl-catch-all-apply (function vla-SetBlockAttributeValue) args))
    (defun rows (ml objects / obj oid rows)
      (vlax-for obj objects
        (setq oid (get-id obj)
              rows (cons (list oid "Tag" (read-attr ml oid)) rows)))
      (reverse rows))
    (defun update (ml objects / rows row)
      (setq rows (rows ml objects))
      (foreach row rows
        (strcat (cadr row) ": ")
        (write-attr ml (car row) (caddr row))
        EXTRA))
  `;

  test("follows MML-style native IDs through helpers, rows and catch-all arguments", () => {
    expect(findings("AL301", mml.replace("EXTRA", ""))).toEqual([]);
    expect(findings("AL301", mml.replace("EXTRA", "(itoa (car row))"))).toHaveLength(1);
  });

  test("extracts the matching association entry", () => {
    expect(findings("AL301", `
      (defun edit (obj ml / row raw)
        (setq row (list (cons 'name "Layer") (cons 'oid (vla-get-ObjectID obj)))
              raw (cdr (assoc 'oid row)))
        (princ (cdr (assoc 'name row)))
        (vla-SetBlockAttributeValue ml raw "value"))
    `)).toEqual([]);
  });

  test.each([
    "(itoa id)", "(rtos id)", "(strcat \"%<\\\\_ObjId \" id \">%\")",
    "(vl-princ-to-string id)", "(< id 2147483647)", "(= id 1)",
    "(vla-SetBlockAttributeValue ml 123 id)", "(vla-ObjectIDToObject32 doc id)", "(unknown id)",
  ])("flags %s even when the ID also reaches a native sink", use => {
    expect(findings("AL301", `
      (defun check (obj doc ml / id)
        (setq id (vla-get-ObjectID obj))
        (vla-ObjectIDToObject doc id)
        ${use})
    `)).toHaveLength(1);
  });

  test("flags an ID returned without a known native consumer", () => {
    expect(findings("AL301", "(defun object-id (obj) (vla-get-ObjectID obj))")).toHaveLength(1);
  });
});

describe("AL302 nullable inputs", () => {
  test("accepts nil-tolerant operations and successful VLA conversion results", () => {
    expect(findings("AL302", `
      (setq d (entget e) selected (entsel))
      (car d) (cdr d) (cadr selected) (caddr selected)
      (assoc 2 d) (member "x" d) (equal d selected) (= d "x")
      (list d) (cons d selected) (append d selected) (not d) (null d)
      (vl-princ-to-string d) (type d) (boundp 'd) (listp d) (numberp d)
      (setq obj (vlax-ename->vla-object e))
      (vla-get-Color obj)
    `)).toEqual([]);
  });

  test("tracks an alias across unrelated expressions and DXF accessors", () => {
    const source = `
      (defun show (e / data layer copy)
        (setq data (entget e))
        (princ)
        (setq layer (cdr (assoc 8 data))
              copy layer)
        (strlen copy))
    `;
    expect(findings("AL302", source).map(item => item.message)).toEqual([
      "A possibly nil result from entget reaches strlen.",
    ]);
    expect(findings("AL302", source.replace("(strlen copy)", "(if layer (strlen copy))"))).toEqual([]);
  });

  test("separates guarded OUTLINE reads from unguarded or different reads", () => {
    expect(findings("AL302", `
      (if (and (entget e) (= "HATCH" (cdr (assoc 0 (entget e)))))
        (strcase (cdr (assoc 8 (entget e)))))
    `)).toEqual([]);
    expect(findings("AL302", `
      (and (entget e) (progn (setq e other) (strcase (cdr (assoc 8 (entget e))))))
    `)).toHaveLength(1);
    expect(findings("AL302", "(and (entget e) (strcase (cdr (assoc 8 (entget other)))))")).toHaveLength(1);
    expect(findings("AL302", `
      (and (tblsearch "LAYER" "AREA")
           (logand 5 (cdr (assoc 70 (tblsearch "LAYER" "AREA")))))
    `)).toEqual([]);
  });

  test("keeps DXF guards valid across previous short-circuit COND tests", () => {
    expect(findings("AL302", `
      (defun center (e / d kind)
        (setq d (entget e) kind (cdr (assoc 0 d)))
        (cond
          ((and (= kind "POLYLINE") (logand 120 (cdr (assoc 70 d)))) nil)
          ((= kind "CIRCLE") (trans (cdr (assoc 10 d)) e 1))))
    `)).toEqual([]);
  });

  test("follows CV2D-style helpers with conditional iteration", () => {
    const source = `
      (defun unlocked (selection / result)
        (setq result (ssadd))
        (repeat (if selection (sslength selection) 0) (princ))
        result)
      (unlocked (ssget "_X"))
    `;
    expect(findings("AL302", source)).toEqual([]);
    expect(findings("AL302", source.replace("(if selection (sslength selection) 0)", "(sslength selection)")))
      .toHaveLength(1);
  });

  test("honors COND, WHILE, a null-check with EXIT, and catch-all boundaries", () => {
    expect(findings("AL302", `
      (defun pick (/ ss)
        (setq ss (ssget))
        (cond ((not ss) nil) (t (sslength ss)))
        (while ss (sslength ss) (setq ss nil))
        (setq ss (ssget))
        (if (null ss) (exit))
        (sslength ss))
      (vl-catch-all-apply 'sslength (list (ssget)))
      (vl-catch-all-apply '(lambda () (sslength (ssget))) '())
    `)).toEqual([]);
    expect(findings("AL302", "(vl-catch-all-apply 'princ (list (sslength (ssget))))")).toHaveLength(1);
    expect(findings("AL302", "(and (ssget) (sslength (ssget)))")).toHaveLength(1);
  });

  test.each([
    "getClosestPointTo", "getClosestPointToProjection", "getPointAtDist",
    "getDistAtPoint", "getParamAtPoint",
  ])("tracks nil from curve %s to the MBP strict sink", query => {
    const source = `
      (defun example (e value kind / projected)
        (setq projected (vlax-curve-${query} e value))
        (princ)
        (cond ((= kind "LINE") (princ projected))
              ((= kind "ARC") (trans projected 0 e))))
    `;
    expect(findings("AL302", source).map(item => item.message)).toEqual([
      `A possibly nil result from vlax-curve-${query} reaches trans.`,
    ]);
    expect(findings("AL302", source.replace('(trans projected 0 e)', '(and projected (trans projected 0 e))')))
      .toEqual([]);
  });

  test("keeps selection set and ENAME input risks", () => {
    for (const source of [
      "(sslength (ssget))", "(vlax-ename->vla-object (car (entsel)))",
      "(entget (ssname selection index))", "(ssadd (ssname selection index) output)",
      '(logand 4 (cdr (assoc 70 (entget e))))',
    ]) expect(findings("AL302", source)).toHaveLength(1);
  });

  test("checks loop-carried values and honors the exit condition of WHILE", () => {
    expect(findings("AL302", `
      (defun c:repeat (/ s)
        (setq s (ssadd))
        (repeat 2 (sslength s) (setq s (ssget))))
    `)).toHaveLength(1);
    expect(findings("AL302", `
      (defun c:pick (/ s)
        (while (null s) (setq s (ssget)))
        (sslength s))
    `)).toEqual([]);
  });
});

