# `AutoLISP-Lint` 專案規格與執行計畫書（CLI 交接包）

> **專案代號**：`autolisp-lint`  
> **作者定位**：`whos-dwg` — Verifiable CAD Automation（可驗證的建築／室內製圖自動化）  
> **核心目標**：打造一個**專抓 AI 幻覺與 AutoCAD 實機地雷**的現代化 AutoLISP 靜態分析器（CLI + 規則引擎），未來可無縫擴展至自動修復（Auto-Fix）、AI Agent MCP 品質閘門、GitHub Action、VS Code 擴充套件與純瀏覽器診斷工具。

---

## 1. 背景與產品定位

### 1.1 為什麼要做 `AutoLISP-Lint`？
- **AI Vibe-Coding 時代的結構性缺口**：AutoLISP 免編譯、`APPLOAD` 即載即跑，是目前設計師最常用 LLM（ChatGPT / Claude / Gemini / Codex）生成的 CAD 自動化語言；但市面幾乎沒有現代化靜態分析工具（官方 VLIDE 陽春、現有 VS Code 套件多僅有高亮與括號配對）。
- **AI 寫 AutoLISP 的固定致命盲區**：LLM 訓練語料混雜 Common Lisp、Scheme 與老舊論壇程式碼，極易產生特定模式幻覺，在實際 AutoCAD（特別是 64-bit 與非英文／繁體中文環境）中直接崩潰或靜默破壞圖面。
- **跨國無國界優勢**：不同於圖層規範或圖框格式，AutoLISP 語法、系統變數型別、64-bit ActiveX 與國際化前綴規則全球 100% 通用，且純靜態分析**不依賴本機安裝 AutoCAD**，可在 Windows / macOS / Linux / CI / 瀏覽器毫秒級執行。

### 1.2 中長期演進願景與 6 大應用場景
1. **AI 生成腳本即時健檢**：VS Code 外掛或免安裝網頁版（WASM/JS），1 秒抓出 AI 幻覺與會卡死系統變數的地雷。
2. **AI Coding Agent 品質閘門（AI-in-the-Loop）**：封裝為 CLI / MCP Tool / Post-Edit Hook，讓 AI 寫完 `.lsp` 後自動 Lint → 自我修復至 0 Error → 才交給使用者。
3. **事務所「祖傳 LISP」庫盤點與升級**：批次掃描多年累積的無文件腳本，找出全域變數污染、系統變數洩漏與 64-bit / UTF-8 升級風險。
4. **跨 CAD 平台遷移評估**：透過 `--target=autocad|lt|mac|bricscad|zwcad` 標出不支援的 `vlax-*` ActiveX / COM / Express Tools 呼叫。
5. **開源專案與 Autodesk App Store CI/CD**：以 GitHub Action / `pre-commit` 攔截低級錯誤、UTF-8 BOM 與語系地雷。
6. **企業資安與程式碼合規審查**：偵測可疑的 `startapp`、`vlax-create-object`（如 `WScript.Shell`）、寫入登錄檔（`vl-registry-write`）與刪除檔案（`vl-file-delete`）。

---

## 2. 真實案例基準集（Golden Test Cases）

本計畫的規則庫並非憑空臆測，而是直接源自 `github.com/whos-dwg` 旗下 **22 支真實 AutoLISP 工具**逐行審查所揪出的實機必炸與靜默毀圖案例。MVP 完成時，必須能對這批真實缺陷達到 **100% 檢出率**：

