import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lint, listRules, RULE_IDS } from "../src/index.js";

const skillRoot = new URL("../skills/autolisp-lint/", import.meta.url);

function readSkill(path: string): string {
  return readFileSync(new URL(path, skillRoot), "utf8").replace(/\r\n/gu, "\n");
}

function readRecipes(markdown: string): { line: number; code: string }[] {
  const recipes: { line: number; code: string }[] = [];
  let fence: { marker: string; line: number; recipe: boolean; body: string[] } | undefined;
  for (const [index, line] of markdown.split("\n").entries()) {
    const match = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/u.exec(line);
    const marker = match?.[1];
    const info = match?.[2]?.trim();
    if (fence) {
      if (marker && marker.startsWith(fence.marker) && !info) {
        if (fence.recipe) recipes.push({ line: fence.line, code: fence.body.join("\n") });
        fence = undefined;
      } else {
        fence.body.push(line);
      }
    } else if (marker) {
      fence = { marker, line: index + 2, recipe: /^(?:auto)?lisp(?:\s|$)/iu.test(info ?? ""), body: [] };
    }
  }
  expect(fence, "unclosed Markdown code fence").toBeUndefined();
  return recipes;
}

describe("autolisp-lint Agent Skill", () => {
  it("has concise standard frontmatter and links to both references", () => {
    const skill = readSkill("SKILL.md");
    // The manifest uses a two-key YAML mapping with a single-line plain scalar.
    // Restrict that scalar to prose so YAML syntax cannot change its type or structure.
    const frontmatter = /^---\nname: autolisp-lint\ndescription: ([A-Za-z][A-Za-z0-9 .,/()-]*?)\n---\n/u.exec(skill);
    expect(frontmatter?.[1]?.trim()).toBeTruthy();
    expect(skill.replace(/\n$/u, "").split("\n").length).toBeLessThan(200);
    for (const path of ["references/rules.md", "references/recipes.md"]) {
      expect(skill.slice(frontmatter?.[0].length)).toContain(`](${path})`);
      expect(readSkill(path).trim()).not.toBe("");
    }
  });

  it("has valid Codex picker metadata and enables implicit invocation", () => {
    // Match the entire YAML document using its fixed mapping and quoted scalars.
    const [interfaceKey, ...lines] = readSkill("agents/openai.yaml").replace(/\n$/u, "").split("\n");
    expect(interfaceKey).toBe("interface:");
    expect(lines.slice(3)).toEqual(["policy:", "  allow_implicit_invocation: true"]);
    const values = lines.slice(0, 3).map(line => /^  ([a-z_]+): "([^"\\\x00-\x1f\x7f]+)"$/u.exec(line));
    expect(values.map(value => value?.[1])).toEqual(["display_name", "short_description", "default_prompt"]);
    const [name, short, prompt] = values.map(value => value?.[2]?.trim() ?? "");
    expect(name).toBeTruthy();
    const description = short ?? "";
    expect(description.length).toBeGreaterThanOrEqual(25);
    expect(description.length).toBeLessThanOrEqual(64);
    expect(prompt).toContain("$autolisp-lint");
  });

  it("documents every rule with its default severity", () => {
    const rows = [...readSkill("references/rules.md").matchAll(/^\| `(?<id>AL\d{3})` \| (?<severity>\w+) \|/gmu)];
    expect(rows.map(row => row.groups?.id)).toEqual(RULE_IDS);
    expect(rows.map(row => row.groups?.severity)).toEqual(listRules().map(rule => rule.severity));
  });

  it("lints every standalone recipe without diagnostics or suppressions", () => {
    const recipes = readRecipes(readSkill("references/recipes.md"));
    expect(recipes.length).toBeGreaterThanOrEqual(4);
    for (const { line, code } of recipes) {
      const file = `references/recipes.md:${line}`;
      expect(code.trim(), file).not.toBe("");
      expect(code, file).not.toMatch(/autolisp-lint-disable/u);
      expect(lint(code, { strict: true }, file).diagnostics, file).toEqual([]);
    }
  });
});
