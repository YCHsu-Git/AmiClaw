# AmiClaw

本地 AI 助理 VS Code 擴充（`ami-ai-claw` v1.0.1，MIT，作者 Y.C. Hsu）。以 Ollama 本地模型為核心，提供聊天面板、Agent 自動化工具系統、Team 多代理協作、UEFI 代碼審查、ToDo 任務隊列、心跳監控與 WhatsApp 整合等功能。

> 本 README 是整個工作區 markdown / 原始碼的**純入口索引**，僅指向實際存在的路徑。
> 最後更新：2026-12-17（依實際目錄盤點重寫；前版備份見 `archive/README_backup_2026-12-17.md`）。

---

## 目錄結構

```
AmiClaw/
├── README.md                    ← 本檔（入口索引）
├── ToDo.md                      維修計畫（3 組平行 code review 產物，2026-12-05）
├── package.json                 擴充 manifest（ami-ai-claw v1.0.1）
├── src/                         TypeScript 原始碼（見下方 src 索引）
├── docs/                        正式設計文件（5 個 md）
├── .github/                     GitHub Actions workflow + 代理技能
│   ├── workflows/               ci.yml / release.yml
│   └── skills/                  build-log-analyzer（僅腳本）/ pdf-table-to-csv
├── .vscode/                     settings.json（工作區設定）
├── .venv/                       Python 虛擬環境（不進 index）
├── .amiclaw/                    代理運行狀態（todo-queue / outputs / memory / pending_diff.patch）
├── memory/                      提示詞記憶系統（Prompt Memory System）
│   ├── README.md / INDEX.md
│   └── logs/prompts.jsonl       append-only 正式資料來源
├── scripts/                     維護 / 輔助腳本（Python + JS）
├── tools/                       一次性檢查腳本（check_*.js 等）
├── media/                       圖形資源（ami-ai-claw-activity.svg）
├── archive/                     歸檔區（不刪除，僅移入）
└── dist/                        編譯產物（不進 index）
```

根目錄另有非 md 專案檔：`package.json` / `package-lock.json` / `tsconfig.json` / `knip.json`、`build.bat`、`Dockerfile` + `docker-compose.yml`、`LICENSE`、`AmiClaw.ico` / `AmiClaw.png` / `AMI-AiClaw.png`、`.gitignore` / `.vscodeignore` / `.dockerignore`、`task_history.json`（ToDoManager 執行狀態）、`memory_keeper.py`。

---

## 檔案索引表

### docs/（5）

| 路徑 | 說明 |
|---|---|
| `docs/PROJECT_OVERVIEW.md` | 專案總覽（架構 / 技術棧 / 功能一覽） |
| `docs/architecture-and-roadmap.md` | 架構與路線圖（含原 Consolidated Notes 內容） |
| `docs/md-organization-history.md` | Markdown 整理歷史報告（路徑對應表） |
| `docs/refactoring-reports.md` | 重構報告合集（ToolExecutor / Chunk 08-09 / Tools Architecture 等） |
| `docs/uefi-code-review.md` | UEFI code review 文件（3-Stage Review Agent / Review Report） |

### src/（TypeScript 原始碼）

| 路徑 | 說明 |
|---|---|
| `src/extension.ts` | 擴充進入點（activation / 指令註冊） |
| `src/app.ts` | 應用層啟動邏輯 |
| `src/ollama-chat.ts` | Ollama 聊天核心 |
| `src/chat/` | AgentExecutor / QueryEngine / RefusalDetector / TaskQueue 等 |
| `src/autopilot/` | AutoPilot 分類器 / 政策 / 狀態機 |
| `src/providers/` | Provider Registry（Ollama / OpenAI 相容 API） |
| `src/tools/` | ToolExecutor / ToolRegistry / ToolPolicies / SandboxManager |
| `src/tools/handlers/` | 工具 Handler（FileSystem / Search / VCS / DevOps / Execution） |
| `src/tools/providers/` | 工具 Provider（Git / Network / LSP / Atlassian / Jenkins / Docker 等） |
| `src/context/` | System Prompt / Token 預算 / History 壓縮 |
| `src/team/` | TeamManager（多代理協作） |
| `src/services/` | Heartbeat / ToDoManager / WorkflowEngine / SessionNotes / TaskHistory / extractMemories |
| `src/webview/` | WebviewRenderer（聊天 UI 渲染） |
| `src/artifacts/` | Artifact 渲染器 |
| `src/debate/` | DebateEngine（多代理辯論引擎） |
| `src/panels/` | ChatPanelAdapter |
| `src/types/`、`src/utils/` | chat 型別定義 / ModelPricing |
| `src/memdir/` | 記憶目錄（memdir）子系統 |
| `src/integrations/` | WhatsApp 整合（waDaemon / waIpc / WhatsAppManager） |
| `src/*.test.js` 等散檔 | pairing / tailscale / qr-html / Reliability.test.js 等 |

