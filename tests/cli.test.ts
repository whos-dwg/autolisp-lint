import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadConfig, mergeConfig, parseConfig } from "../src/node/config.js";

const repo = fileURLToPath(new URL("../", import.meta.url));
const tempBase = resolve(tmpdir());
let temp: string;
let project: string;
let cli: string;

function run(args: string[], cwd = project) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

beforeAll(() => {
  temp = mkdtempSync(join(tempBase, "autolisp-lint-test-"));
  project = join(temp, "project");
  mkdirSync(join(project, "nested"), { recursive: true });
  writeFileSync(join(project, "nested", "warn.LSP"), "(defun demo () (setq custom 1))\n");
  writeFileSync(join(project, "nested", "clean.mnl"), "(princ)\n");
  writeFileSync(join(project, "nested", "ignored.lsp"), "(tan 1)\n");
  writeFileSync(join(project, "nested", "readme.txt"), "(tan 1)\n");
  writeFileSync(join(project, ".autolisplintrc.json"), JSON.stringify({
    lang: "zh-TW", ignorePatterns: ["**/ignored.lsp"], rules: { AL101: "warning" },
  }));
  cpSync(join(repo, "package.json"), join(temp, "package.json"));
  const compiled = join(temp, "dist");
  const build = spawnSync(process.execPath, [
    join(repo, "node_modules", "typescript", "bin", "tsc"), "-p", join(repo, "tsconfig.build.json"),
    "--outDir", compiled,
  ], { cwd: repo, encoding: "utf8" });
  if (build.error || build.status !== 0) throw new Error(build.stderr + build.stdout, { cause: build.error });
  cli = join(compiled, "cli.js");
}, 30_000);

afterAll(() => {
  if (temp && dirname(resolve(temp)) === tempBase && relative(tempBase, temp).startsWith("autolisp-lint-test-")) {
    rmSync(temp, { recursive: true, force: true });
  }
});

describe("configuration", () => {
  test("validates types and IDs", () => {
    expect(() => parseConfig([])).toThrow();
    expect(() => parseConfig({ target: "other" })).toThrow("target");
    expect(() => parseConfig({ strict: "true" })).toThrow("strict");
    expect(() => parseConfig({ globals: [1] })).toThrow("globals");
    expect(() => parseConfig({ rules: { AL999: "error" } })).toThrow("AL999");
    expect(() => parseConfig({ rules: { AL202: "notice" } })).toThrow("AL202");
    expect(() => parseConfig({ lang: "zh" })).toThrow("lang");
    expect(() => parseConfig({ ignored: [] })).toThrow("unknown setting");
  });

  test("discovers parent config and merges rule overrides with per-field precedence", async () => {
    const { options, directory } = await loadConfig(join(project, "nested"));
    expect(directory).toBe(project);
    expect(options).toMatchObject({ lang: "zh-TW", rules: { AL101: "warning" } });
    expect(mergeConfig(options, { lang: "en", rules: { AL401: "off" } })).toEqual({
      lang: "en", ignorePatterns: ["**/ignored.lsp"], rules: { AL101: "warning", AL401: "off" },
    });
  });
});

describe("CLI", () => {
  test("lists the rules in both languages and prints help and version", () => {
    const zh = run(["rules"]);
    const en = run(["rules", "--lang=en"]);
    expect(zh).toMatchObject({ code: 0, stderr: "" });
    expect(zh.stdout.split("\n").filter(line => line.startsWith("AL"))).toHaveLength(19);
    expect(zh.stdout).toContain("AutoLISP 語法錯誤");
    expect(en.stdout).toContain("Invalid AutoLISP syntax");
    expect(run(["--help"]).stdout).toContain("autolisp-lint check");
    expect(run(["--version"]).stdout).toMatch(/^\d+\.\d+\.\d+\s*$/u);
  });

  test("scans recursively, excludes ignored files and deduplicates paths", () => {
    const result = run(["check", "../nested", "warn.LSP", "--format", "json"], join(project, "nested"));
    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({
      files: [{ file: "clean.mnl", diagnostics: [] }, { file: "warn.LSP", diagnostics: [{ id: "AL401" }] }],
      summary: { error: 0, warning: 1, info: 0 },
    });
  });

  test("honors strict mode and explicit config with CLI overrides", () => {
    expect(run(["check", "nested/warn.LSP", "--strict"]).code).toBe(1);
    const config = join(temp, "explicit.json");
    writeFileSync(config, '\uFEFF{"strict":true,"rules":{"AL401":"warning"},"lang":"zh-TW"}');
    const explicit = run(["check", "nested/warn.LSP", "--config", config, "--no-strict", "--lang", "en", "--no-color"]);
    expect(explicit.code).toBe(0);
    expect(explicit.stdout).toContain("warning AL401");
    expect(explicit.stdout).not.toContain("\x1b[");
    expect(run(["check", "nested/warn.LSP", "--config", config, "--global", "CUSTOM"]).code).toBe(0);
    expect(run(["check", "nested/warn.LSP", "--strict", "--rule", "AL401=off"]).code).toBe(0);
    expect(run(["check", "nested", "--strict", "--ignore-pattern", "**/warn.LSP"]).stdout).toContain("AL101");
  });

  test("returns 2 on missing paths, invalid flags and invalid configuration", () => {
    const invalid = join(temp, "invalid.json");
    writeFileSync(invalid, '{"strict":"yes"}');
    for (const args of [
      ["check"], ["check", "missing.lsp"], ["check", "nested/readme.txt"], ["check", "nested", "--format", "xml"],
      ["check", "nested", "--config", invalid], ["check", "nested", "--config"], ["rules", "--unknown"],
    ]) {
      const result = run(args);
      expect(result.code, result.stdout).toBe(2);
      expect(result.stderr).toContain("autolisp-lint");
      expect(result.stdout).toBe("");
    }
  });

  test("supports security, target and SARIF on the fixture directory", () => {
    const result = run(["check", "tests/fixtures", "--format", "sarif", "--security", "--target", "mac"], repo);
    expect(result.code).toBe(1);
    const sarif = JSON.parse(result.stdout) as { runs: { results: { ruleId: string }[] }[] };
    expect(sarif.runs[0]?.results.map(item => item.ruleId)).toEqual(expect.arrayContaining(["AL701", "AL702"]));
    expect(run(["check", "tests/fixtures/clean_modern.lsp", "--strict"], repo).code).toBe(0);
  });
});
