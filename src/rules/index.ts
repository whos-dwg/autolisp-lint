import { ruleText } from "../i18n/index.js";
import { RULE_IDS } from "../types.js";
import type { Language, LintOptions, RuleId, Severity } from "../types.js";
import { checkActiveX } from "./activex.js";
import { checkHallucination } from "./hallucination.js";
import { checkLocale } from "./locale.js";
import { checkRecovery } from "./recovery.js";
import { checkScope } from "./scope.js";
import { checkSecurity } from "./security.js";
import { checkSyntax } from "./syntax.js";
import { checkSysvars } from "./sysvar.js";

const errors = new Set<RuleId>([
  "AL001", "AL101", "AL102", "AL201", "AL202", "AL203", "AL301", "AL402",
]);

export interface RuleInfo {
  id: RuleId;
  severity: Severity;
  title: string;
}

export function listRules(lang: Language = "en"): RuleInfo[] {
  return RULE_IDS.map(id => ({
    id, severity: defaultSeverity(id), title: ruleText(lang, id)[0],
  }));
}

function defaultSeverity(id: RuleId): Severity {
  return errors.has(id) ? "error" : "warning";
}

export function ruleSeverity(id: RuleId, options: LintOptions): Severity | undefined {
  const setting = options.rules?.[id] ?? defaultSeverity(id);
  return setting === "off" ? undefined : setting;
}

export const checks = [
  checkSyntax, checkHallucination, checkSysvars,
  checkScope, checkLocale, checkRecovery, (context: Parameters<typeof checkActiveX>[0]) =>
    checkSecurity(context, checkActiveX(context)),
];