### .github/

| 路徑 | 說明 |
|---|---|
| `.github/workflows/ci.yml` | CI workflow |
| `.github/workflows/release.yml` | Release workflow |
| `.github/skills/pdf-table-to-csv/` | PDF 表格轉 CSV 技能（SKILL.md + Python 腳本 + requirements-pdf.txt） |
| `.github/skills/build-log-analyzer/scripts/find-errors.ps1` | 建置 log 錯誤掃描腳本 |

### memory/（提示詞記憶系統）

| 路徑 | 說明 |
|---|---|
| `memory/README.md` | 系統說明 |
| `memory/INDEX.md` | 人工查閱用 Markdown 索引 |
| `memory/logs/prompts.jsonl` | 正式資料來源（append-only） |

### archive/（歸檔區）

| 路徑 | 說明 |
|---|---|
| `archive/README_backup_2026-12-17.md` | 本 README 前次整理前備份 |
| `archive/README_backup_2026-12-17_prereview.md` | 本 README 本次 review 前備份 |
| `archive/README_pre_cleanup_backup.md` | 前次清理前完整備份（legacy 488KB） |
| `archive/README_legacy_md_index.md` | 舊版 legacy md 索引（與 pre_cleanup_backup 內容相同，MD5 一致） |
| `archive/_reupdate/` | 逐行分析暫存（_dump_extension.txt / _lines.txt / _h1_index.txt / _mdlist.txt / _secmap.txt） |

### 其他

| 路徑 | 說明 |
|---|---|
| `ToDo.md` | 維修計畫（根目錄，3 組平行 code review 產物） |
| `scripts/` | 維護腳本（health-check / ollama-codex-proxy / auto_cleanup_todo 等） |
| `tools/` | 一次性檢查腳本（check_*.js / find_l144.js） |
| `.amiclaw/` | 代理運行狀態（todo-queue.json / outputs/（bg-*/cmd_* 任務輸出）/ memory/session-notes.md / pending_diff.patch） |

---

## 維護說明（新檔案放哪裡）

| 新檔類型 | 放置位置 |
|---|---|
| 正式設計文件 | `docs/` |
| GitHub Actions / 代理技能 | `.github/` |
| 提示詞記錄 | `memory/`（同步更新 INDEX.md） |
| 代理輸出 / 運行狀態 | `.amiclaw/` |
| 維護腳本 | `scripts/`；一次性檢查腳本 → `tools/` |
| 過時 / 被取代 / 重複檔 | `archive/`（僅歸檔，不刪除） |

原則：**根目錄不再新增 md**（入口僅 `README.md` 與工作用 `ToDo.md`）。

---

## 快速導覽

- **想了解專案是幹嘛的** → `docs/PROJECT_OVERVIEW.md` + 本檔
- **想看架構與路線圖** → `docs/architecture-and-roadmap.md`
- **想看已知問題 / 維修計畫** → `ToDo.md`
- **想看重構歷史** → `docs/refactoring-reports.md`
- **要找 UEFI review 文件** → `docs/uefi-code-review.md`
- **要看 md 整理歷史** → `docs/md-organization-history.md`

---

## 失效指標修正記錄（2026-12-17）

前版 README 引用之多數路徑已不存在，本次盤點後全數移除或改指實際路徑：

| 失效指標（已不存在） | 現況 |
|---|---|
| `.research/`（整目錄，6 個 md） | 目錄已消失，索引移除 |
| `docs/Tools.md`、`docs/HEARTBEAT_DESIGN.md`、`docs/TODO_SYSTEM_GUIDE.md`、`docs/Consolidated_Notes.md`、`docs/TOOLEXECUTOR_*.md` | 均已不存在（內容已整併），索引移除 |
| `.github/copilot-instructions.md`、`.github/instructions/`、`.github/skills/ami-*`、`sdl-handling`、`unit-test-review`、`uefi-code-review-skills.instructions.md`、`UEFI Code review.agent.md` | 已不存在；`.github/skills/` 現僅存 `pdf-table-to-csv/` 與 `build-log-analyzer/scripts/` |
| `archive/backups/*.bak`、`archive/AmiClawToDo.md`、`archive/Consolidated_Notes*.md`、`archive/_reupdate/*.md` | 已清除；`_reupdate/` 現僅存 2 個 txt |
| `.amiclaw/memory/MEMORY.md`、`.amiclaw/outputs/md_*.md`、`full_dump_v2/manifest.md` | 已不存在；`.amiclaw/outputs/` 現為 bg-*/cmd_* 任務輸出檔 |
| 「損毀檔修復說明」章節（引用 archive/backups） | 備份檔已清除，章節移除 |
| 「外掛內容歸檔指標」章節 | 內容已整併入上方檔案索引表，獨立章節移除 |