# AmiClaw 專案總覽

## 1. 專案定位

AmiClaw（extension id `ami-ai-claw`）＝以本地 Ollama 為核心的 VS Code AI 助理／Agent Orchestrator。

- 技術棧：TypeScript ^5.x、VS Code Extension API
- 並含 OpenAI-compatible 相容層

## 2. 主要功能

- **聊天面板**：Webview 聊天介面＋多會話管理與模型選擇
- **Ask/Agent 雙模式**：搭配工具系統（ToolExecutor／Registry）
- **Provider Registry**：檔案、搜尋、Git、LSP、網路、程序、Docker、DevTools
- **UEFI Code Review Agent**：3-Stage 審查流程，內建 AMI 編碼／模組規範 skills
- **ToDo 持久化任務隊列**：跨會話追蹤多步驟任務進度
- **HeartbeatService**：心跳燈（狀態指示）
- **Team 多角色協作**：主管／架構／開發／整合／測試
- **AutoPilot**：安全分類器＋影子督促人格
- **memdir**：檔案型長期記憶
- **WhatsApp 遠端觸發**：Baileys 連線＋Whisper 語音輸入
- **Jira/Atlassian 與 Jenkins 整合**
- **Docker 沙箱與瀏覽器自動化**

## 3. 原始碼結構

