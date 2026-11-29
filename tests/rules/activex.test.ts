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

  test.each(["(0.0)", '("")', "(pi)", "('(0))", "((fallback))"])(
    "narrows a test-only COND result with fallback %s", fallback => {
      expect(findings("AL302", `
        (defun fallback () (* 2.0 pi))
        (setq data (entget e) angle (cond ((cdr (assoc 41 data))) ${fallback}))
        (- angle 1.0)
      `)).toEqual([]);
    },
  );

  test.each(["(nil)", "('())", "(t (cdr (assoc 42 data)))", ""])(
    "propagates a possible nil from COND with fallback %s", fallback => {
      expect(findings("AL302", `
        (setq data (entget e))
        (- (cond ((cdr (assoc 41 data))) ${fallback}) 1.0)
      `)).toHaveLength(1);
    },
  );

  test("tracks possible nil from OR through its last reachable operand", () => {
    const source = "(setq data (entget e)) (strcase (or (cdr (assoc 41 data)) FALLBACK))";
    // OR returns T or nil. Check nullability at a strict sink independently of its type.
    for (const fallback of ["0.0", '""', "pi", "(+ 1 2)", "'(0)"]) {
      expect(findings("AL302", source.replace("FALLBACK", fallback))).toEqual([]);
    }
    for (const fallback of ["nil", "'()", "(cdr (assoc 42 data))"]) {
      expect(findings("AL302", source.replace("FALLBACK", fallback))).toHaveLength(1);
    }
    expect(findings("AL302", "(setq data (entget e)) (- (cdr (assoc 41 data)) 1.0)")).toHaveLength(1);
  });

  test.each(['(/= "INSERT" (cdr (assoc 0 owner)))', '(not (= (cdr (assoc 0 owner)) "INSERT"))', "(null owner)"])(
    "narrows an IF source on COND fallthrough from %s", test => {
      const source = `
        (defun read-attribute (ent / data owner)
          (setq data (entget ent)
                owner (if (= "ATTRIB" (cdr (assoc 0 data))) (entget (cdr (assoc 330 data)))))
          (cond (${test} nil)
                (t (strcase (cdr (assoc 1 data))))))
      `;
      expect(findings("AL302", source)).toEqual([]);
      expect(findings("AL302", source.replace(test, '(= "INSERT" (cdr (assoc 0 owner)))'))).toHaveLength(1);
      expect(findings("AL302", source.replace("(entget (cdr (assoc 330 data)))))",
        "(entget (cdr (assoc 330 data))) (entget other)))"))).toHaveLength(1);
    },
  );

  test("uses a POLYLINE type tag only for DXF 70 in the same entity record", () => {
    const source = `
      (defun curve-info (ent / data kind flags)
        (setq data (entget ent) kind (cdr (assoc 0 data)) flags (cdr (assoc 70 data)))
        (if (or (member kind '("LINE" "LWPOLYLINE"))
                (and (= kind "POLYLINE") (= 0 (logand flags 120))))
          (strcase (cdr (assoc 8 data)))))
    `;
    expect(findings("AL302", source)).toEqual([]);
    expect(findings("AL302", source.replace('(= kind "POLYLINE")', '(/= kind "POLYLINE")'))).toHaveLength(1);
    expect(findings("AL302", source.replace("(assoc 70 data)", "(assoc 70 (entget other))"))).toHaveLength(1);
    expect(findings("AL302", source.replace("(member kind '(\"LINE\" \"LWPOLYLINE\"))", "t"))).toHaveLength(1);
    expect(findings("AL302", source.replace('(= kind "POLYLINE")', '(= (cdr (assoc 0 data)) "POLYLINE")')))
      .toEqual([]);
  });

  test("keeps the type check bound to the value tested before a later AND operand", () => {
    expect(findings("AL302", `
      (setq kind (cdr (assoc 0 (entget e)))
            other-data (entget other)
            flags (cdr (assoc 70 other-data)))
      (if (and (= kind "POLYLINE") (setq kind (cdr (assoc 0 other-data))))
        (logand flags 120))
    `)).toHaveLength(1);
  });

  test("matches curve length to the same curve's unchanged end parameter", () => {
    expect(findings("AL302", "(- (vlax-curve-getDistAtParam e (vlax-curve-getEndParam e)) 1.0)")).toEqual([]);
    const source = `
      (setq end (vlax-curve-getEndParam e) alias e)
      (- (vlax-curve-getDistAtParam alias end) 1.0)
    `;
    expect(findings("AL302", source)).toEqual([]);
    for (const broken of [
      source.replace("alias end", "other end"),
      source.replace("alias end", "alias (- end 1.0)"),
      source.replace("(- (vlax", "(vla-put-Closed e :vlax-false) (- (vlax"),
      source.replace("(- (vlax", "(setq alias other) (- (vlax"),
    ]) expect(findings("AL302", broken)).toHaveLength(1);
  });

  test("follows a guarded catch-all endpoint and keeps nullable curve queries", () => {
    const source = `
      (defun curve-length (e / ep d)
        (setq ep (vl-catch-all-apply 'vlax-curve-getEndParam (list e)))
        (if (vl-catch-all-error-p ep) 0.0
          (progn
            (setq d (vl-catch-all-apply 'vlax-curve-getDistAtParam (list e ep)))
            (if (vl-catch-all-error-p d) 0.0 d))))
      (max 1.0 (curve-length curve))
    `;
    expect(findings("AL302", source)).toEqual([]);
    expect(findings("AL302", source.replace("(list e ep)", "(list e (- ep 1.0))"))).toHaveLength(1);
    expect(findings("AL302", source.replace("(vl-catch-all-error-p ep)", "(unrelated-test ep)"))).toHaveLength(1);
    for (const query of ["getPointAtParam", "getClosestPointTo", "getPointAtDist", "getParamAtPoint"]) {
      expect(findings("AL302", `
        (setq pt (vl-catch-all-apply 'vlax-curve-${query} (list e x)))
        (if (not (vl-catch-all-error-p pt)) (trans pt 0 1))
      `)).toHaveLength(1);
    }
  });

  test("recognizes only the current LAYER record as a guaranteed symbol-table lookup", () => {
    const source = '(logand 4 (cdr (assoc 70 (tblsearch "lAyEr" (getvar "cLaYeR")))))';
    expect(findings("AL302", source)).toEqual([]);
    for (const broken of [
      source.replace('(getvar "cLaYeR")', "layer"),
      source.replace("cLaYeR", "CTAB"),
      source.replace("lAyEr", "BLOCK"),
      source.replace("lAyEr", "LTYPE"),
      '(defun getvar (name) "UNKNOWN") ' + source,
    ]) expect(findings("AL302", broken)).toHaveLength(1);
  });
});

