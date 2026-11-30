# AutoLISP Lint

AutoLISP Lint 在載入圖面前檢查 AutoCAD 的 `.lsp` 與 `.mnl` 原始碼，找出拼錯或不存在的函式、系統變數型別錯誤，以及跨語系指令與圖面還原問題。隨附的 Agent Skill 讓 Codex 在撰寫或修改 AutoLISP 時套用相同規則、預覽可安全套用的修正，並重新檢查修改範圍。

Check AutoLISP and Visual LISP scripts before loading them into a drawing. The CLI reports likely mistakes in hand-written or AI-generated code, including unsupported functions, system variable type mismatches, and missing Undo groups. The bundled Agent Skill gives Codex and other compatible coding agents a repeatable review workflow with CAD-specific examples and CLI verification.

## Installation and quick start / 安裝與快速開始

The CLI requires Node.js 20 or later. Once the package is published to npm, run it directly with `npx` or install it locally with `npm install --save-dev autolisp-lint`.

~~~sh
npx autolisp-lint check ./lsp
npx autolisp-lint check ./lsp --target lt --lang zh-TW
npx autolisp-lint check ./lsp --target mac --format json
npx autolisp-lint check ./lsp --strict --format sarif
npx autolisp-lint rules --lang zh-TW
~~~

From a source checkout, run the same checks using the built CLI.

~~~sh
npm ci
npm run build
node dist/cli.js check ./lsp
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
npx autolisp-lint check ./lsp --fix-dry-run --format json
npx autolisp-lint check ./lsp --fix
~~~

`--fix-dry-run` shows proposed edits and remaining diagnostics without writing. Text previews show the location, rule, and before and after text of each edit. `--fix` writes changed files as UTF-8. Both modes use the remaining diagnostics to determine the exit code and honor rule settings and inline ignores.

`--fix-dry-run` 顯示預計編輯的內容與剩餘診斷，文字預覽逐筆列出位置、規則與前後文字。`--fix` 將有變更的檔案以 UTF-8 寫回。兩種模式都依修正後的診斷決定結束代碼，並遵守規則設定與行內忽略指令。

JSON reports in both fix modes include per-file `changed`, `appliedFixes`, and `edits`, plus top-level `fixes` with `mode` (`"write"` or `"dry-run"`), `filesChanged`, and `appliedFixes`. Edits are listed in application order, with one-based UTF-16 coordinates in the text at the time of the edit. One fix may contain multiple edits. In dry-run mode the counts describe proposed changes. Plain JSON checks retain the `{ files, summary }` shape.

| Rule | Safe changes / 安全修正範圍 |
| --- | --- |
| AL001 | Add the leading zero to real literals such as `-.5` → `-0.5`. / 實數小數點前補零。 |
| AL002 | Strip the UTF-8 BOM. / 移除 UTF-8 BOM。 |
| AL102 | Replace `(car (last expr))` with the original `(last expr)` when the wrapper contains no comments. / 外層呼叫沒有註解時，保留原樣的 `(last expr)`。 |
| AL103 | Add one `(vl-load-com)` after the file header. For LT and Mac targets, review AL103 diagnostics manually. / 在檔頭後加入一次 `(vl-load-com)`。LT 與 Mac 目標須手動處理 AL103 診斷。 |
| AL202 | Quote integer literals for `CECOLOR` and unquote eligible numeric strings for writable integer and real sysvars, such as `"-1"` → `-1` for `CETRANSPARENCY`. Correct a numeric `DIMDSEP` argument by hand. / 為 `CECOLOR` 的整數常值加上引號，或去除可安全轉換的數字字串引號。`DIMDSEP` 的數值引數須手動修正。 |
| AL501 | Normalize the command prefix to `_.` and add `_` to recognized option literals. / 補齊指令及已辨識選項的跨語系前綴。 |

## Agent Skill / 安裝技能

Copy the entire [`skills/autolisp-lint`](skills/autolisp-lint) directory from this checkout or from `node_modules/autolisp-lint/skills/autolisp-lint` after installing the npm package. Keep `SKILL.md`, `agents/`, and `references/` together.

