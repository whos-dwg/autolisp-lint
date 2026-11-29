import { describe, expect, test } from "vitest";
import { lint } from "../../src/index.js";
import type { LintOptions, RuleId } from "../../src/index.js";

function findings(id: RuleId, source: string, options?: LintOptions) {
  return lint(source, options).diagnostics.filter(diagnostic => diagnostic.id === id);
}

const guardedSelection = "(setq ss (ssget)) (if ss (progn ";
const readEntity = "(entget (ssname ss i))";
const advance = "(setq i (1+ i))";

describe("AL302 selection-set bounds", () => {
  test.each([
    `(setq i 0) (repeat (sslength ss) ${readEntity} ${advance})`,
    `(setq i 0.0) (repeat (sslength ss) ${readEntity} ${advance})`,
    `(setq n (sslength ss) i 0) (repeat n ${readEntity} ${advance})`,
    `(setq i 0) (while (< i (sslength ss)) ${readEntity} ${advance})`,
    `(setq n (sslength ss) i 0) (while (and (< i n) ready) ${readEntity} ${advance})`,
    `(setq i (sslength ss)) (while (>= (setq i (1- i)) 0) ${readEntity})`,
    `(setq i (sslength ss)) (while (> i 0) (setq i (1- i)) ${readEntity})`,
    `(setq i 0 copy ss) (repeat (sslength copy) ${readEntity} ${advance})`,
  ])("accepts %s", loop => {
    expect(findings("AL302", guardedSelection + loop + "))")).toEqual([]);
  });

  test("accepts conditional counts and short-circuited while guards", () => {
    expect(findings("AL302", "(setq ss (ssget) i 0) "
      + `(repeat (if ss (sslength ss) 0) ${readEntity} ${advance})`)).toEqual([]);
    expect(findings("AL302", "(setq ss (ssget) i 0) "
      + `(while (and ss (< i (sslength ss))) ${readEntity} ${advance})`)).toEqual([]);
  });

  test.each([
    ["outside a loop", `(setq i 0) ${readEntity}`],
    ["mismatched selection sets", `(setq i 0 other (ssadd)) (repeat (sslength other) ${readEntity} ${advance})`],
    ["selection reassignment", `(setq i 0 n (sslength ss)) (setq ss (ssadd)) (repeat n ${readEntity} ${advance})`],
    ["nonzero repeat start", `(setq i 1) (repeat (sslength ss) ${readEntity} ${advance})`],
    ["negative while start", `(setq i -1) (while (< i (sslength ss)) ${readEntity} ${advance})`],
    ["an integer index that requires a real", `(setq i 32768) (while (< i (sslength ss)) ${readEntity} ${advance})`],
    ["a while decrement", `(setq i 0) (while (< i (sslength ss)) ${readEntity} (setq i (1- i)))`],
    ["an arbitrary count", `(setq i 0) (repeat 10 ${readEntity} ${advance})`],
    ["two increments per repeat", `(setq i 0) (repeat (sslength ss) ${readEntity} ${advance} ${advance})`],
    ["a read after increment", `(setq i 0) (repeat (sslength ss) ${advance} ${readEntity})`],
    ["an inclusive upper bound", `(setq i 0) (while (<= i (sslength ss)) ${readEntity} ${advance})`],
    ["a countdown starting too high", `(setq i (1+ (sslength ss))) (while (>= (setq i (1- i)) 0) ${readEntity})`],
    ["a countdown read before decrementing", `(setq i (sslength ss)) (while (> i 0) ${readEntity} (setq i (1- i)))`],
    ["a shortened selection", `(setq i 0 copy ss) (repeat (sslength ss) (ssdel en copy) ${readEntity} ${advance})`],
    ["a shortened selection in a test helper", `(setq i 0) (while (and (< i (sslength ss)) (shrink ss)) ${readEntity})`],
    ["a helper changing the index", `(setq i 0) (repeat (sslength ss) ${readEntity} (jump))`],
  ])("reports %s", (_label, loop) => {
    const helpers = "(defun shrink (selection) (ssdel en selection) T) (defun jump () (setq i 100)) ";
    expect(findings("AL302", helpers + guardedSelection + loop + "))")
      .some(diagnostic => diagnostic.message.includes("ssname"))).toBe(true);
  });

  test("retains nullable selection and strict downstream uses", () => {
    const source = "(setq ss (ssget) i 0) (repeat (sslength ss) "
      + `(logand 1 (cdr (assoc 70 (tblsearch "LAYER" layer)))) ${readEntity} ${advance})`;
    expect(findings("AL302", source).map(diagnostic => diagnostic.message)).toEqual([
      "A possibly nil result from ssget reaches sslength, ssname.",
      "A possibly nil result from tblsearch reaches logand.",
      "A possibly nil result from ssname reaches entget.",
    ]);
  });
});

