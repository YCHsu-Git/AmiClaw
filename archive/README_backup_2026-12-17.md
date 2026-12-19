# AmiClaw

本地 AI 助理 VS Code 擴充（`ami-ai-claw`，MIT，作者 Y.C. Hsu）。核心圍繞 Ollama 本地模型，提供聊天面板、Agent 技能、UEFI 代碼審查、ToDo 任務隊列與心跳監控等功能。

> 本 README 於 2026-09-02 的「md 整理」作業中建立，作為整個工作區 markdown 文件的入口索引。
> 整理細節與完整對應表見 `.amiclaw/outputs/md_organization_result.md`。

---

## 目錄結構（md 相關）

```
AmiClaw/
├── README.md                        ← 本檔（入口索引）
├── docs/                            正式設計文件
├── .github/                         AI 代理指令 / 技能（路徑被引用，不可搬移）
│   ├── instructions/
│   └── skills/
│       ├── ami-firmware-coding-standards/
│       ├── ami-module-developer-standards/
│       ├── build-log-analyzer/
│       ├── sdl-handling/
│       └── unit-test-review/
├── .research/                       研究筆記與審計產物
├── .amiclaw/                        代理運行狀態（agent 產物）
│   ├── memory/
│   └── outputs/
└── archive/                         歸檔區（不刪除，僅移入）
    ├── _reupdate/
    ├── backups/                     3 個損毀 .github md 的修復前備份（.bak）
    └── Consolidated_Notes_root_dup.md   根目錄重複副本（與 docs/ 版同 hash，已歸檔）
```

---

## 檔案索引表（共 36 個 md，不含 node_modules/）

### 根目錄（1）

| 路徑 | 說明 |
|---|---|
| `README.md` | 本檔，工作區 md 入口索引 |

### docs/（6）

| 路徑 | 說明 |
|---|---|
| `docs/Tools.md` | 工具系統設計文件（Provider Registry / Lifecycle Hooks / Schema） |
| `docs/HEARTBEAT_DESIGN.md` | 心跳功能設計文件（HeartbeatService + WebUI 心跳燈） |
| `docs/TODO_SYSTEM_GUIDE.md` | ToDo 系統重構指南（持久化隊列 / 狀態追蹤 / 重試） |
| `docs/Consolidated_Notes.md` | AmiClaw vs claude-code 統合分析與戰略路線圖（統合版，以此為準） |
| `docs/TOOLEXECUTOR_REFACTOR_GUIDE.md` | ToolExecutor 模組化重構指南（5 核心 Handler / Registry / 遷移清單） |
| `docs/TOOLEXECUTOR_COMPLETION_REPORT.md` | ToolExecutor 重構完成報告（交付成果 / 工具覆蓋 / Phase 2 進度） |

### .github/（11，路徑被 `copilot-instructions.md` 與 `uefi-code-review-skills.instructions.md` 引用，不可搬移）

| 路徑 | 說明 |
|---|---|
| `.github/copilot-instructions.md` | Copilot 指令（指向 mermaid.instructions.md） |
| `.github/uefi-code-review-skills.instructions.md` | UEFI code review 技能清單（applyTo: `**`） |
| `.github/UEFI Code review.agent.md` | UEFI 3-Stage Code Review Agent v1.4（已修復） |
| `.github/instructions/mermaid.instructions.md` | Mermaid 圖表工作流指令 |
| `.github/skills/ami-firmware-coding-standards/SKILL.md` | AMI 固件編碼規範技能入口 |
| `.github/skills/ami-firmware-coding-standards/Firmware_Coding_Standards.md` | AMI 固件編碼規範正文 |
| `.github/skills/ami-module-developer-standards/SKILL.md` | AMI 模組開發者標準技能入口 |
| `.github/skills/ami-module-developer-standards/Module_Developer_Standards.md` | AMI 模組開發者標準正文 |
| `.github/skills/build-log-analyzer/SKILL.md` | 建置 log 分析技能 |
| `.github/skills/sdl-handling/SKILL.md` | AMI SDL（DSC/FDF）處理技能（已修復） |
| `.github/skills/unit-test-review/SKILL.md` | EDK II/AMI 單元測試審查技能（已修復） |

### .research/（6）

| 路徑 | 說明 |
|---|---|
| `.research/claude_code_analysis.md` | Claude Code 深度分析（架構 / 工具系統 / Context） |
| `.research/amiclaw_inventory.md` | AmiClaw 專案盤點（File Tree / Tech Stack / Overview） |
| `.research/probe.md` | 對 D:\Tools\claude-code（別專案）的探索記錄 |
| `.research/_audit_1.md` | src/ 目錄樹 + package.json scripts 審計 |
| `.research/_audit_3.md` | Chat message rendering 審計（WebviewRenderer） |
| `.research/_audit_4.md` | src/providers 審計（ProviderRegistry） |