| 來源工具 | 真實缺陷現象 | 對應預期規則 |
|---|---|---|
| `MBP_MBI.lsp` | 呼叫 `(tan ...)`（AutoLISP 無內建 `tan`，典型 AI 幻覺）；洩漏 30 個全域函式 | `AL101`, `AL401` |
| `CLL.lsp` / `CLN.lsp` | `(car (last pts))` 套用 Common Lisp 語義（AutoLISP `last` 直接回傳元素而非子串列）；`vla-get-ObjectID` 64-bit 風險 | `AL102`, `AL301` |
| `LayerDirector.lsp` | `(setvar "CETRANSPARENCY" -1)` 給整數而非字串 `"-1"`/`"ByLayer"` 每次必炸 | `AL202` |
| `Incblock.lsp` | 系統變數拼錯 `"ATREQ"`（應為 `"ATTREQ"`）必炸；未局部化變數；覆蓋全域 `*error*`；`"-insert"` 缺 `_.` | `AL201`, `AL401`, `AL402`, `AL501` |
| `H2A.lsp` | `(itoa (vla-get-ObjectID obj))` 64-bit 溢位；`"-LAYER"` 缺 `_.`；無 `*error*`/Undo 並洩漏 4 個 sysvar | `AL301`, `AL501`, `AL601`, `AL602` |
| `SmartImport.lsp` | `(command "_-HATCHEDIT" ss ...)` 14 個子選項缺 `_` 前綴；無 `*error*`/Undo | `AL501`, `AL601`, `AL602` |
| `CHSC.lsp` | 檔案含 **UTF-8 BOM**（AutoCAD ≤2020 `LISPSYS=0` 語法錯） | `AL002` |
| `CV2D.LSP` / `SXX.lsp` | `CMDECHO` 設 `0` 後未還原或硬改回 `1`；無 `*error*` 與 Undo | `AL601`, `AL602` |
| 全系列 13/22 支 | `*error*` 僅比對英文 `"Function cancelled"`，繁中 CAD 按 Esc 印出假錯誤 | `AL502` |
| 全系列 `verify_repository.py` | 舊檢查器不認識 `;| ... |;` 區塊註解 | `AL001` (Parser) |

---

## 3. 規則編號體系（MVP 第一階段：20 條核心規則）

規則採分區編號，每條規則包含 `id`、`severity`（`error` / `warning` / `info`）、`message`、`span`（行列號）與 `suggestion`（供人類與 AI Agent 修復用）：

### 0xx — 檔案編碼與語法層
- **`AL001` (error)**：括號／字串／`;| ... |;` 區塊註解未閉合或語法錯誤。
- **`AL002` (warning)**：檔案包含 UTF-8 BOM（於舊版 AutoCAD `LISPSYS=0` 載入失敗）。

### 1xx — AI 幻覺與語言誤用（核心賣點）
- **`AL101` (error)**：呼叫未定義且非 AutoLISP 內建之常見幻覺函式（如 `tan`, `asin`, `acos`, `ceil`, `floor`, `round`, `format`, `map`, `filter`, `reduce`, `first`, `second`, `rest`, `let`, `let*`, `setf`, `defvar`, `defun-q` 誤用等）。
- **`AL102` (error)**：Common Lisp 語義反模式——偵測 `(car (last ...))`、`cdr` 作用於 `(last ...)`（在 AutoLISP 中 `(last lst)` 直接回傳最後一個元素）。
- **`AL103` (warning)**：可疑的 `vl-load-com` 缺失——檔案使用 `vlax-*` / `vla-*` / `vlr-*` 但未呼叫 `(vl-load-com)`。

### 2xx — AutoCAD 系統變數（Sysvar）安全
- **`AL201` (error)**：`getvar` / `setvar` 使用未知或拼錯的系統變數名稱（如 `"ATREQ"`, `"OSMD"`），並提供近似拼字建議（Levenshtein distance）。
- **`AL202` (error)**：`setvar` 傳入型別錯誤（依據內建 Sysvar 型別表，例如 `CETRANSPARENCY` 必須為字串、`OSMODE`/`CMDECHO`/`ATTREQ` 必須為整數、`TEXTSIZE` 必須為數值）。
- **`AL203` (error)**：嘗試對唯讀系統變數呼叫 `setvar`（如 `ACADVER`, `DWGNAME`, `CMDACTIVE`）。

### 3xx — 64-bit ActiveX / COM 陷阱
- **`AL301` (error)**：直接使用 `vla-get-ObjectID`（特別是包在 `itoa` / `strcat` 中）而未判斷 64-bit 或未使用 `vla-GetObjectIdString`。
- **`AL302` (warning)**：未檢查 `vlax-ename->vla-object` / `entget` / `ssget` 回傳 `nil` 即直接操作。

