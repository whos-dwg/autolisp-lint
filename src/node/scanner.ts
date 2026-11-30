import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { lint } from "../engine.js";
import { fixSource } from "../fix.js";
import type { FileFixes, FixMode, FixReport, LintOptions, LintResult } from "../types.js";

const sourceExtensions = new Set([".lsp", ".mnl"]);
const skippedDirectories = new Set([".git", "node_modules"]);

function portable(path: string): string {
  return path.replace(/\\/gu, "/");
}

function patternRegex(pattern: string): RegExp {
  const input = portable(pattern).replace(/^\.\//u, "");
  const anchored = input.startsWith("/");
  const body = input.replace(/^\/|\/$/gu, "");
  let regex = anchored || body.includes("/") ? "^" : "(?:^|/)";
  for (let index = 0; index < body.length; index++) {
    const char = body.charAt(index);
    if (char === "*" && body.charAt(index + 1) === "*") {
      index++;
      if (body.charAt(index + 1) === "/") {
        index++;
        regex += "(?:[^/]+/)*";
      } else regex += ".*";
    } else if (char === "*") regex += "[^/]*";
    else if (char === "?") regex += "[^/]";
    else regex += char.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&");
  }
  return new RegExp(regex + "(?:$|/)", process.platform === "win32" ? "iu" : "u");
}

function ignoreMatcher(directory: string, patterns: readonly string[]) {
  const compiled = patterns.map(patternRegex);
  return (file: string): boolean => {
    if (!compiled.length) return false;
    const local = relative(directory, file);
    if (isAbsolute(local) || local === ".." || portable(local).startsWith("../")) return false;
    return compiled.some(pattern => pattern.test(portable(local)));
  };
}

function isSource(path: string): boolean {
  return sourceExtensions.has(extname(path).toLowerCase());
}

export async function scanPaths(
  paths: readonly string[], cwd: string, options: LintOptions, ignoreDirectory = cwd, fixMode?: FixMode,
): Promise<{ results: LintResult[]; fixes?: FixReport }> {
  const ignore = ignoreMatcher(ignoreDirectory, options.ignorePatterns ?? []);
  const files = new Set<string>();
  const visited = new Set<string>();
  const pending: string[] = [];
  for (const input of paths) {
    const path = resolve(cwd, input);
    const info = await stat(path);
    if (ignore(path)) continue;
    if (info.isDirectory()) pending.push(path);
    else if (info.isFile() && isSource(path)) files.add(path);
    else throw new Error(input + " must be a directory or an .lsp or .mnl file");
  }
  for (let directory = pending.pop(); directory; directory = pending.pop()) {
    if (visited.has(directory)) continue;
    visited.add(directory);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (ignore(path)) continue;
      if (entry.isDirectory() && !skippedDirectories.has(entry.name)) pending.push(path);
      else if (entry.isFile() && isSource(path)) files.add(path);
    }
  }
  const results: LintResult[] = [];
  const fileFixes: FileFixes[] = [];
  let changedFiles = 0;
  let appliedFixes = 0;
  for (const file of [...files].sort()) {
    const bytes = await readFile(file);
    const source = bytes.toString("utf8");
    const name = portable(relative(cwd, file));
    if (!fixMode) {
      results.push(lint(source, options, name));
      continue;
    }
    const fixed = fixSource(source, options, name);
    if (fixed.changed) {
      if (!bytes.equals(Buffer.from(source, "utf8"))) {
        throw new Error("Cannot safely fix a file that is not UTF-8: " + name);
      }
      if (fixMode === "write") await writeFile(file, fixed.output, "utf8");
      changedFiles++;
      appliedFixes += fixed.appliedFixes;
    }
    const { changed, edits } = fixed;
    fileFixes.push({ file: fixed.file, changed, appliedFixes: fixed.appliedFixes, edits });
    results.push(fixed.result);
  }
  return fixMode
    ? { results, fixes: { mode: fixMode, filesChanged: changedFiles, appliedFixes, files: fileFixes } }
    : { results };
}
