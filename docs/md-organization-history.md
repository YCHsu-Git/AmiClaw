# Historical md-organization reports

> This file was split out of README.md (original sections at L448–735 and L8347–8428).

# AmiClaw 工作區 Markdown 盤點報告

盤點時間：2026-09-02（僅探索，未修改任何檔案）
範圍：d:\Tools\AmiClaw，排除 node_modules / .git / dist / out
結果：**27 個 md 檔案**（node_modules 內另有 406 個第三方 md，不屬整理範圍）

---

## 1. 完整檔案清單

### A. 根目錄（6 個）

| 檔案 | 大小 | 最後修改 | 標題/主題 |
|---|---|---|---|
| `AmiClawToDo.md` | 4,202 B | 2026-08-29 23:37 | ## 功能比較 / 功能差異（AmiClaw vs claude-code）/ 優先事項清單（四階段戰略待辦）。中英混排，主題＝與 claude-code 的差異分析＋待辦路線圖。 |
| `Consolidated_Notes.md` | 10,995 B | 2026-09-02 09:16 | ## 演進時間軸 / 功能對比矩陣 / 已達成里程碑 / 統一開發戰略路線圖。中英混排，是 AmiClawToDo.md 同主題的「統合版」。 |
| `_audit_1.md` | 2,647 B | 2026-08-29 10:12 | src/ 目錄樹 + package.json scripts 審計筆記（agent 產物）。 |
| `_audit_3.md` | 1,369 B | 2026-08-29 10:37 | Chat message rendering 審計筆記（WebviewRenderer.ts 內嵌 HTML 渲染）。agent 產物。 |
| `_audit_4.md` | 1,307 B | 2026-08-29 10:40 | src/providers 審計筆記（ProviderRegistry）。agent 產物。 |
| — | — | — | ⚠️ **根目錄沒有 README.md**（已確認 README/readme/Readme 皆不存在）。 |

### B. docs/（3 個）— 正式文件區

| 檔案 | 大小 | 最後修改 | 標題/主題 |
|---|---|---|---|
| `docs/Tools.md` | 5,528 B | 2026-09-02 09:15 | ## 概覽 / Provider Registry / Tool Lifecycle Hooks / Webview 訊息 / 工具 Schema。工具系統設計文件（中文為主）。 |
| `docs/HEARTBEAT_DESIGN.md` | 1,610 B | 2026-08-09 02:35 | ## Overview / Architecture（HeartbeatService + WebUI 心跳燈）/ Implementation Plan。心跳功能設計文件（英文）。 |
| `docs/exploration/probe.md` | 704 B | 2026-08-31 01:34 | 「Probe succeeded. Top-level entries of D:\Tools\claude-code」— 是對**另一個專案（claude-code）**的探索記錄，與本專案無直接關係。 |

### C. .github/（10 個）— AI 代理指令/技能區

| 檔案 | 大小 | 最後修改 | 標題/主題 |
|---|---|---|---|
| `.github/UEFI Code review.agent.md` | **197,853 B** | 2026-08-04 03:55 | ⚠️ **損毀檔**：內容以 `Result: "---\nname: UEFI Code review...` 開頭，全文 2,280 個**字面 `\n`**、僅 1 個真實換行。是 UEFI 3-Stage Code Review agent（v1.4）的 dump，但被以「結果字串」形式寫入，非正常 markdown。 |
| `.github/copilot-instructions.md` | 220 B | 2026-08-06 11:23 | Mermaid Diagrams 指引，指向 `.github/instructions/mermaid.instructions.md`（含 start/end 標記，疑似自動維護）。 |
| `.github/uefi-code-review-skills.instructions.md` | 1,276 B | 2026-08-04 03:44 | `applyTo: "**"` 的指令檔，以 `<skills>` XML 清單引用 4 個 UEFI review skills。 |
| `.github/instructions/mermaid.instructions.md` | 4,165 B | 2026-08-06 11:23 | Mermaid 圖表工作流：LM Tools / VS Code Commands / slash commands / Rules。 |
| `.github/skills/ami-firmware-coding-standards/SKILL.md` | 7,109 B | 2026-05-21 23:02 | Purpose / When to Use / Validation Procedure（5 步）— AMI 固件編碼規範 skill 入口。 |
| `.github/skills/ami-firmware-coding-standards/Firmware_Coding_Standards.md` | 22,744 B | 2026-05-21 23:02 | 完整規範正文：Comment Style / Source Structure / Header Rules 等（12+ 章節）。 |
| `.github/skills/ami-module-developer-standards/SKILL.md` | 12,803 B | 2026-05-21 23:02 | 同上結構 — AMI 模組開發者指南 skill 入口。 |
| `.github/skills/ami-module-developer-standards/Module_Developer_Standards.md` | 18,521 B | 2026-05-21 23:02 | 完整指南正文：Severity Levels / File Header / Naming Conventions 等。 |
| `.github/skills/build-log-analyzer/SKILL.md` | 3,041 B | 2026-06-17 09:13 | 建置 log 分析 skill：找錯誤→根因→回報（附 scripts/find-errors.ps1）。 |
| `.github/skills/sdl-handling/SKILL.md` | 13,950 B | 2026-08-04 03:27 | ⚠️ **損毀檔**：同 `Result: "---\n...` 字面 `\n` 格式（342 個字面 \n、0 個真實換行）。主題＝AMI SDL (DSC/FDF) 處理。 |
| `.github/skills/unit-test-review/SKILL.md` | 24,096 B | 2026-08-04 03:27 | ⚠️ **損毀檔**：同上格式（371 個字面 \n、0 個真實換行）。主題＝EDK II/AMI 單元測試 review。 |

