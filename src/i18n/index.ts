import type { Language, RuleId, SyntaxCode } from "../types.js";

type Entry = readonly [title: string, message: string, suggestion: string];

const en: Record<RuleId, Entry> = {
  AL001: ["Invalid AutoLISP syntax", "{issue}", "{fix}"],
  AL002: ["UTF-8 BOM", "The file starts with a UTF-8 BOM.", "Save the file as UTF-8 without BOM."],
  AL101: ["Unsupported or misspelled function", "{name} is not a supported AutoLISP function here.", "{fix}"],
  AL102: ["Common Lisp last semantics", "{name} is applied to the value returned by last.", "Use (last ...) directly if you need the final element."],
  AL103: ["Missing vl-load-com", "{name} requires ActiveX support and this file does not call vl-load-com.", "Call (vl-load-com) before using ActiveX functions."],
  AL201: ["Likely misspelled system variable", "System variable {name} may be misspelled.", "Check whether you meant {expected}."],
  AL202: ["System variable type mismatch", "{name} expects {expected}; this expression is {actual}.", "Pass a value of type {expected} to setvar."],
  AL203: ["Read-only system variable", "{name} is read-only.", "Remove this setvar call. Use getvar to read the value."],
  AL301: ["64-bit ObjectID risk", "This use of vla-get-ObjectID can lose ID precision on 64-bit AutoCAD.", "Pass the original ID to a Long_PTR parameter. For text or fields, use vla-GetObjectIdString on the document Utility object."],
  AL302: ["Unchecked nil result", "A possibly nil result from {name} reaches {use}.", "Check the result before passing it on."],
  AL401: ["Unlocalized variable", "{name} is assigned without a local binding in {scope}.", "Declare {name} after / in the function's local list."],
  AL402: ["Global error handler", "This definition of *error* can overwrite the global handler.", "Declare *error* after / in the enclosing command before defining it."],
  AL403: ["Unlocalized helper function", "{name} is defined inside {scope} without a local binding.", "Declare {name} after / in the command's local list."],
  AL501: ["Nonportable command or option", "{kind} {name} is missing an international command prefix.", "Use {expected}."],
  AL502: ["English-only cancel handling", "*error* checks English cancellation text only.", "Handle localized cancellation messages too."],
  AL601: ["System variable recovery", "{issue}", "{fix}"],
  AL602: ["Missing Undo group", "{scope} changes the drawing without a matching Undo group.", "Wrap changes in StartUndoMark/EndUndoMark or _.UNDO _Begin/_End."],
  AL701: ["Unsupported target automation", "{name} is not supported for target {target}.", "Use an AutoLISP alternative supported by the target."],
  AL702: ["High-risk OS or COM call", "{name} performs a high-risk OS or COM operation.{note}", "Review the operation and restrict its inputs to the intended scope."],
};

const zh: Record<RuleId, Entry> = {
  AL001: ["AutoLISP 語法錯誤", "{issue}", "{fix}"],
  AL002: ["UTF-8 BOM", "檔案開頭含有 UTF-8 BOM。", "以不含 BOM 的 UTF-8 重新儲存檔案。"],
  AL101: ["不支援或拼錯的函式", "{name} 在此處不是支援的 AutoLISP 函式。", "{fix}"],
  AL102: ["誤用 Common Lisp 的 last 語義", "{name} 取用了 last 回傳的元素。", "若要取得最後一個元素，請直接使用 (last ...)。"],
  AL103: ["缺少 vl-load-com", "{name} 需要 ActiveX 支援，但檔案沒有呼叫 vl-load-com。", "使用 ActiveX 函式前先呼叫 (vl-load-com)。"],
  AL201: ["系統變數可能拼錯", "系統變數 {name} 可能拼錯。", "請確認是否應使用 {expected}。"],
  AL202: ["系統變數型別不符", "{name} 需要 {expected}，此運算式的型別為 {actual}。", "傳入型別為 {expected} 的值給 setvar。"],
  AL203: ["唯讀系統變數", "{name} 是唯讀系統變數。", "移除此 setvar 呼叫。如需讀值，請使用 getvar。"],
  AL301: ["64 位元 ObjectID 風險", "這個 vla-get-ObjectID 用法可能在 64 位元 AutoCAD 中損失 ID 精度。", "將原始 ID 傳給 Long_PTR 參數。若用於文字或欄位，請在文件的 Utility 物件上呼叫 vla-GetObjectIdString。"],
  AL302: ["未檢查 nil 回傳值", "{name} 的回傳值可能是 nil，並傳入 {use}。", "先檢查回傳值，再傳給下一個呼叫。"],
  AL401: ["變數未局部化", "{name} 在 {scope} 中被賦值，但缺少區域宣告。", "將 {name} 加到函式區域變數清單的 / 後方。"],
  AL402: ["覆寫全域錯誤處理常式", "這個 *error* 定義可能覆寫全域錯誤處理常式。", "先將 *error* 加到外層指令的區域變數清單，再定義常式。"],
  AL403: ["輔助函式未局部化", "{name} 定義於 {scope} 中，但缺少區域宣告。", "將 {name} 加到指令區域變數清單的 / 後方。"],
  AL501: ["指令或選項缺少跨語系前綴", "{kind} {name} 缺少跨語系前綴。", "請使用 {expected}。"],
  AL502: ["只處理英文取消訊息", "*error* 只檢查英文取消訊息。", "同時處理本地語系的取消訊息。"],
  AL601: ["系統變數還原", "{issue}", "{fix}"],
  AL602: ["缺少 Undo 群組", "{scope} 修改圖面，但缺少成對的 Undo 群組。", "使用 StartUndoMark/EndUndoMark 或 _.UNDO _Begin/_End 包住修改。"],
  AL701: ["目標平台不支援的自動化", "目標平台 {target} 不支援 {name}。", "改用目標平台支援的 AutoLISP 寫法。"],
  AL702: ["高風險 OS 或 COM 呼叫", "{name} 會執行高風險的 OS 或 COM 操作。{note}", "檢查操作並將輸入限制在預期範圍。"],
};

