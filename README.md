# AutoLISP Lint

AutoLISP Lint 靜態檢查 AutoCAD 的 .lsp 與 .mnl 原始碼，包含常見的 AI 幻覺函式、系統變數型別、跨語系指令與圖面還原問題。使用 Node.js 20 以上版本即可執行。

AutoLISP Lint checks .lsp and .mnl source files for common AutoLISP mistakes. The CLI requires Node.js 20 or later. The analysis library also runs without Node.js APIs.

## Quick start / 快速開始

~~~sh
npm ci
npm run build
node dist/cli.js check ./lsp
node dist/cli.js check ./lsp --format json --target mac --security
node dist/cli.js check ./lsp --format sarif
node dist/cli.js rules --lang zh-TW
~~~

Pass one or more paths to check. Directory input is scanned recursively for .lsp and .mnl files, regardless of extension case. Use --help to see the CLI options.

可同時指定多個檔案或資料夾。掃描資料夾時會遞迴尋找 .lsp、.mnl，副檔名不分大小寫。加上 --lang zh-TW 可顯示繁體中文診斷。

| Exit code | Meaning / 說明 |
| --- | --- |
| 0 | No errors. Warnings are allowed without --strict. / 無錯誤。未啟用 --strict 時允許警告。 |
| 1 | Errors found, or warnings found with --strict. / 有錯誤，或啟用 --strict 時有警告。 |
| 2 | Invalid arguments, configuration, or input path. / 參數、設定檔或輸入路徑有誤。 |

## Safe auto-fix / 安全自動修正

~~~sh
node dist/cli.js check ./lsp --fix-dry-run
node dist/cli.js check ./lsp --fix
~~~

`--fix-dry-run` previews the remaining diagnostics and shows the number of proposed fixes in text reports. `--fix` writes changed files as UTF-8. Both modes use the remaining diagnostics to determine the exit code and honor rule settings and inline ignores.

`--fix-dry-run` 預覽修正後的診斷，並在文字報表列出預計修正的項數。`--fix` 將有變更的檔案以 UTF-8 寫回。兩種模式都依修正後的診斷決定結束代碼，並遵守規則設定與行內忽略指令。

| Rule | Safe changes / 安全修正範圍 |
| --- | --- |
| AL001 | Add the leading zero to real literals such as `-.5` → `-0.5`. / 實數小數點前補零。 |
| AL002 | Strip the UTF-8 BOM. / 移除 UTF-8 BOM。 |
| AL102 | Replace `(car (last expr))` with the original `(last expr)` when the wrapper contains no comments. / 外層呼叫沒有註解時，保留原樣的 `(last expr)`。 |
| AL103 | Add one `(vl-load-com)` after the file header on supported targets. / 支援 ActiveX 的目標在檔頭後加入一次 `(vl-load-com)`。 |
| AL202 | Quote integer literals for `CECOLOR` and `CETRANSPARENCY`. Unquote matching numeric literals for writable integer and real sysvars. / 為兩個指定系統變數的整數常值加上引號，或去除可寫入整數及實數系統變數的數字字串引號。 |
| AL501 | Normalize the command prefix to `_.` and add `_` to recognized option literals. / 補齊指令及已辨識選項的跨語系前綴。 |

## Configuration / 設定

The CLI looks for the nearest .autolisplintrc.json in the working directory and its parents. Use --config to select a file explicitly. CLI flags override settings, and --rule overrides severity by ID. Repeat --global and --ignore-pattern to replace the corresponding lists.

CLI 從執行目錄逐層向上尋找最近的 .autolisplintrc.json。可用 --config 指定檔案。CLI 參數優先，--rule 按規則編號覆寫嚴重性。

~~~json
{
  "target": "autocad",
  "security": false,
  "strict": true,
  "lang": "zh-TW",
  "rules": { "AL103": "off", "AL602": "warning" },
  "globals": ["shared-session"],
  "ignorePatterns": ["vendor/**", "**/generated/*.lsp"]
}
~~~

Patterns use forward slashes and support *, **, and ?. Settings-file patterns are relative to that file's directory. CLI patterns are relative to the working directory. Use --target lt or --target mac to enable AL701. Use --security to enable AL702.

Inline directives accept rule IDs separated by commas or spaces. Omit IDs to apply the directive to all rules. A region directive takes effect on the line where it appears.

~~~lisp
; autolisp-lint-disable-next-line AL401 -- Legacy entry point reads this variable.
(setq shared-session 1)
(tan x) ; autolisp-lint-disable-line AL101
; autolisp-lint-disable AL501
(command "_.LINE" pt1 pt2 "Close")
; autolisp-lint-enable AL501
~~~

## Library API / 程式介面

~~~js
import { lint, fixSource, formatJson } from "autolisp-lint";

const result = lint('(setvar "CECOLOR" 1)', { lang: "en" }, "example.lsp");
console.log(formatJson([result]));
const { output, appliedFixes } = fixSource('(setvar "CECOLOR" 1)');
~~~

Diagnostics include the rule ID, severity, file, span, and suggestion. Lines and columns are one-based. Offsets are zero-based UTF-16 code units measured after removal of an initial BOM. Span ends are exclusive.

Block comments start with `;|` and end at the first `|;`.

- AL201 checks literal system variable names against a whitelist and suggests likely typos within a Levenshtein distance of two. AL202 checks statically recognizable values against a typed subset.
- AL301 recognizes native `Long_PTR` consumers of ObjectID values. AL302 follows possibly nil results to consumers that require a value and recognizes bounded `ssname` traversal of the same selection set.
- AL401 recognizes file-level state initialized at load time and dynamic bindings established by every known same-file caller of a helper.
- AL501 checks command keywords at recognized prompts and skips operands such as layer, block, and file names.
- AL702 remains an opt-in audit. Deletions with a target traceable to `vl-filename-mktemp` include a temporary-file cleanup note.

AL202 uses the Phase 1 AutoLISP contract for CETRANSPARENCY and expects a string. Autodesk lists String in the AutoCAD LT 2016 reference and Integer in the AutoCAD 2026 Core reference. [AutoCAD LT 2016](https://help.autodesk.com/cloudhelp/2016/ENU/AutoCAD-LT/files/GUID-058580C9-43DE-4770-93C4-3DE1AB2F5287.htm), [AutoCAD 2026 Core](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Core/files/GUID-058580C9-43DE-4770-93C4-3DE1AB2F5287.htm).

Autodesk references for the other checks include the system variable index, CECOLOR, and the ActiveX utility method. [System Variables](https://help.autodesk.com/view/ACD/2026/ENU/?page=sysvars), [CECOLOR](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Core/files/GUID-703858E3-9038-406A-B499-90A0C05BECBF.htm), [GetObjectIdString](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-ActiveX-Reference/files/GUID-608ABDA5-D489-4DC8-B13E-643AA782B696.htm).

## Development / 開發驗證

~~~sh
npm run typecheck
npm run build
npm test
~~~