### D. .research/（2 個）— 研究筆記

| 檔案 | 大小 | 最後修改 | 標題/主題 |
|---|---|---|---|
| `.research/amiclawn_inventory.md` | 6,594 B | 2026-08-29 08:52 | 專案盤點（File Tree / Tech Stack / Entry Points / Overview），自動生成。⚠️ 檔名拼寫可疑：`amiclawn` 疑為 `amiclaw` 筆誤。 |
| `.research/claude_code_analysis.md` | 43,630 B | 2026-08-29 09:09 | Claude Code 深度分析：架構 / 工具系統 / Context 管理 / 權限等（0–3+ 章）。 |

### E. _reupdate/（3 個 md + 4 個 txt）— 逐行分析暫存區

| 檔案 | 大小 | 最後修改 | 標題/主題 |
|---|---|---|---|
| `_reupdate/08_ollama_3.md` | 40,060 B | 2026-08-30 03:09 | 「Chunk 08: src/ollama-chat.ts (lines 2041-3052)」逐行分析表。 |
| `_reupdate/09_src_a.md` | 30,955 B | 2026-08-30 01:14 | 「Chunk 09: src/autopilot + chat + context + debate」逐行分析表。 |
| `_reupdate/_test_gi.md` | 836 B | 2026-08-30 02:35 | .gitignore 逐行分析（測試產物）。 |
| （同目錄另有 `_dump.txt` 58KB、`_dump2.txt`、`_dump_extension.txt`、`_lines.txt`） | — | — | 暫存 dump 檔。 |

### F. .amiclaw/（2 個）— 代理運行狀態

| 檔案 | 大小 | 最後修改 | 標題/主題 |
|---|---|---|---|
| `.amiclaw/memory/MEMORY.md` | **0 B** | 2026-07-30 02:03 | 空檔（agent 持久記憶，尚未寫入）。 |
| `.amiclaw/memory/session-notes.md` | 1,683 B | 2026-08-29 00:15 | 任務筆記：架構對比（AmiClaw vs claude-code）/ Current State / Key Files / Errors & Fixes。 |
| `.amiclaw/outputs/full_dump_v2/manifest.md` | 13,938 B | 2026-08-29 23:52 | 全檔 manifest 表（為 re-update 分析重生成），純表格。 |

---

## 2. 目錄結構（與 md 相關層級）