- **Codex** — Use `~/.agents/skills/autolisp-lint` for your account or `.agents/skills/autolisp-lint` in a project. If your Codex setup loads user skills from `~/.codex/skills`, copy the folder to `~/.codex/skills/autolisp-lint`. Invoke it with `$autolisp-lint`, for example “`$autolisp-lint` review `lsp/draw.lsp` for AutoCAD LT.” Restart Codex if the skill does not appear. [Codex skill locations](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills).
- **Other Agent Skills hosts** — Copy the same directory into the host's skill location or import it with the host's installer. Invoke `autolisp-lint` using the host's skill selector and make the CLI available in the agent's environment. [Agent Skills specification](https://agentskills.io/specification).

## GitHub code scanning / 程式碼掃描

After the npm release, add the following as `.github/workflows/autolisp-sarif.yml`. Replace `./lsp` with the path to your AutoLISP files. The workflow uploads SARIF 2.1.0 on pushes, including when the checker finds diagnostics. The generation step fails on CLI or input errors. Private repositories require GitHub Code Security. [Uploading SARIF to GitHub](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/integrate-with-existing-tools/upload-sarif-file).

~~~yaml
name: AutoLISP code scanning
on: push

permissions:
  actions: read
  contents: read
  security-events: write

jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Generate SARIF
        run: |
          status=0
          npx --yes autolisp-lint@0.1.0 check ./lsp --format sarif > autolisp-lint.sarif || status=$?
          test "$status" -le 1 && test -s autolisp-lint.sarif
      - uses: github/codeql-action/upload-sarif@v4
        with:
          sarif_file: autolisp-lint.sarif
~~~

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

Patterns use forward slashes and support *, **, and ?. Settings-file patterns are relative to that file's directory. CLI patterns are relative to the working directory.

`--target lt` models AutoCAD LT 2024 and later on Windows. AL701 reports external COM and VBA entry points such as `vlax-create-object`, `vla-GetInterfaceObject`, and `vl-vbarun`. LT supports `vl-load-com`, `vlax-get-acad-object`, curve measurement, and many core AutoCAD ActiveX APIs. With `--target mac`, AL701 reports `vl-load-com`, all `vla-*`, `vlax-*`, and `vlr-*` calls, and VBA calls. Use `--security` to enable AL702. [Autodesk AutoLISP release changes](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-AutoLISP/files/GUID-037BF4D4-755E-4A5C-8136-80E85CCEDF3E.htm), [AutoCAD LT drawing object functions](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-LT-AutoLISP-Reference/files/GUID-DF1CB039-265D-4D17-A86E-EF966DC4C14B.htm).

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

Import the pure core into an ES module. It takes source text and returns diagnostics, proposed edits, or formatted report strings. File I/O belongs to the caller, and the core has zero runtime dependencies or Node.js imports.

~~~js
import { lint, fixSource, listRules, formatJson, formatSarif, formatText } from "autolisp-lint";

const source = '(setvar "CECOLOR" 1)';
const file = "example.lsp";
const result = lint(source, { lang: "en" }, file);
console.log(formatJson([result]));
console.log(formatSarif([result]));
console.log(formatText([result]));
const rules = listRules("zh-TW");
const { output, appliedFixes, edits } = fixSource(source, {}, file);
~~~

Diagnostics include the rule ID, severity, file, span, and suggestion. Lines and columns are one-based. Offsets are zero-based UTF-16 code units measured after removal of an initial BOM. Span ends are exclusive.

Block comments start with `;|` and end at the first `|;`.

## 19 rules / 規則總覽

| Rule | Checks |
| --- | --- |
| AL001 | Invalid AutoLISP syntax, including leading-dot decimals. |
| AL002 | UTF-8 byte order marks. |
| AL101 | Unsupported or misspelled functions. |
| AL102 | Use of `car` or related accessors on a `last` result. |
| AL103 | ActiveX calls without `vl-load-com`. |
| AL201 | Likely misspelled system variable names. |
| AL202 | Type mismatches in `setvar` calls. |
| AL203 | Writes to read-only system variables. |
| AL301 | Uses of `vla-get-ObjectID` that risk losing 64-bit precision. |
| AL302 | Potentially `nil` results reaching calls that require a value. |
| AL401 | Assignments to variables without a local binding. |
| AL402 | `*error*` definitions that can overwrite the global handler. |
| AL403 | Nested helpers defined without local bindings. |
| AL501 | Built-in commands and recognized options missing international prefixes. |
| AL502 | Error handlers that check only English cancellation messages. |
| AL601 | System variables that may escape restoration. |
| AL602 | Drawing changes without a matching Undo group. |
| AL701 | Automation APIs unsupported on the selected CAD target. |
| AL702 | High-risk OS or COM calls when `--security` is enabled. |

- AL201 checks literal system variable names against a whitelist and suggests likely typos within a Levenshtein distance of two. AL202 checks statically recognizable values against a typed subset.
- AL301 recognizes native `Long_PTR` consumers of ObjectID values. AL302 follows possibly nil results to consumers that require a value and recognizes bounded `ssname` traversal of the same selection set.
- AL401 recognizes file-level state initialized at load time and dynamic bindings established by every known same-file caller of a helper.
- AL501 checks command keywords at recognized prompts and skips operands such as layer, block, and file names.
- AL702 remains an opt-in audit. Deletions with a target traceable to `vl-filename-mktemp` include a temporary-file cleanup note.

AL202 expects an integer for `CETRANSPARENCY` in AutoCAD 2026. Use `-1` for ByLayer, `-2` for ByBlock, and `0`–`90` for a percentage. AutoCAD 2026 Core Console rejected `-3` in `setvar`. The fixer leaves values such as `"ByLayer"` for manual review. Older releases differed, including AutoCAD LT 2016, whose reference lists a string. [AutoCAD LT 2016 CETRANSPARENCY](https://help.autodesk.com/cloudhelp/2016/ENU/AutoCAD-LT/files/GUID-058580C9-43DE-4770-93C4-3DE1AB2F5287.htm), [AutoCAD 2026 CETRANSPARENCY](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Core/files/GUID-058580C9-43DE-4770-93C4-3DE1AB2F5287.htm).

`CECOLOR` takes strings such as `"ByLayer"` and ACI colors `"1"` through `"255"`. `DIMDSEP` takes a character string, for example `(setvar "DIMDSEP" ",")`. [CECOLOR](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Core/files/GUID-703858E3-9038-406A-B499-90A0C05BECBF.htm), [System Variables](https://help.autodesk.com/view/ACD/2026/ENU/?page=sysvars), [GetObjectIdString](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-ActiveX-Reference/files/GUID-608ABDA5-D489-4DC8-B13E-643AA782B696.htm).

## Development / 開發驗證

~~~sh
npm run typecheck
npm run build
npm test
npm pack --dry-run
~~~

[MIT License](LICENSE)
