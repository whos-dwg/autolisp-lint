import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { lint } from "../src/index.js";
import type { RuleId } from "../src/index.js";

const expected = {
  bad_mbp_mbi: ["AL101", "AL401"],
  bad_cll_cln: ["AL102", "AL301"],
  bad_layer_director: ["AL202"],
  bad_incblock: ["AL201", "AL401", "AL402", "AL501", "AL502", "AL602"],
  bad_h2a: ["AL301", "AL501", "AL601", "AL602"],
  bad_smart_import: ["AL501", "AL601", "AL602"],
  bad_chsc_bom: ["AL002"],
  bad_cv2d_sxx: ["AL601", "AL602"],
  bad_syntax_and_security: ["AL001", "AL302", "AL702"],
  clean_modern: [],
} satisfies Record<string, RuleId[]>;

function fixture(name: string): Buffer {
  return readFileSync(new URL("./fixtures/" + name + ".lsp", import.meta.url));
}

describe("golden fixtures", () => {
  test.each(Object.entries(expected))("%s has the expected diagnostic IDs", (name, ids) => {
    const { diagnostics } = lint(fixture(name).toString("utf8"), { security: true }, name + ".lsp");
    expect([...new Set(diagnostics.map(diagnostic => diagnostic.id))].sort()).toEqual(ids);
    expect(diagnostics.every(item => item.suggestion.length > 0 && item.span.start.line >= 1)).toBe(true);
  });

  test("uses actual BOM bytes and reports both transparency and color mismatches", () => {
    expect([...fixture("bad_chsc_bom").subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const { diagnostics } = lint(fixture("bad_layer_director").toString("utf8"));
    expect(diagnostics.map(diagnostic => [diagnostic.id, diagnostic.span.start.line]))
      .toEqual([["AL202", 1], ["AL202", 2]]);
    expect(diagnostics[0]?.message).toContain("CETRANSPARENCY");
    expect(diagnostics[0]?.fix).toBeUndefined();
    expect(diagnostics[1]?.message).toContain("CECOLOR");
    expect(diagnostics[1]?.fix?.edits).toMatchObject([{ replacement: '"1"' }]);
  });
});