```
d:\Tools\AmiClaw\
├── AmiClawToDo.md              ← 根目錄散落
├── Consolidated_Notes.md       ← 根目錄散落
├── _audit_1.md                 ← 根目錄散落（agent 暫存）
├── _audit_3.md                 ← 根目錄散落
├── _audit_4.md                 ← 根目錄散落
├── (無 README.md)
├── .amiclaw\
│   ├── memory\
│   │   ├── MEMORY.md           (0B 空檔)
│   │   └── session-notes.md
│   └── outputs\
│       └── full_dump_v2\
│           └── manifest.md
├── .github\
│   ├── UEFI Code review.agent.md        ⚠️損毀
│   ├── copilot-instructions.md
│   ├── uefi-code-review-skills.instructions.md
│   ├── instructions\
│   │   └── mermaid.instructions.md
│   └── skills\
│       ├── ami-firmware-coding-standards\
│       │   ├── SKILL.md
│       │   └── Firmware_Coding_Standards.md
│       ├── ami-module-developer-standards\
│       │   ├── SKILL.md
│       │   └── Module_Developer_Standards.md
│       ├── build-log-analyzer\
│       │   ├── SKILL.md
│       │   └── scripts\find-errors.ps1
│       ├── sdl-handling\
│       │   └── SKILL.md                     ⚠️損毀
│       └── unit-test-review\
│           └── SKILL.md                     ⚠️損毀
├── .research\
│   ├── amiclawn_inventory.md
│   └── claude_code_analysis.md
├── docs\
│   ├── HEARTBEAT_DESIGN.md
│   ├── Tools.md
│   └── exploration\
│       └── probe.md
├── _reupdate\
│   ├── 08_ollama_3.md
│   ├── 09_src_a.md
│   ├── _test_gi.md
│   └── (_dump.txt, _dump2.txt, _dump_extension.txt, _lines.txt)
└── node_modules\  (406 個第三方 md，不列入整理)
```

---

## 3. 觀察到的問題

### 3.1 疑似損毀/格式異常（最嚴重，需優先確認來源）
- **3 個 .github 檔案是「dump 字串」而非正常 markdown**：以 `Result: "---\nname: ...` 開頭，換行全是字面 `\n` 文字：
  - `.github/UEFI Code review.agent.md`（197KB，2,280 個字面 \n）
  - `.github/skills/sdl-handling/SKILL.md`（342 個字面 \n）
  - `.github/skills/unit-test-review/SKILL.md`（371 個字面 \n）
  - 推測：某次 agent 工具輸出被直接寫入檔案。若這些 skill 要實際使用，需先還原（把字面 `\n` 轉回換行、去掉 `Result: ` 前綴）。

### 3.2 同主題重複/交叉
- `AmiClawToDo.md`（8/29）與 `Consolidated_Notes.md`（9/2）主題高度重疊：都是「AmiClaw vs claude-code 功能對比＋戰略路線圖」。Consolidated_Notes 從檔名看是「統合版」，AmiClawToDo 疑為其前身/草稿。另 `.amiclaw/memory/session-notes.md` 也含同主題筆記。
- `.research/amiclawn_inventory.md` 與 `.amiclaw/outputs/full_dump_v2/manifest.md` 都是「專案檔案盤點」，性質重複（一個人讀、一個機械表格）。

### 3.3 命名不一致
- **中英混用**：根目錄/研究檔用中文標題（AmiClawToDo、Consolidated_Notes），docs/ 內 `Tools.md` 中文、`HEARTBEAT_DESIGN.md` 英文。
- **分隔符混用**：`Consolidated_Notes`（底線）vs `Tools`、`HEARTBEAT_DESIGN`（全大寫底線）vs `AmiClawToDo`（駝峰）vs `session-notes`（連字號）vs `mermaid.instructions.md`（點分）。
- **前綴不統一**：`_audit_*.md`（底線數字）、`_reupdate/08_*.md`（數字編號）、`_test_gi.md`。
- **疑似筆誤**：`.research/amiclawn_inventory.md` — `amiclawn` 疑應為 `amiclaw`。
- **大小寫混用**：`.github/UEFI Code review.agent.md`（檔名含空格 + 大小寫混雜）vs 其他全小寫連字號。

### 3.4 散落/不合理位置
- **根目錄 5 個 md**：其中 3 個 `_audit_*.md` 是 agent 一次性審計產物，放在根目錄雜亂；`AmiClawToDo.md`、`Consolidated_Notes.md` 是正式筆記卻無 docs/ 歸屬。
- **`_reupdate/` 整個目錄是暫存工作區**（逐行分析 chunk + dump），含測試檔 `_test_gi.md`，疑似過時（8/30 產物，分析任務應已完成）。
- **`docs/exploration/probe.md` 內容是關於 D:\Tools\claude-code（別專案）**，放本專案 docs/ 下名不副實。
- **`.amiclaw/outputs/` 堆積大量 cmd_*/py_* 暫存 txt**（含 600KB、493KB 大檔）＋兩代 full_dump（v1/v2），屬運行垃圾。
- **根目錄無 README.md**：專案缺入口說明文件。