- **extension.ts**：擴充啟用入口——註冊所有命令／TreeView、AutoPilot 初始化、ToDoManager 接線
- **ollama-chat.ts**：核心 `OllamaChatPanel` 面板類，整合所有服務、訊息路由與持久化
- **chat/**：`QueryEngine`（Ask 模式）、`AgentExecutor`（Coordinator＋Worker Agent 執行）、`TaskQueue`／`TaskStore`、`RefusalDetector`
- **tools/**：`ToolExecutor`／`Registry`／`Policies`／`Hooks`／`Cache` ＋ `handlers/`（檔案、搜尋、Git、DevOps 分類）＋ `providers/`（Git、LSP、Docker、Jenkins、Shell 等工具來源）＋ `SandboxManager` 影子變更沙盒
- **providers/**：`OllamaApiClient`、`OpenAICompatClient`（Copilot／OpenAI 相容）、`ProviderRegistry`

## 4. 指令、快捷鍵與設定

### Commands

| 命令 | 用途 |
|---|---|
| `amiAiClaw.chat` | 開聊天面板 |
| `amiAiClaw.runTodoFile` / `clearTodoFile` | 執行／清空 AmiClawToClaudeToDo.md |
| `amiAiClaw.clearWorkspaceData` | 清除工作區對話資料 |
| `amiAiClaw.sendToChat` | 檔案或編輯器右鍵傳入聊天 |
| `amiAiClaw.newChatSession` / `switchChatSession` / `renameChatSession` / `deleteChatSession` | 會話管理（新開／切換／重新命名／刪除） |
| `amiAiClaw.focusInput` | 聚焦輸入框 |
| `amiAiClaw.showAuditLog` | 檢視工具稽核日誌 |
| `amiAiClaw.jira` | Jira 指令面板 |
| `amiAiClaw.uefiCodeReview` | UEFI Code Review |
| `amiAiClaw.debugWriteMemory` / `migrateMemory` | Debug 寫入 MEMORY.md／全域記憶搬移至工作區 |
| `amiAiClaw.showFileCount` / `execFileCountShell` | 顯示工作區檔案數／執行 shell 檔案計數（ls/dir） |

### Keybindings

| 按鍵 | 命令 |
|---|---|
| `Ctrl+Shift+I`（Mac `Cmd+Shift+I`） | 開聊天 |
| `Ctrl+L` | 聚焦輸入框 |
| `Ctrl+Shift+J` | Jira 指令 |
| `Ctrl+Shift+U` | UEFI Code Review |

### Configuration

約 50+ 項 `amiAiClaw.*` 設定，主要分類：

- **服務與模型**：`urls`、`model`、`models`、`visionModel`、`openaiUrls`、`openaiCompatApiKey`
- **對話行為**：`systemPrompt`、`sendKey`、`thinkingLevel`、`filterSensitiveInfo`、`autoIncludeActiveFile`／`MaxKb`、`contextDepth`、`deepAnalysisMaxKb`、`outlineMaxKb`、`expandFileMentions`、`autoSummarizeHistory`／`Threshold`
- **Agent／AutoPilot**：`agentAutoApproveWrite`、`agentShadowSupervisor`、`shadowTriggerKeywords`、`autoPilotEnabled`、`askModeTools`、`teamRoles`
- **記憶**：`autoMemoryEnabled`、`memoryDir`
- **工具權限與沙盒**：`toolAlwaysAllow`、`toolAlwaysConfirm`、`sandboxUseDocker`／`DockerImage`、`browserUseDocker`／`browserDockerImage`、`shellCompatibilityMode`、`gitBashPath`
- **整合服務**：`jiraBaseUrl`／`Email`／`Pat`、`jenkinsUrl`／`User`／`Token`／`DefaultJob` 等 Jenkins 命令群、WhatsApp（`waAgentAllowedSenders`、`waAgentModel`、`waWhisperModel`／`BaseUrl`／`ApiKey`）
- **除錯**：`enableDebugLog`

## 5. 目錄配置

| 目錄／檔案 | 用途 |
|---|---|
| `docs/` | 正式文件與架構／路線圖筆記（本檔所在） |
| `.research/` | 外部研究素材：`amiclawn_inventory.md`、`claude_code_analysis.md`（對 claude-code 的逆向分析） |
| `archive/` | 過時 md 歸檔，**只存不刪**；含 `_reupdate/` 暫存 dump、`backups/` 修復前備份 |
| `scripts/` | 開發輔助與維運工具：`health-check.js`、`ollama-codex-proxy.js`、`split_webview_renderer.py`、`Dockerfile.tailscale` |
| `tools/` | 一次性除錯腳本（`check_html.js`、`decode_atlascode.py`），非產品程式碼 |
| `media/` | 擴充 UI 靜態資產（`ami-ai-claw-activity.svg`） |
| `.amiclaw/` | 執行期資料（對話、記憶、稽核日誌等） |

頂層另有：`build.bat`、`Dockerfile`、`docker-compose.yml`、`knip.json`。

## 6. 快速開始

1. `npm install`
2. `npm run compile`（或執行 `build.bat`）
3. 按 `F5` 啟動擴充開發主機（Extension Development Host）
4. 在開發主機按 `Ctrl+Shift+I` 開啟聊天面板
5. 於設定填入本地 Ollama 位址與模型，即可開始對話

```jsonc
{
  // 本地 Ollama 服務位址（可列多個做容錯）
  "amiAiClaw.urls": ["http://127.0.0.1:11434"],
  // 對話模型名稱（需為 Ollama 已 pull 的 tag）
  "amiAiClaw.model": "qwen3:latest",
  // Agent 寫入不需逐次確認
  "amiAiClaw.agentAutoApproveWrite": true
}
```

## 7. 常見任務對照表

| 想做的事 | 使用的指令或模組 |
|---|---|
| 開啟聊天面板 | `Ctrl+Shift+I` → `amiAiClaw.chat` |
| 批次執行 ToDo.md | `amiAiClaw.runTodoFile` |
| UEFI 程式碼審查 | `amiAiClaw.uefiCodeReview`（`Ctrl+Shift+U`） |
| Jira 查詢 | `amiAiClaw.jira`（`Ctrl+Shift+J`） |
| 長期記憶寫入／遷移 | `amiAiClaw.debugWriteMemory` / `amiAiClaw.migrateMemory` |
| 稽核日誌 | `amiAiClaw.showAuditLog` |