describe("AL401 same-file variable bindings", () => {
  test("follows multiple callers and transitively bound recursion", () => {
    const source = "(defun write-x () (setq x 1)) (defun cycle-a () (write-x) (cycle-b)) "
      + "(defun cycle-b () (cycle-a)) (defun c:one (/ x) (cycle-a)) "
      + "(defun two (x) (apply 'write-x nil))";
    expect(findings("AL401", source)).toEqual([]);
  });

  test.each([
    "",
    "(write-x)",
    "(defun c:other () (write-x))",
    "(defun unbound () (write-x))",
    "(defun closed-a () (write-x) (closed-b)) (defun closed-b () (closed-a))",
  ])("retains a warning for missing or unbound callers %s", extra => {
    const source = "(defun write-x () (setq x 1)) ";
    expect(findings("AL401", source + (extra ? "(defun c:one (/ x) (write-x)) " + extra : ""))).toHaveLength(1);
  });

  test("recognizes direct and conditional load-time initialization and explicit load-time resets", () => {
    const source = '(setq mod:frames nil) (if (not mod:prefix) (setq mod:prefix "LA-")) '
      + '(defun reset () (if mod:reactor (progn (remove-reactor) (setq mod:reactor nil)))) (reset) '
      + '(defun update () (setq mod:frames frames mod:prefix prefix mod:reactor reactor mod:leak 1))';
    expect(findings("AL401", source).map(warning => warning.message)).toEqual([
      "mod:leak is assigned without a local binding in update.",
    ]);
  });

  test("does not declare state through a local reset, quoted data, or an uncalled lambda", () => {
    const source = "(defun reset (/ ns:x) (setq ns:x nil)) (reset) "
      + "'(setq ns:y nil) (function (lambda () (setq ns:z nil))) "
      + "(defun update () (setq ns:x 1 ns:y 1 ns:z 1))";
    expect(findings("AL401", source)).toHaveLength(3);
  });

  test("a top-level call alone does not declare the helper's scratch variables", () => {
    expect(findings("AL401", "(defun helper () (setq scratch nil)) (helper)")).toHaveLength(1);
  });
});

describe("AL501 command prompts", () => {
  test.each(["Light", "L", "Heavy", "H"])("requires a prefix for CONVERTPOLY %s", option => {
    expect(findings("AL501", `(command "_.CONVERTPOLY" "${option}" ss "")`)).toHaveLength(1);
    expect(findings("AL501", `(command "_.CONVERTPOLY" "_${option}" ss "")`)).toEqual([]);
  });

  test("checks the option and skips the layer-name position", () => {
    const source = '(command "_.-LAYER" "_Make" "Color" "Color" "10" "New" "_Rename" "On" "Off" "")';
    expect(findings("AL501", source).map(warning => warning.suggestion)).toEqual(['Use "_Color".']);
  });

  test.each([
    ['(vl-catch-all-apply \'command-s (list "_.SPLINEDIT" entity "Polyline" precision))', ["Polyline"]],
    ['(command "_.-PDFATTACH" "Unit" "1" "None" pt "Unit" "Meters" 0)', ["None", "Unit"]],
    ['(command "_.-PDFIMPORT" "File" "Keep" "1" pt 1 0)', ["File"]],
    ['(command "_.-PDFIMPORT" underlay "All" "Keep")', ["All", "Keep"]],
    ['(command "_.HATCHGENERATEBOUNDARY" "Last" "")', ["Last"]],
    ['(command "_.ATTSYNC" "Name" "Select" "Yes")', ["Name", "Yes"]],
    ['(command "_.-OVERKILL" "_Group" "Last" "" "Tolerance" 0 "Associativity" "Yes" "")',
      ["Tolerance", "Associativity", "Yes"]],
    ['(command "_.OVERKILL" ss "" "Ignore")', []],
  ])("checks the keywords in %s", (source, options) => {
    expect(findings("AL501", source).map(warning => warning.suggestion))
      .toEqual(options.map(option => `Use "_${option}".`));
  });
});

describe("AL702 temporary-file deletion audit", () => {
  test.each(["en", "zh-TW"] as const)("keeps audits and describes same-file origins in %s", lang => {
    const source = [
      '(defun make-path (/ path) (setq path (vl-filename-mktemp "panel")) (if ready path nil))',
      '(defun cleanup () (vl-file-delete path))',
      '(defun c:panel (/ path *error*)',
      '  (defun *error* (message) (if path (vl-file-delete path)))',
      '  (setq path (make-path)) (cleanup) (setq path "user-file") (vl-file-delete path))',
      '(vl-file-delete (vl-filename-mktemp))',
      '(vl-catch-all-apply \'vl-file-delete (list (make-path)))',
    ].join("\n");
    expect(findings("AL702", source)).toEqual([]);
    const audited = findings("AL702", source, { security: true, lang });
    expect(audited).toHaveLength(5);
    expect(audited.map(warning => warning.message.includes("vl-filename-mktemp")))
      .toEqual([true, true, false, true, true]);
    expect(audited[0]?.message).toContain(lang === "zh-TW" ? "自建暫存檔" : "temporary file created by this script");
  });

  test("respects shadowing and preserves ordinary deletion audits", () => {
    const source = "(setq path (vl-filename-mktemp)) "
      + "(defun clean (path) (vl-file-delete path)) (clean supplied) (vl-file-delete path)";
    const audited = findings("AL702", source, { security: true });
    expect(audited.map(warning => warning.message.includes("vl-filename-mktemp"))).toEqual([false, true]);
  });
});