### 3.5 疑似過時/草稿
- `_audit_1/3/4.md`：一次性審計筆記（8/29），無 _audit_2（缺號，或已刪）。
- `_reupdate/`：8/30 的逐行分析暫存，應為任務完成後可清除的垃圾。
- `.research/amiclawn_inventory.md`：8/29 自動生成盤點，與 manifest.md 重複。
- `.amiclaw/memory/MEMORY.md`：0 字节空檔。
- `docs/exploration/probe.md`：8/31 的 probe 測試紀錄。

---

## 4. README / 說明性 md 簡述

- **本專案沒有 README.md**（根目錄確認不存在）。
- 最接近「說明文件」的是：
  - `docs/Tools.md` — 工具系統設計文件：Provider Registry（Shell 相容層、Phase 3 分析工具、新增 Provider）、Tool Lifecycle Hooks（內建 hooks、自訂 hook、Telemetry）、Webview 訊息、工具 Schema。
  - `docs/HEARTBEAT_DESIGN.md` — 心跳功能設計：HeartbeatService 單例 + WebUI 心跳燈 + 實作計畫。
  - `.github/copilot-instructions.md` — 唯一根層「指令」md，僅指向 mermaid.instructions.md。
  - 各 skill 的 `SKILL.md` 是 agent 技能說明（Purpose/When to Use/Procedure），供 AI 代理使用而非人類閱讀。

---

## 5. 整理建議（供下一步決策，未執行）

1. **優先修復 3 個損毀 .github 檔**（還原字面 `\n`）或從來源重新取得。
2. 根目錄 5 個 md 歸位：正式筆記 → `docs/`（或建立 `notes/`），`_audit_*` → 併入 `.research/` 或清除。
3. 評估 `AmiClawToDo.md` vs `Consolidated_Notes.md` 合併（後者較新且更完整）。
4. `_reupdate/` 與 `.amiclaw/outputs/` 暫存垃圾可清除（先確認 re-update 任務已完结）。
5. 統一命名規範（建議：全小寫連字號、英文；docs/ 內文件以英文為主、中文為輔）。
6. 補建根目錄 `README.md`（可從 `.research/amiclawn_inventory.md` 的 Project Overview 發展）。
7. `docs/exploration/probe.md` 移至 `.research/` 或刪除（內容屬別專案）。
8. 修正 `amiclawn_inventory.md` 檔名筆誤。
# md 整理執行報告（md_organization_result）

- **執行時間**：2026-09-02（Worker #4，整理步驟 1：搬移/歸檔/對應表）
- **依據**：`.amiclaw/outputs/md_inventory_report.md`（2026-09-02 盤點，27 個 md；原 `md_organization_plan.md` 不存在，改依盤點報告第 5 節建議執行）
- **原則**：不刪除任何檔案；`node_modules/`、`.git/`、`dist/`、`out/` 完全不碰；重複檔以統合版為準、另一份移入 `archive/`。

## 執行摘要

| 項目 | 數 | 說明 |
|---|---|---|
| 搬移（move） | 10 | 根目錄 5 + docs/exploration 1 + _reupdate 3 + docs 舊快照 1 |
| 重命名（rename） | 1 | `amiclawn_inventory.md` → `amiclaw_inventory.md`（筆誤修正） |
| 保留原位 | 16 | docs 2 + .github 11（路徑被引用，不可搬移）+ .research 1 + .amiclaw 3 |
| 歸檔至 archive/ | 6 個 md | `AmiClawToDo.md`、`Consolidated_Notes.md`（舊快照）、`_reupdate/` 3 個（另隨附 4 個 txt） |
| 刪除 | 0 | 無任何刪除 |

> 盤點後新生成、不屬 27 個範圍的檔案（前/並行 worker 產物，僅收錄不搬移）：`README.md`、`archive/README.md`、`docs/TODO_SYSTEM_GUIDE.md`、`docs/TOOLEXECUTOR_REFACTOR_GUIDE.md`、`docs/TOOLEXECUTOR_COMPLETION_REPORT.md`、`.amiclaw/outputs/md_inventory_report.md`、`archive/backups/*.bak`（3 個損毀檔修復前備份）。

## 對應表（原路徑 → 新路徑 + 動作）

### 根目錄（5 個 → 0 個）