### 4xx — 作用域與命名空間衛生
- **`AL401` (warning)**：`defun` 內的 `setq` 變數未宣告於 `(/ ...)` 區域變數清單（排除刻意的全域 `*var*` 命名慣例）。
- **`AL402` (error)**：直接以 `(defun *error* ...)` 覆蓋全域 `*error*`，未在 `c:*` 指令內局部化 `(/ *error* ...)`。
- **`AL403` (warning)**：在 `c:*` 指令內定義未局部化的巢狀 `(defun helper ...)`，導致全域函式名稱污染。

### 5xx — 國際化與多語系環境（繁中／非英文 AutoCAD）
- **`AL501` (warning)**：`(command ...)` / `(command-s ...)` / `(vl-cmdf ...)` 呼叫原生指令未使用 `_.` 前綴，或固定字串關鍵字缺少 `_` 前綴。
- **`AL502` (warning)**：`*error*` 僅比對英文 `"Function cancelled"` / `"quit / exit abort"`，未考慮非英文版 AutoCAD 取消訊息（或未整合多語系取消關鍵字）。

### 6xx — 狀態復原與操作安全性
- **`AL601` (warning)**：`c:*` 指令中修改了系統變數（`setvar`），卻未定義區域 `*error*` 處理常式進行還原，或將 `CMDECHO`/`OSMODE` 硬還原為常數（如 `1`）而非原值。
- **`AL602` (info/warning)**：`c:*` 指令修改圖面（呼叫 `entmake`/`entmod`/`entdel`/`command`/`vla-*`），但未包裹 Undo 群組（`vla-StartUndoMark` / `vla-EndUndoMark` 或 `_.UNDO` `"_Begin"` / `"_End"`）。

### 7xx — 跨平台相容性與資安規則（可透過 `--target` / `--security` 開啟）
- **`AL701` (warning)**：目標為 `lt` / `mac` 時，標記不支援的 Windows ActiveX (`vlax-*` / `vla-*` / `vlr-*`) 呼叫。
- **`AL702` (warning)**：資安審計——標記高風險外部操作：`startapp`, `vlax-create-object`, `vlax-get-or-create-object`, `vl-registry-write`, `vl-registry-delete`, `vl-file-delete`。

---

## 4. 技術架構設計

### 4.1 技術棧選擇建議
執行時可二選一（**推薦選項 A：TypeScript**）：
- **選項 A：TypeScript（Node.js 20+，零或極少外部相依）— 推薦**
  - 優勢：單一核心程式碼可直接同時驅動 **CLI (`npx autolisp-lint`)**、**VS Code Extension（無需額外執行環境）**、**GitHub Action**、**MCP Server** 與 **純瀏覽器網頁版**。
- **選項 B：Python（3.11+，`pyproject.toml`）**
  - 優勢：與現有 `verify_repository.py` 及 `LayerLab` / `dwg-skp-white-model` 技術棧一致，可透過 `pip`/`uvx` 發布。

### 4.2 模組目錄結構（以 TypeScript 為例，Python 同構）
```text
autolisp-lint/
├── src/
│   ├── lexer.ts              # 支援 ; 行註解、;|...|; 區塊註解、字串跳脫、dot-pair、quote、行列號
│   ├── parser.ts             # 產出帶精準 SourceSpan 的 S-expression AST（具錯誤恢復能力）
│   ├── knowledge/
│   │   ├── builtins.ts       # AutoLISP / Visual LISP 內建函式白名單 + 常見 AI 幻覺對照表
│   │   ├── sysvars.ts        # AutoCAD 系統變數表（名稱、型別、唯讀旗標、說明）
│   │   └── commands.ts       # 常見原生命令清單（供國際化檢查）
│   ├── rules/
│   │   ├── index.ts          # 規則註冊表與啟用／停用設定
│   │   ├── syntax.ts         # AL001, AL002
│   │   ├── hallucination.ts  # AL101, AL102, AL103
│   │   ├── sysvar.ts         # AL201, AL202, AL203
│   │   ├── activex.ts        # AL301, AL302
│   │   ├── scope.ts          # AL401, AL402, AL403
│   │   ├── locale.ts         # AL501, AL502
│   │   ├── recovery.ts       # AL601, AL602
│   │   └── security.ts       # AL701, AL702
│   ├── engine.ts             # 檔案掃描、設定檔 (.autolisplintrc.json) 載入、inline ignore (; autolisp-lint-disable-next-line)
│   ├── reporters/
│   │   ├── text.ts           # 人類可讀終端輸出（含原始碼片段與箭頭標記）
│   │   ├── json.ts           # 結構化 JSON（供 AI Agent / 程式整合）
│   │   └── sarif.ts          # SARIF 2.1.0（直接整合 GitHub Code Scanning）
│   └── cli.ts                # CLI 入口
├── tests/
│   ├── lexer.test.ts
│   ├── parser.test.ts
│   ├── rules/                # 每條規則獨立的 pass / fail 單元測試
│   └── fixtures/             # 最小重現範例與真實 CadLISP 基準測試
└── README.md
```

