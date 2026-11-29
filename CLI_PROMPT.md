# CLI 啟動指令提示詞（可直接複製貼到 Claude Code / Codex / Gemini CLI / agy）

請先完整閱讀當前目錄下的 `PROJECT_SPEC.md`，並依據其中的架構、規則編號與分階段計畫，開始建置 **`autolisp-lint`** 的 **Phase 1 MVP**。

執行前請先確認並遵循以下要求：
1. **技術棧**：優先採用 **TypeScript（Node.js 20+、Vitest）**，除非當前環境沒有 Node.js（若無則改用 Python 3.11+ 與 pytest）。請先檢查本機工具鏈再初始化專案。
2. **實作順序**：
   - Step 1：初始化專案設定、目錄結構與測試框架。
   - Step 2：實作支援 `;| ... |;` 區塊註解、UTF-8 BOM 偵測、字串跳脫與精準行列號（`SourceSpan`）的 AutoLISP Lexer 與 S-expression Parser，並寫完單元測試。
   - Step 3：建立 `knowledge/`（AutoLISP/Visual LISP 內建函式與常見 AI 幻覺表、150+ AutoCAD 系統變數型別與唯讀表）。
   - Step 4：實作 `AL001`–`AL702` 規則引擎、inline ignore 支援與 `text` / `json` / `sarif` 三種 Reporter，並為每條規則撰寫正反面單元測試。
   - Step 5：實作 `cli.ts`（`check`、`rules`、`--format`、`--target`、`--security`、`--strict`），建立包含第 2 節所有真實缺陷案例的 `tests/fixtures/` 並實際跑一次 CLI 驗收。
3. **品質要求**：
   - 嚴格保持模組化，不要把所有程式碼塞進單一巨石檔案。
   - 每個階段完成後執行測試並確認全數通過，最後輸出測試結果與 CLI 試跑輸出摘要。