| 原路徑 | 新路徑 | 動作 |
|---|---|---|
| `AmiClawToDo.md` | `archive/AmiClawToDo.md` | 歸檔 — 與 `Consolidated_Notes.md` 同主題重複（AmiClaw vs claude-code 對比＋路線圖）；以統合版 `docs/Consolidated_Notes.md` 為準，本檔（8/29 前身/草稿）移入 archive |
| `Consolidated_Notes.md` | `docs/Consolidated_Notes.md` | 搬移 — 統合版（14:02, 16,308 B，含 ToolExecutor 重構完成章節，為最新最完整），歸入正式文件區 docs/ |
| `_audit_1.md` | `.research/_audit_1.md` | 搬移 — 一次性審計產物（src/ 目錄樹 + package.json scripts） |
| `_audit_3.md` | `.research/_audit_3.md` | 搬移 — 一次性審計產物（Chat message rendering） |
| `_audit_4.md` | `.research/_audit_4.md` | 搬移 — 一次性審計產物（src/providers） |

### docs/（盤點 3 個 + 盤點後舊快照 1 個）

| 原路徑 | 新路徑 | 動作 |
|---|---|---|
| `docs/Tools.md` | `docs/Tools.md` | 保留原位 — 工具系統設計文件 |
| `docs/HEARTBEAT_DESIGN.md` | `docs/HEARTBEAT_DESIGN.md` | 保留原位 — 心跳功能設計文件 |
| `docs/exploration/probe.md` | `.research/probe.md` | 搬移 — 內容是對 D:\Tools\claude-code（別專案）的探索記錄，改列研究筆記 |
| `docs/Consolidated_Notes.md`（13:37 舊快照, 14,619 B，盤點後產物） | `archive/Consolidated_Notes.md` | 歸檔 — 與根目錄新版（14:02, 16,308 B）同主題；以較新較大者為準保留於 docs/，此舊快照移入 archive（未刪除） |

### .github/（11 個 — 全部保留原位）

> 此區路徑被 `uefi-code-review-skills.instructions.md`（`applyTo: "**"`）與 `copilot-instructions.md` 引用，不可搬移。

| 原路徑 | 新路徑 | 動作 |
|---|---|---|
| `.github/UEFI Code review.agent.md` | 同左 | 保留原位 — 197,853 B 損毀 dump 已修復（去 `Result:` 前綴、字面 `\n` 還原為真實換行、YAML frontmatter 完整；197,118 B / 2,278 真實換行）；修復前原始備份存於 `archive/backups/UEFI-Code-review.agent.md.bak` |
| `.github/copilot-instructions.md` | 同左 | 保留原位 |
| `.github/uefi-code-review-skills.instructions.md` | 同左 | 保留原位 |
| `.github/instructions/mermaid.instructions.md` | 同左 | 保留原位 |
| `.github/skills/ami-firmware-coding-standards/SKILL.md` | 同左 | 保留原位 |
| `.github/skills/ami-firmware-coding-standards/Firmware_Coding_Standards.md` | 同左 | 保留原位 |
| `.github/skills/ami-module-developer-standards/SKILL.md` | 同左 | 保留原位 |
| `.github/skills/ami-module-developer-standards/Module_Developer_Standards.md` | 同左 | 保留原位 |
| `.github/skills/build-log-analyzer/SKILL.md` | 同左 | 保留原位 |
| `.github/skills/sdl-handling/SKILL.md` | 同左 | 保留原位 — 損毀 dump 已修復（342 真實換行）；備份 `archive/backups/sdl-handling.SKILL.md.bak` |
| `.github/skills/unit-test-review/SKILL.md` | 同左 | 保留原位 — 損毀 dump 已修復（371 真實換行）；備份 `archive/backups/unit-test-review.SKILL.md.bak` |

### .research/（盤點 2 個 + 接收搬移 4 個）

| 原路徑 | 新路徑 | 動作 |
|---|---|---|
| `.research/amiclawn_inventory.md` | `.research/amiclaw_inventory.md` | 重命名 — 檔名筆誤修正（`amiclawn` → `amiclaw`） |
| `.research/claude_code_analysis.md` | 同左 | 保留原位 |
| `_audit_1.md`（根目錄） | `.research/_audit_1.md` | 搬移（見根目錄表） |
| `_audit_3.md`（根目錄） | `.research/_audit_3.md` | 搬移（見根目錄表） |
| `_audit_4.md`（根目錄） | `.research/_audit_4.md` | 搬移（見根目錄表） |
| `docs/exploration/probe.md` | `.research/probe.md` | 搬移（見 docs/ 表） |

### _reupdate/（3 個 md + 4 個 txt → archive/_reupdate/）