### .amiclaw/（5）

| 路徑 | 說明 |
|---|---|
| `.amiclaw/memory/MEMORY.md` | 代理持久記憶（目前為空檔） |
| `.amiclaw/memory/session-notes.md` | 任務筆記（架構對比 / Current State / Key Files） |
| `.amiclaw/outputs/md_inventory_report.md` | md 盤點報告（2026-09-02，27 個 md） |
| `.amiclaw/outputs/md_organization_result.md` | md 整理執行報告（原路徑→新路徑對應表） |
| `.amiclaw/outputs/full_dump_v2/manifest.md` | 全檔 manifest 表 |

### archive/（7）

| 路徑 | 說明 |
|---|---|
| `archive/README.md` | 歸檔區說明 |
| `archive/AmiClawToDo.md` | 舊版待辦/對比筆記（8/29 前身，被統合版取代） |
| `archive/Consolidated_Notes.md` | 統合筆記舊快照（13:37，被 docs/ 14:02 版取代） |
| `archive/Consolidated_Notes_root_dup.md` | 根目錄重複副本（與 `docs/Consolidated_Notes.md` 同 hash 5EA1DC04…，md 整理收尾時自根目錄歸檔，保留 docs/ 版為正式版本） |
| `archive/_reupdate/08_ollama_3.md` | Chunk 08 逐行分析暫存（ollama-chat.ts） |
| `archive/_reupdate/09_src_a.md` | Chunk 09 逐行分析暫存（autopilot+chat+context+debate） |
| `archive/_reupdate/_test_gi.md` | .gitignore 逐行分析測試產物 |

---

## 損毀檔修復說明

3 個 .github md 原為 `Result: "---\n..."` dump 格式（含字面 `\n`），已修復：移除 `Result:` 前綴、字面 `\n` 還原為真實換行、YAML frontmatter 完整。

| 已修復檔案 | 修復前原始備份 |
|---|---|
| `.github/UEFI Code review.agent.md` | `archive/backups/UEFI-Code-review.agent.md.bak` |
| `.github/skills/sdl-handling/SKILL.md` | `archive/backups/sdl-handling.SKILL.md.bak` |
| `.github/skills/unit-test-review/SKILL.md` | `archive/backups/unit-test-review.SKILL.md.bak` |

確認修復無誤後，`archive/backups/` 可自行清除。

---

## 維護說明（新 md 放哪裡）

| 新檔類型 | 放置位置 |
|---|---|
| 正式設計文件 | `docs/` |
| AI 代理指令 / 技能 | `.github/`（既有檔路徑被引用，**不可搬移**） |
| 研究筆記 / 一次性審計產物 | `.research/` |
| 代理輸出 / 記憶 | `.amiclaw/` |
| 過時 / 被取代 / 重複檔 | `archive/`（僅歸檔，不刪除） |

原則：**根目錄不再新增 md**（入口僅 `README.md`；根目錄的 `Consolidated_Notes.md` 重複副本已於 md 整理收尾時歸檔至 `archive/Consolidated_Notes_root_dup.md`，正式版本為 `docs/Consolidated_Notes.md`）。

---

## 快速導覽

- **想了解專案是幹嘛的** → 本檔 + `.research/amiclaw_inventory.md`
- **想看功能設計** → `docs/`（Tools / HEARTBEAT / TODO_SYSTEM / TOOLEXECUTOR）
- **想看與 claude-code 的差異與路線圖** → `docs/Consolidated_Notes.md`
- **要讓 AI 代理用 UEFI review 技能** → `.github/`（skills 已修復可用）
- **要找舊的待辦清單** → `archive/AmiClawToDo.md`

---

## 外掛內容歸檔指標（2026 cleanup）

前次整理已將下列內容自本檔移出，本檔僅保留上方正式入口索引：

| 主題 | 歸檔位置 |
|---|---|
| Architecture & Roadmap / Consolidated Notes / Session Notes | `docs/architecture-and-roadmap.md` |
| UEFI 3-Stage Code Review Agent / Review Report | `docs/uefi-code-review.md` |
| Markdown 整理歷史報告 | `docs/md-organization-history.md` |
| 重構報告 / Chunk 08-09 / ToDo 與 ToolExecutor 指南 / Tools Architecture | `docs/refactoring-reports.md` |
| Mermaid Skills / AMI Coding Standards / SDL Handling / Unit Test Review / Build Log Analyzer（原外掛 H1 dump） | `archive/README_legacy_md_index.md` |

清理前完整備份：`archive/README_pre_cleanup_backup.md`
