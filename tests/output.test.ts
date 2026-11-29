import { describe, expect, test } from "vitest";
import { formatJson, formatSarif, formatText, lint, listRules } from "../src/index.js";

describe("inline ignores and output", () => {
  test("handles next line, current line, regions, ID lists and re-enabling", () => {
    const result = lint([
      "; autolisp-lint-disable-next-line AL101, AL102 -- Known compatibility shim.",
      "(tan 1) (car (last x))",
      "(tan 1) ; autolisp-lint-disable-line AL101",
      "; autolisp-lint-disable",
      "(tan 1) (car (last x))",
      "; autolisp-lint-enable AL101",
      "(tan 1) (car (last x))",
      "; autolisp-lint-enable",
      "(tan 1) (car (last x))",
    ].join("\r\n"));
    expect(result.diagnostics.map(item => [item.id, item.span.start.line])).toEqual([
      ["AL101", 7], ["AL101", 9], ["AL102", 9],
    ]);
  });

  test("does not suppress from strings, block comments or an unknown rule ID", () => {
    const result = lint([
      '"autolisp-lint-disable"',
      ";| autolisp-lint-disable |;",
      "(tan 1) ; autolisp-lint-disable-line AL999",
      "; autolisp-lint-disable-next-line",
      "",
      "(tan 1)",
    ].join("\n"));
    expect(result.diagnostics.map(item => item.span.start.line)).toEqual([3, 6]);
  });

  test("keeps rule IDs and spans while translating diagnostics and rule titles", () => {
    const en = lint("(tan .5)");
    const zh = lint("(tan .5)", { lang: "zh-TW" });
    expect(zh.diagnostics).toHaveLength(2);
    expect(zh.diagnostics.map(({ id, span }) => [id, span]))
      .toEqual(en.diagnostics.map(({ id, span }) => [id, span]));
    expect(zh.diagnostics[0]?.message).toContain("AutoLISP 函式");
    expect(zh.diagnostics[1]?.suggestion).toContain("小數點前加上零");
    expect(listRules("zh-TW")[0]?.title).toBe("AutoLISP 語法錯誤");
    expect(formatText([], { lang: "zh-TW" })).toBe("沒有診斷。\n");
  });

  test("supports severity changes and off", () => {
    const result = lint("(tan 1) (car (last x))", { rules: { AL101: "off", AL102: "info" } });
    expect(result.diagnostics).toMatchObject([{ id: "AL102", severity: "info" }]);
  });

  test("formats source, caret and fix with optional ANSI color", () => {
    const results = [lint("\uFEFF\t(tan 1)", {}, "example.lsp")];
    const plain = formatText(results);
    expect(plain).toContain("example.lsp:1:3 error AL101");
    expect(plain).toContain("\n  \t ^^^\n  Use (/ (sin x) (cos x)).");
    expect(plain).not.toContain("\x1b[");
    expect(formatText(results, { color: true })).toContain("\x1b[31merror\x1b[0m");
    expect(formatText(results)).toContain("1 error(s), 1 warning(s), 0 info.");
    expect(formatText([lint('(list "中文" (tan 1))')])).toContain("\n  " + " ".repeat(14) + "^^^");
  });

  test("exports JSON summary, locations and suggestions", () => {
    const result = lint("(tan 1)", {}, "example.lsp");
    expect(JSON.parse(formatJson([result]))).toEqual({
      files: [{ file: "example.lsp", diagnostics: result.diagnostics }],
      summary: { error: 1, warning: 0, info: 0 },
    });
  });

  test("exports SARIF 2.1.0 with encoded artifact URIs, rules, levels and regions", () => {
    const result = lint("(tan 1)", { rules: { AL101: "info" } }, "C:\\fixtures\\é plan.lsp");
    expect(JSON.parse(formatSarif([result], "zh-TW"))).toMatchObject({
      version: "2.1.0",
      runs: [{
        tool: { driver: { name: "autolisp-lint", language: "zh-TW" } },
        columnKind: "utf16CodeUnits",
        results: [{
          ruleId: "AL101", ruleIndex: 2, level: "note",
          locations: [{ physicalLocation: {
            artifactLocation: { uri: "file:///C:/fixtures/%C3%A9%20plan.lsp" },
            region: { startLine: 1, startColumn: 2, endLine: 1, endColumn: 5 },
          } }],
        }],
      }],
    });
  });
});
