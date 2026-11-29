import { form, nearestName } from "../ast-utils.js";
import { phrase } from "../i18n/index.js";
import { inlineIgnoreCommand } from "../inline-ignore.js";
import { BUILTINS, HALLUCINATIONS, isActiveX } from "../knowledge/builtins.js";
import type { Fix } from "../types.js";
import type { RuleContext } from "./context.js";

const lastConsumers = new Set(["car", "cdr", "caar", "cadr"]);
const vlNames = [...BUILTINS].filter(name => name.startsWith("vl-"));
const vlaxNames = [...BUILTINS].filter(name => name.startsWith("vlax-"));

function loadComFix({ lexed, options }: RuleContext): Fix | undefined {
  const first = lexed.tokens[0];
  const { source, comments } = lexed;
  if (!first || source.startsWith("\uFEFF") || options.target === "lt" || options.target === "mac") return undefined;
  let start = first.span.start.offset;
  let line = first.span.start.line;
  // Keep a leading next-line directive immediately before its original target.
  for (const comment of [...comments].reverse()) {
    if (comment.span.start.offset >= start || comment.span.start.line === line) continue;
    if (comment.span.start.line !== line - 1 || inlineIgnoreCommand(comment) !== "disable-next-line") break;
    start = comment.span.start.offset;
    line--;
  }
  // The BOM diagnostic always belongs to the first line.
  if (lexed.hasBom && line === 1 && comments.some(comment => {
    const command = comment.span.start.line === 1 && inlineIgnoreCommand(comment);
    return command === "disable" || command === "disable-line";
  })) return undefined;

  const lineStart = start === 0 ? 0 : 1 + Math.max(
    source.lastIndexOf("\n", start - 1), source.lastIndexOf("\r", start - 1),
  );
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const sameLineHeader = source.slice(lineStart, start).trim().length > 0;
  const offset = sameLineHeader ? start : lineStart;
  return {
    edits: [{
      start: offset,
      end: offset,
      replacement: (sameLineHeader ? eol : "") + "(vl-load-com)" + eol,
    }],
  };
}

export function checkHallucination(context: RuleContext): void {
  const { calls, lexed, lang, report, hasSyntaxError } = context;
  const definitions = new Set(calls.flatMap(call => {
    const def = call.definition;
    return call.name === "defun" && def ? [def.name.name] : [];
  }));
  const loadsCom = calls.some(call => call.name === "vl-load-com");
  const comFix = !loadsCom && calls.some(call => isActiveX(call.name)) ? loadComFix(context) : undefined;
  const suggestions = new Map<string, string | undefined>();
  for (const call of calls) {
    const { name, callee, args } = call;
    const def = call.definition;
    if (name === "defun-q" && def?.name.name.startsWith("c:")) {
      report("AL101", callee.span, {
        name, fix: phrase(lang, "defunQ", { name: def.name.raw }),
      });
    } else if (!definitions.has(name) && !BUILTINS.has(name)) {
      const blocked = HALLUCINATIONS.has(name);
      if (!suggestions.has(name) && /^(?:vl|vlax)-/u.test(name)) {
        suggestions.set(name, nearestName(name, name.startsWith("vlax-") ? vlaxNames : vlNames));
      }
      const replacement = HALLUCINATIONS.get(name) ?? suggestions.get(name);
      if (blocked || replacement) {
        report("AL101", callee.span, {
          name: callee.raw,
          fix: replacement
            ? phrase(lang, "use", { expected: replacement })
            : phrase(lang, "checkFunction", { name: callee.raw }),
        });
      }
    }
    const last = lastConsumers.has(name) ? form(args[0], "last") : undefined;
    if (last) {
      const { start, end } = call.node.span;
      const before = lexed.source.slice(start.offset, last.span.start.offset);
      const after = lexed.source.slice(last.span.end.offset, end.offset);
      const fix = name === "car" && args.length === 1 && last.items.length === 2
        && !definitions.has("car") && !definitions.has("last")
        && !hasSyntaxError(call.node.span) && !before.includes(";") && !after.includes(";") ? {
          edits: [{
            start: start.offset, end: end.offset,
            replacement: lexed.source.slice(last.span.start.offset, last.span.end.offset),
          }],
        } : undefined;
      report("AL102", callee.span, { name: callee.raw }, fix);
    }
    if (!loadsCom && isActiveX(name)) {
      report("AL103", callee.span, { name: callee.raw }, comFix);
    }
  }
}