| 原路徑 | 新路徑 | 動作 |
|---|---|---|
| `_reupdate/08_ollama_3.md` | `archive/_reupdate/08_ollama_3.md` | 歸檔 — 8/30 逐行分析暫存（Chunk 08: ollama-chat.ts），re-update 任務已完成 |
| `_reupdate/09_src_a.md` | `archive/_reupdate/09_src_a.md` | 歸檔 — 8/30 逐行分析暫存（Chunk 09: autopilot+chat+context+debate） |
| `_reupdate/_test_gi.md` | `archive/_reupdate/_test_gi.md` | 歸檔 — .gitignore 逐行分析（測試產物） |
| `_reupdate/_dump.txt`、`_dump2.txt`、`_dump_extension.txt`、`_lines.txt` | `archive/_reupdate/`（同目錄） | 歸檔 — 暫存 dump 檔（4 個 txt 隨目錄一併移入） |

### .amiclaw/（3 個 — 全部保留原位）

| 原路徑 | 新路徑 | 動作 |
|---|---|---|
| `.amiclaw/memory/MEMORY.md` | 同左 | 保留原位 — 0 B 空檔（agent 持久記憶，尚未寫入；留待後續 worker 處理） |
| `.amiclaw/memory/session-notes.md` | 同左 | 保留原位 — 任務筆記 |
| `.amiclaw/outputs/full_dump_v2/manifest.md` | 同左 | 保留原位 — 全檔 manifest 表 |

## 驗證（2026-09-02 14:16 執行後全盤掃描）

- 全工作區 md 共 **34 個**（盤點 27 + 盤點後新生成 7）；`node_modules/` 內 406 個第三方 md 未動。
- 根目錄 md 僅剩 `README.md`（入口索引，盤點後建立）。
- `archive/` 收錄：`AmiClawToDo.md`、`Consolidated_Notes.md`（舊快照）、`_reupdate/`（3 md + 4 txt）、`backups/`（3 個 .bak）、`README.md`（歸檔說明）。
- 3 個損毀 .github md 已確認修復：`literal \n` 剩餘 0–3 個（僅文字內容中的字面引用）、真實換行 2,278 / 342 / 371、frontmatter 以 `---` 正常開頭。
- **0 刪除**；node_modules / .git / dist / out 未觸碰。

## 後續 worker 待辦（本次未做）

1. `.amiclaw/memory/MEMORY.md` 0 B 空檔 → 補寫或確認。
2. `README.md` 已存在（前 worker 建立），可再校對。
3. `docs/TOOLEXECUTOR_COMPLETION_REPORT.md` 為本次掃描時新出現（14:1x），屬並行 worker 產物，保留原位。
---
name: UEFI Code review
description: 'UEFI 3-Stage Code Review – Single-Stretch by Intent, Resumable by Design'
mode: agent
tools: [codebase, editFiles, runCommands, problems, fetch]
---

# MD 整理報告（md_cleanup_report）

- **日期**：2026-09-02（執行階段）
- **工作區**：`d:\Tools\AmiClaw`
- **原則**：安全優先——只刪除有明確證據的重複與測試殘留；功能性配置與分析資料一律不動。

## 一、整理前快照（36 個 .md，合計 562,860 bytes）