### 4.3 CLI 介面契約
```bash
# 檢查單一檔案或整個資料夾（支援 .lsp / .LSP / .mnl）
autolisp-lint check ./lsp

# 指定輸出格式（預設 text；AI Agent 用 json；GitHub Actions 用 sarif）
autolisp-lint check ./lsp --format json

# 指定目標平台與安全規則
autolisp-lint check ./lsp --target autocad --security

# 列出所有規則與說明
autolisp-lint rules

# Exit codes:
# 0 = 無 error（僅 info/warning 或全過）
# 1 = 至少存在 1 個 error（或啟用 --strict 時存在 warning）
# 2 = CLI 參數或設定檔錯誤
```

---

## 5. 分階段執行計畫（Execution Roadmap）

### Phase 1：核心解析器與 MVP 規則引擎（首要目標）
1. 初始化專案結構與測試框架（Vitest 或 pytest），零不必要重度相依。
2. 實作完整的 AutoLISP **Lexer + S-expression Parser**（嚴格支援 `;| ... |;` 巢狀／多行區塊註解、跳脫字元 `\"` `\\`、點對 `(a . b)`、`'expr`、UTF-8 BOM 偵測，以及精準 `line:col` span）。
3. 建立初版知識庫：`builtins`（完整 AutoLISP + `vl-*` / `vlax-*` / `vla-*` / `vlr-*` / `acet-*` 前綴規則與常見 AI 幻覺表）與 `sysvars`（涵蓋最常用 150+ AutoCAD 系統變數之型別與唯讀屬性）。
4. 實作第一批 **15–19 條規則**（`AL001`–`AL702`）與 `inline ignore` 註解支援。
5. 實作 CLI（`text` / `json` / `sarif` reporter）並確保所有規則都有正反面單元測試。

### Phase 2：真實資料集基準驗證與精準度調校
1. 針對 `whos-dwg` 的 22 支 `CadLISP` 工具（或模擬 fixture）執行全套掃描。
2. 驗證前述 8 支實機必炸工具的關鍵缺陷 **100% 檢出**，並將誤報率（False Positive）壓低至最低。
3. 補齊 `.autolisplintrc.json` 設定檔支援與完整 `README.md`（中英雙語，含快速上手與規則文件）。

### Phase 3：生態擴展（MVP 穩定後展開）
1. **Auto-Fix (`--fix`)**：安全自動修復（BOM 移除、區域變數補齊、命令前綴補齊）。
2. **AI Agent MCP Server**：暴露 `lint_autolisp_code` 與 `explain_rule` 工具，支援 Claude Code / Codex / Cursor / Antigravity。
3. **VS Code Extension & GitHub Action**：即時編輯器紅線提示與 CI 整合。

---

## 6. 驗收標準（Definition of Done for MVP）
- [ ] Lexer/Parser 正確處理 `;| ... |;` 區塊註解、字串內括號與分號、UTF-8 BOM，無無限迴圈或崩潰。
- [ ] 至少完成 `AL001`–`AL602` 核心規則與對應正反面單元測試，測試全數通過。
- [ ] CLI 支援 `check`（含遞迴掃描資料夾）、`rules`、`--format text|json|sarif` 與正確的 exit code。
- [ ] 針對第 2 節列出的真實缺陷情境（`tan`、`(car (last))`、`CETRANSPARENCY -1`、`ATREQ`、`vla-get-ObjectID`、全域 `*error*`、缺 `_.`、UTF-8 BOM）全部精準命中並回報正確行列號與修復建議。
