import { appliedCall, string, unquote } from "../ast-utils.js";
import { phrase } from "../i18n/index.js";
import { COMMAND_CALLS } from "../knowledge/builtins.js";
import { unlocalizedOptions } from "../knowledge/commands.js";
import type { StringNode } from "../types.js";
import type { RuleContext } from "./context.js";

const cancelChecks = new Set(["=", "/=", "equal", "eq", "member", "vl-position", "wcmatch", "vl-string-search"]);
const englishCancel = /function cancelle?d|quit\s*\/\s*exit abort|console break/iu;
const otherCancel = /取消|中断|中斷|ユーザ.{0,4}キャンセル|キャンセル|취소|annul[ée]|annulation|abgebrochen|abbruch|cancelad[ao]|annullat[ao]|отмен/iu;

export function checkLocale({ calls, lang, report }: RuleContext): void {
  const handlers = new Map<number, { english?: StringNode; localized: boolean }>();
  for (const original of calls) {
    const call = appliedCall(original) ?? original;
    if (COMMAND_CALLS.has(call.name)) {
      const command = string(call.args[0]);
      if (!command?.value) continue;
      if (!/^(?:_\.|\._)-?[^-_.]/u.test(command.value)) {
        report("AL501", command.span, {
          kind: phrase(lang, "command"), name: command.raw,
          expected: '"_.' + command.value.replace(/^[_.]+/u, "") + '"',
        });
      }
      for (const option of unlocalizedOptions(command.value, call.args.slice(1))) {
        report("AL501", option.span, {
          kind: phrase(lang, "option"), name: option.raw, expected: '"_' + option.value + '"',
        });
      }
    }
    if (!cancelChecks.has(call.name)) continue;
    const handler = call.owner;
    if (handler?.name.name !== "*error*") continue;
    const offset = handler.node.span.start.offset;
    const state = handlers.get(offset) ?? { localized: false };
    handlers.set(offset, state);
    for (const arg of call.args) {
      const data = unquote(arg);
      const values = data?.kind === "list" ? data.items : [data ?? arg];
      for (const item of values) {
        const literal = string(item);
        if (!literal) continue;
        if (englishCancel.test(literal.value)) state.english ??= literal;
        if (otherCancel.test(literal.value)) state.localized = true;
      }
    }
  }
  for (const { english, localized } of handlers.values()) {
    if (english && !localized) report("AL502", english.span);
  }
}