| 大小 (bytes) | 路徑 |
| ---: | --- |
| 0 | .amiclaw/memory/MEMORY.md |
| 1,683 | .amiclaw/memory/session-notes.md |
| 13,938 | .amiclaw/outputs/full_dump_v2/manifest.md |
| 12,709 | .amiclaw/outputs/md_inventory_report.md |
| 7,305 | .amiclaw/outputs/md_organization_result.md |
| 197,118 | .github/UEFI Code review.agent.md |
| 220 | .github/copilot-instructions.md |
| 4,165 | .github/instructions/mermaid.instructions.md |
| 22,744 | .github/skills/ami-firmware-coding-standards/Firmware_Coding_Standards.md |
| 7,109 | .github/skills/ami-firmware-coding-standards/SKILL.md |
| 18,521 | .github/skills/ami-module-developer-standards/Module_Developer_Standards.md |
| 12,803 | .github/skills/ami-module-developer-standards/SKILL.md |
| 3,041 | .github/skills/build-log-analyzer/SKILL.md |
| 13,654 | .github/skills/sdl-handling/SKILL.md |
| 24,064 | .github/skills/unit-test-review/SKILL.md |
| 1,276 | .github/uefi-code-review-skills.instructions.md |
| 2,647 | .research/_audit_1.md |
| 1,369 | .research/_audit_3.md |
| 1,307 | .research/_audit_4.md |
| 6,594 | .research/amiclaw_inventory.md |
| 43,630 | .research/claude_code_analysis.md |
| 704 | .research/probe.md |
| 7,091 | README.md |
| 4,202 | archive/AmiClawToDo.md |
| 14,619 | archive/Consolidated_Notes.md |
| 16,339 | archive/Consolidated_Notes_root_dup.md |
| 2,126 | archive/README.md |
| 40,060 | archive/_reupdate/08_ollama_3.md |
| 30,955 | archive/_reupdate/09_src_a.md |
| 836 | archive/_reupdate/_test_gi.md |
| 16,339 | docs/Consolidated_Notes.md |
| 1,610 | docs/HEARTBEAT_DESIGN.md |
| 8,943 | docs/TODO_SYSTEM_GUIDE.md |
| 5,846 | docs/TOOLEXECUTOR_COMPLETION_REPORT.md |
| 11,765 | docs/TOOLEXECUTOR_REFACTOR_GUIDE.md |
| 5,528 | docs/Tools.md |

## 二、實際刪除的檔案（3 個，共 17,879 bytes）

| 檔案 | 大小 | 理由 | 驗證 |
| --- | ---: | --- | --- |
| `archive/Consolidated_Notes_root_dup.md` | 16,339 | 與 `docs/Consolidated_Notes.md` 完全重複 | MD5 兩者皆為 `5034189e26da8524f82177ea7ee68ab8`（刪前即時驗證） |
| `.research/probe.md` | 704 | 測試殘留，內容為別的工作區 `D:\Tools\claude-code` 的目錄清單 probe 輸出，與本專案無關 | 已讀取內容確認 |
| `archive/_reupdate/_test_gi.md` | 836 | `.gitignore` 行分析測試殘留（L1–L7 逐行註解），非正式分析資料 | 已讀取內容確認 |

## 三、保留不動的項目

- **`.github/` 全部**（10 個 .md，含 UEFI code review agent、skills、instructions）— 功能性配置，未動。
- **`.amiclaw/` 全部**（含 `memory/MEMORY.md` 空檔、`memory/session-notes.md`、`outputs/` 下 3 個過時報告）— 功能性配置與歷史輸出，未動。
- **`archive/_reupdate/` 其餘檔案**：`08_ollama_3.md`、`09_src_a.md`、`_dump.txt`、`_dump2.txt`、`_dump_extension.txt`、`_lines.txt` — 分析資料，未動。
- **`archive/` 其餘檔案**：`AmiClawToDo.md`、`Consolidated_Notes.md`（14,619 bytes，與 docs 版不同版本，無重複證據，保留）、`README.md`。
- **`docs/` 既有 6 個檔案** — 全部保留。
- **根目錄 `README.md`** — 未動。

## 四、新增檔案（2 個）

| 檔案 | 用途 |
| --- | --- |
| `docs/README.md` | docs/ 索引：各檔案主題 + 指向 archive 與 .research 的說明 |
| `docs/md_cleanup_report.md` | 本報告 |

## 五、未執行的建議（留待後續決定）

1. **命名風格統一**：docs/ 內混用 `Consolidated_Notes.md`（snake_case）、`Tools.md`（PascalCase）、`HEARTBEAT_DESIGN.md`（UPPER_SNAKE）等風格；建議日後統一為 PascalCase 或 kebab-case，但本次未移動/改名任何檔案。
2. **`.amiclaw/outputs/` 過時報告**（`md_inventory_report.md`、`md_organization_result.md`、`full_dump_v2/manifest.md`）：屬工具自身輸出，建議確認無參考價值後由使用者自行清理。
3. **`.amiclaw/memory/MEMORY.md` 為 0-byte 空檔**：建議確認是否應保留作為記憶載入點，或於下次記憶寫入時自然填充。
4. **`archive/Consolidated_Notes.md`（14,619 bytes）** 與 `docs/Consolidated_Notes.md`（16,339 bytes）內容相近但不同版本，無重複證據故保留；建議使用者比對後決定 archive 版是否過時。

## 六、整理後統計

- 剩餘 .md 數量：**35**（36 − 3 + 2 新增）
- 剩餘總大小：見回報（含新增 2 檔）