const syntax: Record<SyntaxCode, readonly [string, string, string, string]> = {
  "unterminated-block-comment": ["Unterminated block comment.", "Close the comment with |;.", "區塊註解未結束。", "加上 |; 結束區塊註解。"],
  "unterminated-string": ["Unterminated string.", "Add a closing double quote.", "字串未結束。", "補上結尾的雙引號。"],
  "leading-dot-float": ["Misplaced dot in real literal {name}.", "Add a leading zero: {expected}.", "實數 {name} 的小數點位置錯誤。", "在小數點前加上零，寫成 {expected}。"],
  "unmatched-close": ["Unmatched closing parenthesis.", "Remove the extra parenthesis or add its opening match.", "右括號缺少對應的左括號。", "移除多餘的右括號或補上對應的左括號。"],
  "unclosed-list": ["Unclosed list.", "Add a closing parenthesis for this list.", "串列缺少右括號。", "補上結束串列的右括號。"],
  "dangling-quote": ["Quote has no following expression.", "Supply an expression after the quote.", "引號後缺少運算式。", "在單引號後加上運算式。"],
  "misplaced-dot": ["Misplaced dot.", "Use a standalone dot only between list items and a dotted tail.", "點號位置錯誤。", "獨立點號應位於串列項目與點對尾端之間。"],
  "malformed-dotted-pair": ["Malformed dotted list.", "Place exactly one expression after the dot.", "點對串列格式錯誤。", "點號後應只有一個運算式。"],
};

const phrases = {
  use: ["Use {expected}.", "請使用 {expected}。"],
  checkFunction: ["Use a supported AutoLISP function or define {name}.", "請改用支援的 AutoLISP 函式，或自行定義 {name}。"],
  defunQ: ["Use defun for command functions such as {name}.", "請用 defun 定義 {name} 等指令函式。"],
  command: ["Command", "指令"],
  option: ["Option", "選項"],
  temporaryFileCleanup: [
    "The target can come from vl-filename-mktemp, indicating cleanup of a temporary file created by this script.",
    "刪除目標可追溯至 vl-filename-mktemp，屬於此程式自建暫存檔的清理。",
  ],
  missingRestore: ["{scope} changes {name} without a local *error* handler that restores the saved value.", "{scope} 修改 {name}，但缺少會還原原值的區域 *error* 處理常式。"],
  constantRestore: ["{scope} restores {name} with a hardcoded value.", "{scope} 使用寫死的常數還原 {name}。"],
  dynamicSysvar: ["a system variable with a dynamic name", "名稱由運算式決定的系統變數"],
  saveRestore: ["Save {name} with getvar before changing it. Restore that value on exit and in *error*.", "修改前用 getvar 儲存 {name} 原值，並在正常結束與 *error* 中還原。"],
  error: ["error", "錯誤"],
  warning: ["warning", "警告"],
  info: ["info", "提示"],
  clean: ["No diagnostics.", "沒有診斷。"],
  summary: ["{error} error(s), {warning} warning(s), {info} info.", "{error} 個錯誤、{warning} 個警告、{info} 則提示。"],
  fixApplied: ["Applied {fixes} fix(es) in {files} file(s).", "已在 {files} 個檔案套用 {fixes} 項修正。"],
  fixDryRun: ["Would apply {fixes} fix(es) in {files} file(s).", "預計在 {files} 個檔案套用 {fixes} 項修正。"],
  fixPreview: ["{id} proposed edit {before} -> {after}", "{id} 預覽修正 {before} -> {after}"],
  int: ["an integer", "整數"],
  real: ["a real value", "實數"],
  string: ["a string", "字串"],
  point2d: ["a 2D point", "二維座標"],
  point3d: ["a 3D point", "三維座標"],
  other: ["an incompatible literal", "不相容的常值"],
} as const;

export type Values = Readonly<Record<string, string>>;

export function interpolate(template: string, values: Values): string {
  return template.replace(/\{(\w+)\}/gu, (token, name: string) => values[name] ?? token);
}

export function ruleText(lang: Language, id: RuleId): Entry {
  return (lang === "zh-TW" ? zh : en)[id];
}

export function phrase(lang: Language, key: keyof typeof phrases, values: Values = {}): string {
  return interpolate(phrases[key][lang === "zh-TW" ? 1 : 0], values);
}

export function syntaxText(lang: Language, code: SyntaxCode, values: Values): { issue: string; fix: string } {
  const [enIssue, enFix, zhIssue, zhFix] = syntax[code];
  return lang === "zh-TW"
    ? { issue: interpolate(zhIssue, values), fix: interpolate(zhFix, values) }
    : { issue: interpolate(enIssue, values), fix: interpolate(enFix, values) };
}
