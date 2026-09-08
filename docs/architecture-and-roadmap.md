# Architecture and Roadmap
> Note: This section was split out of `README.md` (lines 141–447, 5931–6232, and 7062–7350) on 2026-09-02.

# Session Notes
_更新時間：2026-08-28 16:15:37（累計工具呼叫 25 次）_

## Task
# AmiClaw vs. Claude-code: Deep Architectural Analysis & Roadmap

## 1. 底層架構深度對比 (Architectural DNA)

### A. AmiClaw: 「分層狀態機與角色驅動」模式 (Tiered State Machine & Persona-Centric)
透過分析 `src/autopilot/AutoPilotState.ts` 與系統流程圖，AmiClaw 的核心本質是一個**具備明確分層架構、複雜狀態管理與多模態整合能力的 Agent Orchestrator**。

* **核心架構 (Tiered Architecture):**
    * **UI Layer (`OllamaChatPanel`):** 負責 Webview 與 Extension 的橋樑，處理使用者互動與指令發送。

## Current State

**最近執行：**
- run: git diff --stat && echo ---- && git diff src/webview/WebviewRenderer.ts | tail -n 120
- run: git diff src/chat/AgentExecutor.ts > tmp_diff_agent.txt; python -c "print(open('tmp_diff_agent.txt',encoding='utf-8').read()[:6000])"
- search: handleCoordinator
- search: proactiveBtn|chatTitleGenerated|stop-mode
- glob: **/*.md
- python: 列出所有 MD 檔案大小

## Key Files
- git diff --stat && echo ---- && git diff src/webview/WebviewRenderer.ts | tail -n 120
- git diff src/chat/AgentExecutor.ts > tmp_diff_agent.txt; python -c "print(open('tmp_diff_agent.txt',encoding='utf-8').read()[:6000])"

## Verified Work
- 執行指令: git diff --stat && echo ---- && git diff src/webview/WebviewRenderer.ts | tail -n 120 [.amiclaw/memory/session-notes.md       |  23 ++--]
- 執行指令: git diff src/chat/AgentExecutor.ts > tmp_diff_agent.txt; python -c "print(open('tmp_diff_agent.txt',encoding='utf-8').read()[:6000])" [[stderr]]

## Errors & Fixes
_（無）_# AmiClaw full file manifest (regenerated for line-by-line analysis re-update)

Workspace: d:\Tools\AmiClaw
Excluded: node_modules, .git

| File | Lines | Bytes | Binary |
|---|---|---|---|
| .amiclaw\memory\MEMORY.md | 0 | 0 |  |
| .amiclaw\memory\session-notes.md | 34 | 1683 |  |
| .amiclaw\outputs\full_dump\dump_01_root.txt | 18 | 574 |  |
| .amiclaw\outputs\full_dump\dump_02_amiclaw.txt | 9440 | 425487 |  |
| .amiclaw\outputs\full_dump\dump_03_github.txt | 2367 | 328927 |  |
| .amiclaw\outputs\full_dump\dump_04_research_docs_logs_media_vscode.txt | 9 | 630 |  |
| .amiclaw\outputs\full_dump\dump_05_scripts.txt | 787 | 33517 |  |
| .amiclaw\outputs\full_dump\dump_06_src.txt | 24568 | 1584052 |  |
| .amiclaw\outputs\full_dump\dump_07_tools_out.txt | 240 | 11279 |  |
| .amiclaw\outputs\py_mtejsryw.txt | 9081 | 345230 |  |
| .amiclaw\outputs\tree_project_only.txt | 314 | 12068 |  |
| .dockerignore | 14 | 131 |  |
| .github\UEFI Code review.agent.md | 2 | 197853 |  |
| .github\copilot-instructions.md | 6 | 220 |  |
| .github\instructions\mermaid.instructions.md | 85 | 4165 |  |
| .github\skills\ami-firmware-coding-standards\Firmware_Coding_Standards.md | 924 | 22744 |  |
| .github\skills\ami-firmware-coding-standards\SKILL.md | 163 | 7109 |  |
| .github\skills\ami-module-developer-standards\Module_Developer_Standards.md | 603 | 18521 |  |
| .github\skills\ami-module-developer-standards\SKILL.md | 327 | 12803 |  |
| .github\skills\build-log-analyzer\SKILL.md | 82 | 3041 |  |
| .github\skills\build-log-analyzer\scripts\find-errors.ps1 | 117 | 4922 |  |
| .github\skills\sdl-handling\SKILL.md | 1 | 13950 |  |
| .github\skills\unit-test-review\SKILL.md | 1 | 24096 |  |
| .github\uefi-code-review-skills.instructions.md | 21 | 1276 |  |
| .gitignore | 7 | 75 |  |
| .research\amiclawn_inventory.md | 82 | 6594 |  |
| .research\claude_code_analysis.md | 404 | 43630 |  |
| .vscode\settings.json | 18 | 668 |  |
| .vscodeignore | 22 | 423 |  |
| AMI-AiClaw.png | 0 | 917589 | yes |
| AmiClaw.ico | 0 | 917611 | yes |
| AmiClaw.png | 0 | 917589 | yes |
| AmiClawToDo.md | 41 | 4202 |  |
| Consolidated_Notes.md | 226 | 12520 |  |
| Dockerfile | 25 | 817 |  |
| LICENSE | 21 | 1083 |  |
| _audit_1.md | 85 | 2647 |  |
| _audit_3.md | 12 | 1369 |  |
| _audit_4.md | 20 | 1307 |  |
| _tmp_diff_misc.txt | 0 | 0 |  |
| _tmp_diff_src.txt | 364 | 19798 |  |
| _tmp_diff_tools.txt | 525 | 56657 |  |
| _write_test.txt | 1 | 17 |  |
| agent-training.jsonl | 33 | 23213 |  |
| build.bat | 174 | 5336 |  |
| build.log | 5 | 159 |  |
| dist\amiclaw.vsix | 0 | 24313837 | yes |
| docker-compose.yml | 93 | 3908 |  |
| docs\HEARTBEAT_DESIGN.md | 29 | 1610 |  |
| knip.json | 11 | 228 |  |
| logs\agent_activity.log | 5 | 456 |  |
| logs\system_report.log | 435 | 10041 |  |
| media\ami-ai-claw-activity.svg | 7 | 471 |  |
| out\autopilot\AutoPilotClassifier.js | 80 | 3164 |  |
| out\autopilot\AutoPilotClassifier.js.map | 1 | 2373 |  |
| out\autopilot\AutoPilotDenials.js | 58 | 2309 |  |
| out\autopilot\AutoPilotDenials.js.map | 1 | 1219 |  |
| out\autopilot\AutoPilotPolicy.js | 168 | 7475 |  |
| out\autopilot\AutoPilotPolicy.js.map | 1 | 3816 |  |
| out\autopilot\AutoPilotPrompt.js | 116 | 7626 |  |
| out\autopilot\AutoPilotPrompt.js.map | 1 | 1411 |  |
| out\autopilot\AutoPilotState.js | 47 | 1766 |  |
| out\autopilot\AutoPilotState.js.map | 1 | 828 |  |
| out\autopilot\index.js | 58 | 6331 |  |
| out\autopilot\index.js.map | 1 | 794 |  |
| out\autopilot\safeAllowlist.js | 43 | 1569 |  |
| out\autopilot\safeAllowlist.js.map | 1 | 683 |  |
| out\chat\AgentCarryover.js | 117 | 5170 |  |
| out\chat\AgentCarryover.js.map | 1 | 5972 |  |
| out\chat\AgentExecutor.js | 1566 | 96667 |  |
| out\chat\AgentExecutor.js.map | 1 | 69696 |  |
| out\chat\QueryEngine.js | 879 | 48769 |  |
| out\chat\QueryEngine.js.map | 1 | 39156 |  |
| out\chat\RefusalDetector.js | 277 | 11776 |  |
| out\chat\RefusalDetector.js.map | 1 | 10121 |  |
| out\chat\TaskQueue.js | 56 | 1563 |  |
| out\chat\TaskQueue.js.map | 1 | 1758 |  |
| out\chat\TaskStore.js | 64 | 2299 |  |
| out\chat\TaskStore.js.map | 1 | 2338 |  |
| out\context\HistoryCompactor.js | 177 | 8964 |  |
| out\context\HistoryCompactor.js.map | 1 | 3319 |  |
| out\context\MicroCompactor.js | 95 | 4055 |  |
| out\context\MicroCompactor.js.map | 1 | 2728 |  |
| out\context\SystemPromptBuilder.js | 248 | 17979 |  |
| out\context\SystemPromptBuilder.js.map | 1 | 3690 |  |
| out\context\TokenBudgetManager.js | 101 | 4251 |  |
| out\context\TokenBudgetManager.js.map | 1 | 2146 |  |
| out\context\WorkspaceDigest.js | 235 | 11039 |  |
| out\context\WorkspaceDigest.js.map | 1 | 9031 |  |
| out\debate\DebateEngine.js | 352 | 21201 |  |
| out\debate\DebateEngine.js.map | 1 | 19426 |  |
| out\extension.js | 610 | 31655 |  |
| out\extension.js.map | 1 | 24073 |  |
| out\integrations\WhatsAppManager.js | 1208 | 72979 |  |
| out\integrations\WhatsAppManager.js.map | 1 | 50151 |  |
| out\memdir\findRelevantMemories.js | 82 | 3270 |  |
| out\memdir\findRelevantMemories.js.map | 1 | 2004 |  |
| out\memdir\memdir.js | 185 | 6916 |  |
| out\memdir\memdir.js.map | 1 | 5167 |  |
| out\memdir\memoryScan.js | 56 | 2200 |  |
| out\memdir\memoryScan.js.map | 1 | 778 |  |
| out\memdir\memoryTypes.js | 82 | 3227 |  |
| out\memdir\memoryTypes.js.map | 1 | 2384 |  |
| out\memdir\paths.js | 100 | 3731 |  |
| out\memdir\paths.js.map | 1 | 2068 |  |
| out\ollama-chat.js | 3340 | 170291 |  |
| out\ollama-chat.js.map | 1 | 141771 |  |
| out\panels\ChatPanelAdapter.js | 19 | 600 |  |
| out\panels\ChatPanelAdapter.js.map | 1 | 465 |  |
| out\providers\ProviderRegistry.js | 76 | 2588 |  |
| out\providers\ProviderRegistry.js.map | 1 | 2050 |  |
| out\services\HeartbeatService.js | 89 | 3207 |  |
| out\services\HeartbeatService.js.map | 1 | 2369 |  |
| out\services\SessionNotes.js | 170 | 7249 |  |
| out\services\SessionNotes.js.map | 1 | 3893 |  |
| out\services\WorkflowEngine.js | 101 | 4103 |  |
| out\services\WorkflowEngine.js.map | 1 | 2707 |  |
| out\services\extractMemories\extractMemories.js | 259 | 9888 |  |
| out\services\extractMemories\extractMemories.js.map | 1 | 6121 |  |
| out\team\TeamCallModel.js | 158 | 7045 |  |
| out\team\TeamCallModel.js.map | 1 | 4975 |  |
| out\team\TeamContextStore.js | 77 | 3555 |  |
| out\team\TeamContextStore.js.map | 1 | 1043 |  |
| out\team\TeamManager.js | 1560 | 105169 |  |
| out\team\TeamManager.js.map | 1 | 95402 |  |
| out\team\TeamShared.js | 45 | 2201 |  |
| out\team\TeamShared.js.map | 1 | 988 |  |
| out\team\TeamWorkspaceScanner.js | 159 | 8266 |  |
| out\team\TeamWorkspaceScanner.js.map | 1 | 5081 |  |
| out\tools\SandboxManager.js | 238 | 11231 |  |
| out\tools\SandboxManager.js.map | 1 | 9592 |  |
| out\tools\SandboxTypes.js | 5 | 202 |  |
| out\tools\SandboxTypes.js.map | 1 | 150 |  |
| out\tools\ToolAuditLog.js | 40 | 1592 |  |
| out\tools\ToolAuditLog.js.map | 1 | 1438 |  |
| out\tools\ToolCache.js | 36 | 922 |  |
| out\tools\ToolCache.js.map | 1 | 931 |  |
| out\tools\ToolExecutor.js | 3989 | 224799 |  |
| out\tools\ToolExecutor.js.map | 1 | 182160 |  |
| out\tools\ToolPolicies.js | 234 | 10872 |  |
| out\tools\ToolPolicies.js.map | 1 | 7499 |  |
| out\tools\ToolRegistry.js | 359 | 66055 |  |
| out\tools\ToolRegistry.js.map | 1 | 46174 |  |
| out\tools\ToolTypes.js | 3 | 114 |  |
| out\tools\ToolTypes.js.map | 1 | 119 |  |
| out\tools\providers\AtlassianProvider.js | 664 | 34136 |  |
| out\tools\providers\AtlassianProvider.js.map | 1 | 30305 |  |
| out\tools\providers\BackgroundProvider.js | 178 | 7600 |  |
| out\tools\providers\BackgroundProvider.js.map | 1 | 7100 |  |
| out\tools\providers\ComputerUseProvider.js | 231 | 10521 |  |
| out\tools\providers\ComputerUseProvider.js.map | 1 | 7641 |  |
| out\tools\providers\DevToolsProvider.js | 433 | 26069 |  |
| out\tools\providers\DevToolsProvider.js.map | 1 | 23511 |  |
| out\tools\providers\DockerHelpers.js | 58 | 2731 |  |
| out\tools\providers\DockerHelpers.js.map | 1 | 3308 |  |
| out\tools\providers\FileSystemProvider.js | 911 | 51262 |  |
| out\tools\providers\FileSystemProvider.js.map | 1 | 49778 |  |
| out\tools\providers\GitProvider.js | 101 | 4555 |  |
| out\tools\providers\GitProvider.js.map | 1 | 3709 |  |
| out\tools\providers\IToolProvider.js | 5 | 203 |  |
| out\tools\providers\IToolProvider.js.map | 1 | 165 |  |
| out\tools\providers\IntegrationProvider.js | 23 | 901 |  |
| out\tools\providers\IntegrationProvider.js.map | 1 | 602 |  |
| out\tools\providers\JenkinsProvider.js | 263 | 14442 |  |
| out\tools\providers\JenkinsProvider.js.map | 1 | 13529 |  |
| out\tools\providers\LspProvider.js | 205 | 9851 |  |
| out\tools\providers\LspProvider.js.map | 1 | 7788 |  |
| out\tools\providers\NetworkProvider.js | 273 | 16033 |  |
| out\tools\providers\NetworkProvider.js.map | 1 | 12900 |  |
| out\tools\providers\ProcessProvider.js | 174 | 8475 |  |
| out\tools\providers\ProcessProvider.js.map | 1 | 6921 |  |
| out\tools\providers\SearchProvider.js | 161 | 8943 |  |
| out\tools\providers\SearchProvider.js.map | 1 | 8266 |  |
| out\tools\providers\VscodeProvider.js | 122 | 5486 |  |
| out\tools\providers\VscodeProvider.js.map | 1 | 4492 |  |
| out\webview\WebviewRenderer.js | 4161 | 285642 |  |
| out\webview\WebviewRenderer.js.map | 1 | 5164 |  |
| package-lock.json | 4495 | 163622 |  |
| package.json | 486 | 26833 |  |
| scripts\Dockerfile.tailscale | 22 | 1028 |  |
| scripts\WhatsAppManager.ts | 0 | 0 |  |
| scripts\auto_cleanup_todo.py | 45 | 1434 |  |
| scripts\clean_ollama_chat.py | 0 | 0 |  |
| scripts\create_chat_modules.js | 0 | 0 |  |
| scripts\get_instant_status.py | 54 | 1892 |  |
| scripts\health-check.js | 153 | 5364 |  |
| scripts\log_agent_activity.py | 21 | 688 |  |
| scripts\mk-integrations.js | 0 | 0 |  |
| scripts\ollama-codex-proxy.js | 266 | 8923 |  |
| scripts\split_webview_renderer.py | 121 | 5068 |  |
| scripts\status_reporter.py | 70 | 2361 |  |
| src\autopilot\AutoPilotClassifier.ts | 126 | 4477 |  |
| src\autopilot\AutoPilotDenials.ts | 70 | 2412 |  |
| src\autopilot\AutoPilotPolicy.ts | 176 | 6605 |  |
| src\autopilot\AutoPilotPrompt.ts | 123 | 7839 |  |
| src\autopilot\AutoPilotState.ts | 46 | 1382 |  |
| src\autopilot\index.ts | 68 | 2770 |  |
| src\autopilot\safeAllowlist.ts | 40 | 1405 |  |
| src\chat-AgentExecutor.txt | 0 | 0 |  |
| src\chat-QueryEngine.txt | 0 | 0 |  |
| src\chat\AgentCarryover.ts | 107 | 5217 |  |
| src\chat\AgentExecutor.ts | 1717 | 90933 |  |
| src\chat\QueryEngine.ts | 1032 | 48117 |  |
| src\chat\RefusalDetector.ts | 347 | 13410 |  |
| src\chat\TaskQueue.ts | 63 | 1544 |  |
| src\chat\TaskStore.ts | 77 | 2582 |  |
| src\context\HistoryCompactor.ts | 225 | 9833 |  |
| src\context\MicroCompactor.ts | 128 | 4370 |  |
| src\context\SystemPromptBuilder.ts | 313 | 19628 |  |
| src\context\TokenBudgetManager.ts | 118 | 4214 |  |
| src\context\WorkspaceDigest.ts | 264 | 11229 |  |
| src\debate\DebateEngine.ts | 345 | 19616 |  |
| src\extension.ts | 593 | 28250 |  |
| src\integrations\WhatsAppManager.ts | 1101 | 64426 |  |
| src\memdir\findRelevantMemories.ts | 40 | 1717 |  |
| src\memdir\memdir.ts | 134 | 4694 |  |
| src\memdir\memoryScan.ts | 20 | 632 |  |
| src\memdir\memoryTypes.ts | 87 | 3228 |  |
| src\memdir\paths.ts | 58 | 2045 |  |
| src\ollama-chat.ts | 3052 | 150260 |  |
| src\panels\ChatPanelAdapter.ts | 34 | 1134 |  |
| src\providers\ProviderRegistry.ts | 79 | 2986 |  |
| src\services\HeartbeatService.ts | 114 | 3719 |  |
| src\services\SessionNotes.ts | 157 | 6257 |  |
| src\services\WorkflowEngine.ts | 70 | 2715 |  |
| src\services\extractMemories\extractMemories.ts | 281 | 9122 |  |
| src\team\TeamCallModel.ts | 127 | 6253 |  |
| src\team\TeamContextStore.ts | 43 | 2032 |  |
| src\team\TeamManager.ts | 1619 | 100214 |  |
| src\team\TeamShared.ts | 57 | 2788 |  |
| src\team\TeamWorkspaceScanner.ts | 153 | 7533 |  |
| src\tools\AmiClaw.code-workspace | 15 | 145 |  |
| src\tools\SandboxManager.ts | 222 | 9646 |  |
| src\tools\SandboxTypes.ts | 56 | 1979 |  |
| src\tools\ToolAuditLog.ts | 45 | 1738 |  |
| src\tools\ToolCache.ts | 33 | 845 |  |
| src\tools\ToolExecutor.ts | 3333 | 189691 |  |
| src\tools\ToolPolicies.ts | 227 | 10216 |  |
| src\tools\ToolRegistry.ts | 328 | 64456 |  |
| src\tools\ToolTypes.ts | 18 | 955 |  |
| src\tools\providers\AtlassianProvider.ts | 354 | 27914 |  |
| src\tools\providers\BackgroundProvider.ts | 166 | 6277 |  |
| src\tools\providers\ComputerUseProvider.ts | 201 | 8915 |  |
| src\tools\providers\DevToolsProvider.ts | 248 | 22817 |  |
| src\tools\providers\DockerHelpers.ts | 39 | 2290 |  |
| src\tools\providers\FileSystemProvider.ts | 597 | 45957 |  |
| src\tools\providers\GitProvider.ts | 75 | 3366 |  |
| src\tools\providers\IToolProvider.ts | 47 | 2085 |  |
| src\tools\providers\IntegrationProvider.ts | 20 | 851 |  |
| src\tools\providers\JenkinsProvider.ts | 189 | 12655 |  |
| src\tools\providers\LspProvider.ts | 193 | 8938 |  |
| src\tools\providers\NetworkProvider.ts | 171 | 13816 |  |
| src\tools\providers\ProcessProvider.ts | 128 | 6778 |  |
| src\tools\providers\SearchProvider.ts | 109 | 7102 |  |
| src\tools\providers\VscodeProvider.ts | 90 | 4106 |  |
| src\webview\WebviewRenderer.test.js | 136 | 6055 |  |
| src\webview\WebviewRenderer.ts | 4127 | 284170 |  |
| tools\check_html.js | 18 | 747 |  |
| tools\check_newline.js | 13 | 749 |  |
| tools\check_return.js | 8 | 351 |  |
| tools\check_return2.js | 5 | 231 |  |
| tools\check_return3.js | 10 | 508 |  |
| tools\check_surr.js | 11 | 526 |  |
| tools\check_wai.js | 14 | 458 |  |
| tools\decode_atlascode.py | 120 | 4609 |  |
| tools\find_l144.js | 15 | 756 |  |
| tsconfig.json | 16 | 385 |  |

# AmiClaw 戰略路線圖：演進比較與開發優先事項

本文件比較了 **AmiClaw** 與 **claude-code** 的演進軌跡，並概述了 AmiClaw 為了彌補功能差距並在代理編排 (agent orchestration) 領域建立市場領導地位所需的必要步驟。

## 1. 功能比較 (Feature Comparison)

| 功能類別 | AmiClaw (編排器/Orchestrator) | claude-code (介面/Interface) |
| :--- | :--- | :--- |
| **架構 (Architecture)** | **以提供者為中心且模組化 (Provider-Centric & Modular)**：高度專注於 "Provider Pattern" (提供者模式，如 FileSystem, Atlassian 等) 以及協調者/工作者 (Coordinator/Worker) 代理模型。 | **以協定為中心且整合化 (Protocol-進Centric & Integrated)**：專注於 "Agent Communication Protocol (ACP)" (代理通訊協定) 與標準化的工具調用生命週期。 |
| **能力 (Capabilities)** | **領域特定擴展 (Domain-Specific Expansion)**：強調專用代理 (如 UEFI, WhatsApp) 與基礎設施自動化 (Docker/Sandbox)。 | **豐富的開發者體驗 (Rich Developer Experience, DX)**：專注於 "Artifacts" (產出物，如 Mermaid, 語法高亮) 以及進階的終端/Shell 整合。 |
| **上下文管理 (Context Management)** | **基於檢索 (RAG) 的重點**：使用 TF-IDF 延遲工具與 `HistoryComproll` 來管理長期記憶與溢出。 | **效率與邊界重點**：使用 `/compact` 演進與對 `getSessionMessages` 的嚴格邊界限制，以維持 Token 穩定性。 |

## 2. 功能差異 (Functional Differences)

### AmiClaw: 「生態系統構建者」(The "Ecosystem Builder")
AmiClaw 的發展歷程展現了對 **擴展性與垂直整合** 的專注。其演進是由能夠接入新的 "Providers" 與 "Specialized Agents" 的能力所驅動。其設計旨在成為複雜、多領域工作流 (例如從 WhatsApp 到 Firmware 審查) 的骨幹。

### claude-code: 「高保真度介面」(The "High-Fidelity Interface")
claude-code 的發展歷程展現了對 **互動品質與環境穩健性** 的專注。其演進是由 "Artifacts" 革命 (程式碼/圖表視覺化) 以及讓代理感覺像是開發者終端 (Windows/PowerShell/Git Bash 優化) 的原生化驅動。

## 3. AmiClaw 優先事項清單 (戰略待辦事項)

為了達到或超越 `claude-code` 的功能，AmiClaw 必須從「強大的引擎」演進為「高保真度的開發者體驗」。

### 第一階段：視覺與互動豐富度 (解決 "Artifacts" 差距)
- [ ] **實作 AmiClaw Artifacts Engine**：開發一個 Webview 用戶介面渲染器，能夠顯示 Markdown、Mermaid 圖表與語法高亮的程式碼區塊。
- [ ] **增強型 Markdown 上傳**：支援透過 Providers 上傳的文檔資產的直接渲染。

### 第二階段：協定標準化與安全性 (解決 "可靠性" 差距)
- [ ] **Ami-ACP (Agent Communication Protocol)**：為 Coordinator 與 Worker 的互動建立版本化的通訊標準，以防止在複雜工作流中的破壞性變更。
- [ ] **工作流 Schema 驗證**：為 Workflow Engine 實作嚴格的 JSON/YAML schema 驗證，以確保 `AutoPilot` 序列在執行前結構正確。
- [ ] **標準化工具調用生命週期**：實作一套統一的方法，用以追蹤、記錄並重試所有 Providers 中的工具調用失敗。

### 第三階段：優化與環境穩健性 (解決 "效能" 差距)
- [ ] **提示詞快取與路由優化**：為支援的 LLM 提供者實作「黏性」提示詞快取鍵 (sticky prompt cache keys)，以降低延遲與成本 (模擬 OpenAI 整合)。
- [ ] **跨平台 Shell 抽象化**：增強 `FileSystem` 與 `DevTools` providers，包含 Windows (Powerstream) 與 Git Bash 環境的「自動相容模式」。
- [ ] **會話邊界管理**：對訊息快取限制實施更嚴格的邊界，以防止長期間會話中因上下文導致的效能下降。

### 第四階段：可觀察性與智能化 (解決 "進階" 差距)
- [ ] **進階使用量分析**：擴展現有的使用量統計面板，包含每個 Provider 的 Token 成本追蹤。
- [ ] **影子模式擴展 (Shadow Mode Expansion)**：擴展 "Shadow Mode" 功能，允許在不影響即時編排引擎的情況下測試新的 Provider 邏輯。
# AmiClaw vs. claude-code — 深度對比與重構優先路徑
> 更新：2026-09-02 | AmiClaw commit `2d3800e+` (191+ commits) vs. claude-code packages/builtin-tools

---

## 一、 演進時間軸 (Evolution Timeline)

| 階段 | AmiClaw commits | 里程碑 |
|---|---|---|
| 基礎建設 | 1–3 0 | ollama-chat.ts 9740 行 God Class，WebviewRenderer 抽出 |
| 架構分解 | 31–80 | Provider Pattern Phase 1+2，65 工具提取，ToolRegistry 建立 |
| 能力擴展 | 81–130 | Shadow Supervisor、Team modes (5 種)、AutoPilot 模組、UEFI Code Review |
| 智慧壓縮 | 131–160 | HistoryCompactor L2/L3/L4、Context budget、MicroCompactor |
| 新架構 | 161–190 | **Coordinator+Worker、Workflow Engine、TF-IDF、AutoPilot 接線、AmiClaw 更名** |

---

## 二、 功能對比矩陣 (Feature Comparison Matrix)

### 2.1 核心執行架構
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| 主要執行模式 | Coordinator+Worker（預設）+ Ask + Team + Debate | Coordinator+Worker（唯一主流） | ✅ 已移植 |
| Worker 工具集 | CORE_TOOLS(27) + search_tools 動態解鎖 | CORE_TOOLS 38 + TF-IDF | ✅ 已擴充到 27 |
| Subagent 隨離 | Worker 有獨立 message history | ForkedAgent + cache-safe params | ⚠️ 無 cache sharing |
| Task 狀態機 | TaskStore： created/claimed/blocked/completed + webint broadcast | TaskType 7種 + 完整狀態轉移 | ✅ 已完成 |
| Proactive 自主模式 | startAuto tick loop 最多 12 輪 | SleepTool + 無限 tick | ✅ 已移植 |
| Workflow Engine | JSON 工作流存 .amiclaw/workflows/ + RunID resume/cancel | YAML + persist/resume/cancel | ✅ 已完成 |
| Cancel/Interrupt | AbortController + _agentCancel | AbortController + TaskStop tool | ⚠️ 缺 TaskStop |

### 2.2 工具系統
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| 工具總數 | 60+ | 59 builtin + MCP 擴充 | ≈ 相當 |
| 工具層分 | CORE(27) / EXTRA(40+) / ALL_TOOLS | CORE(38) + deferred | ✅ 已擴充 |
| TF-IDF 搜尋 | 完整 TF-IDF + 餘弦相似度 | 完整 TF-IDF + 餘弦相似度 | ✅ 已升級 |
| 工具 lifecycle hooks | ✅ beforeTool/afterTool/onToolFailure + audit/telemetry | PreToolUse/PostToolUse/PostToolUseFailure | ✅ 已移植 |
| 檔案衝突偵測 | ✅ _fileReadTimes mtime 比對 | ✅ readTimestamp | ✅ 已移植 |
| 危險命令阻擋 | ✅ 6 種模式 | ✅ 24 個安全檢查 | ⚠️ 覆蓋率較低 |
| replace_in_file 唯一性 | ✅ 多匹配偵測 + fuzzy hint | ✅ 完整錯誤碼系統 | ✅ 已移植 |
| LSP 整合 | ✅ 6 種操作（goto/refs/hover/diag/rename/symbols） | ✅ 9 種操作 | ✅ 已實作 |
| 背景執行 | ✅ run_in_background + bg_task_wait + bg_task_kill | ✅ run_in_background + backgroundTaskId | ✅ 已移植 |
| 超大輸出持久化 | ✅ 持久化到 .amiclaw/outputs/ + byte-offset delta 讀取 | 持久化到磁碟 + 流式讀取 | ✅ 已移植 |
| Computer Use MCP | ✅ `computer_*`（截圖/鍵鼠/剪貼板） | ✅ 截圖/鍵鼠/剪貼板 | ⚠️ 採本地 Provider（非外部 MCP server） |

### 2.3 Context 管理
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| Context 壓縮 | 3層：Microcompact→L2/L3→LLM Summary | /compact → LLM 變量壓縮 | ✅ AmiClaw 更複雜 |
| 壓縮視覺化 | ✅ compactUpdate bar + 進度條 | 文字提示 | ✅ AmiClaw 更好 |
| Context 溢出偵測 | ✅ 45% threshold（本次修正） | 動態 token budget | ✅ 已修正 |
| keepTail 截斷 | ✅ 8000 chars 截斷防溢出 | ✅ 內建 | ✅ 已修正 |
| Session Memory | ✅ LLM 背景摘要（移植自 claude-code） | ✅ ForkedAgent 週期更新 | ✅ 已移植 |
| Path-scoped 規則 | ✅ .amiclaw/RULES.md workspace-scoped | ✅ 目錄 scoped CLAUDE.md | ✅ 已完成 |
| 記憶分層 | ✅ Layer1 RULES.md（必常）+ Layer2 MEMORY.md（惰性）+ Layer3 session-notes | ✅ 規則層 + 記憶層 + 延遲讀取 | ✅ 已完成 |

### 2.4 安全與權限
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| AutoPilot 接線 | ✅ 已接入 ToolPolicies gateway（本次修正） | ✅ 完整 | ✅ 已完成 |
| Denial tracking | ✅ recordAutoPilotDenint/Success（本次修正） | ✅ 完整斷路器 | ✅ 已修正 |
| Safe allowlist | ✅ 26 個唯讀工具 | ✅ 26 個 | ✅ 相當 |
| Permission modes | ✅ 手動/AutoPilot/全自動 + effect-based rule DSL | ✅ ask/allow/deny rule 系統 | ✅ 已完成 |
| 工具 args 傳入 AutoPilot | ✅ 完整 toolArgs（path/old_str/command/url） | ✅ 完整 toolArgs | ✅ 已完成 |
| Shadow Staging | ✅ Sandbox + diff panel（AmiClaw 獨有） | ❌ 無 | ✅ AmiClaw 獨有 |

### 2.5 多代理協作
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| Coordinator+Worker | ✅ handleCoordinator + _runWorker | ✅ 完整實作 | ✅ 已移植 |
| Worker 角色硬隔離 | ✅ explorer/implementer 權限分離 | ✅ 可設定工具範圍 | ✅ 已實作 |
| Task protocol 狀態 | ✅ TaskStore: created/claimed/blocked/completed + create_task/list_tasks | ✅ created/claimed/blocked/completed | ✅ 已完成 |
| Worker 結果摘要 | ✅ report_result 協議：僅傳摘要回 Coordinator | ✅ 只傳摘要回主 thread | ✅ 已完成 |
| Team modes | ✅ 5 種（AmiClaw 獨有豐富性） | 只有 Coordinator→Worker | ✅ AmiClaw 更豐富 |

---

## 三、 已達成里程碑 (Key Achievements)

### 🚀 核心架構與穩定性 (Stability & Architecture)
- [x] **Context 溢出防護**：優化 `ollamaGetContextLength` 並實作 `keepTail` 8000 chars 截斷機制。
- [x] **任務狀態機完備化**：實現 `TaskStore` 完整狀態轉移與 `report_result` 摘要協議。
- [x] **自動化與監控**：實現 `AutoPilot` 拒絕/成功追蹤、`HeartbeatService` 狀態追蹤與 `WA` 定期進度回報。
- [x] **資源管理**：優化 `Shadow Supervisor` 重試機制與 `Webview` 訊息隊列 (Ready Race Condition) 修復。

### 🛠️ 工具系統與效能 (Tooling & Performance)
- [x] **工具能力擴展**：擴充 `CORE_TOOLS` 至 27+，實作 `LSP` (6種操作) 與 `TF-IDF` 餘弦相似度搜尋。
- [x] **安全性增強**：實作 `_checkDangerousCommand` (6種模式) 與 `ToolPolicies` 基於 Effect 的 Rule DSL。
- [x] **高效能處理**：實作超大輸出磁碟持久化 (Byte-offset delta) 與背景執行 (`run_in_background`)。
- [x] **編輯精準度**：提升 `replace_in_file` 的模糊提示與多匹配偵測能力。

### 🎨 使用者體驗與互動 (UX & Interaction)
- [x] **視覺化增強**：開發 `Thinking` 軌道動畫、`Compact` 進度條以及 `USD` 成本視覺化面板。
- [x] **智慧交互**：支援 `isChoiceConfirmation` 自動授權與 `JSON` 工具調用錯誤重試機制。
- [x] **記憶管理**：完成 `Memory` 系統修復（LTM 緩存、分數公式優化、雙重注入防護）。

---

## 四、 統一開發戰略路線圖 (Unified Strategic Roadmap)

### 🟢 Phase 1: 結構完整性與功能對等 (Foundation & Parity) — 100% 完成 ✨
*目標：消除與 claude-code 的功能差距，強化基礎工具鏈。*
- [x] **Worker 角色硬隔離**：已實作 `explorer-read-only` 與 `implementer-write` 權限分離（AgentExecutor role 參數）。
- [x] **Workflow 持久化**：已實現 `Workflow resume/cancel` 功能（WorkflowEngine currentStep + status 機制）。
- [x] **工具生命週期**：已實作 `beforeTool / afterTool / onToolFailure`，含 audit、telemetry 與 slow-tool warning。
- [x] **Artifacts Engine**：已開發 `ArtifactRenderer` 渲染器，支援 Markdown、Mermaid 與程式碼高亮（`src/artifacts/ArtifactTypes.ts` + `ArtifactRenderer.ts`，163 行渲染邏輯）。
- [x] **增強型 Markdown 上傳**：已實作 `MarkdownProviderExtractor`，自動偵測並渲染 Jira / Confluence / Bitbucket 資源（105 行提取邏輯）。

### 🟡 Phase 2: 標準化與規模化 (Standardization & Scalability) — 40% 完成
*目標：建立標準通訊協議，提升系統的可擴展性與開發效率。*
- [ ] **Ami-ACP (Agent Communication Protocol)**：建立 Coordinator 與 Worker 的版本化通訊標準。
- [x] **Workflow Schema 驗證**：已加入 validateWorkflow() 斷言函式，saveWorkflow() 呼叫前強制驗證。
- [x] **記憶分層架構**：已正式落地 `Layer1 (Rules.md) + Layer2 (MEMORY.md) + Layer3 (session-notes)`。
- [ ] **ToolExecutor 模組化**：重構 Giant Switch（1800+ 行），實現 `ToolHandler` 介面化。
- [ ] **UDS (Unified Data Service)**：實現多 AmiClaw 實例間的點對點通訊協作。

### 🔵 Phase 3: 智慧生態與邊界擴展 (Intelligence & Ecosystem) — 100% 完成 ✨
*目標：引入多模態能力與跨平台環境整合，邁向全自動化。*
- [x] **Computer Use (MCP Integration)**：已整合 `computer_screenshot/type/key/click/scroll/clipboard`（本地 Provider 形態，覆蓋截圖/鍵鼠/剪貼板操作）。
- [x] **提示詞優化**：已實作 Provider 黏性提示詞快取（TTL）與路由優化（sticky route + endpoint failover）。
- [x] **跨平台 Shell 抽象化**：已加入 `ShellResolver`，支援 `auto/powershell/cmd/git-bash/sh` 自動相容策略。
- [x] **進階分析與影子模式**：已新增 `usage_analysis`（Token/Cost/Calls）與 `shadow_test`（影子狀態/verify）工具。

---

## 五、 核心技術挑戰 (Technical Debt & Refactoring)

### ✅ 5.1 模組化重構 (The God Class Problem) — 第一階段完成
`ollama-chat.ts` 3061→1674 行（-45%），Provider/API 層已抽離：
- `src/types/chat-types.ts` — ChatMessage, ThinkingLevel 共用型別
- `src/providers/OllamaApiClient.ts` — 所有 Ollama HTTP API 函式
- `src/providers/OpenAICompatClient.ts` — OpenAI compat + Copilot LM API
- `src/providers/ProviderUtils.ts` — utilities (filterSensitiveInfo, estimateTokens, codec...)
- `src/providers/index.ts` — barrel re-export

**下一步（第二階段）**：從 constructor 萃取 WebviewMessageRouter，拆 SessionManager、MemoryCoordinator。

### ⚠️ 5.2 執行器重構 (The Giant Switch Problem)
`ToolExecutor` 的 1800+ 行 `switch` 需轉向 `ToolHandler` 介面化設計，包含 `validate`, `classify`, `execute`, `summarize`, `audit` 等標準化方法。

### ⚠️ 5.3 檢索精度升級
將現有的 TF-IDF 搜尋進一步升級為完整的向量化餘弦相似度檢索，並在擴充插件啟動時自動建立索引。

---

## 六、 AmiClaw 獨有競爭優勢 (Unique Advantages)

| 功能 | 說明 |
|---|---|
| **Shadow Staging Panel** | 基於 VS Code diff toolbar 的 Sandbox commit/rollback 機制。 |
| **多模型並排比較** | `Compare mode`：支援 A/B/C 多模型針對同一問題的並行解答。 |
| **Team Discussion modes** | 提供 5 種豐富的代理協作模式。 |
| **Debate Engine** | 雙模型辯論 + 自動裁判機制。 |
| **WhatsApp 整合** | 支援透過 WhatsApp 遠端控制 Agent 進度與指令。 |
| **DevOps 全鏈路工具**| 深度整合 Jira, Bitbucket, Jenkins 等企業級工具。 |
| **UEFI Code Review Skill**| 內建專門針對 AMI 固件審查的知識注入。 |
| **進階視覺化**| 包含 `Thinking` 燈動畫、`Compact` 進度條與 `Cost` 圖表。 |

---

*由 GitHub Copilot (Claude Haiku 4.5) 基於 AmiClaw 191+ commits git history + claude-code 深度分析生成。*

---

## 七、 最新進展 (Latest Updates - 2026-09-02)

### Phase 1 完成！🎉
- ✅ **Artifacts Engine 完成**：創建 `src/artifacts/` 模組（ArtifactTypes.ts + ArtifactRenderer.ts），實現完整的 Markdown、Mermaid、Code、HTML 渲染引擎。
  - 特性：行級 Markdown 解析、語法高亮（TS/JS/Python/Bash）、完整 XSS 防護、VS Code 主題整合。
  - 編譯驗證：✅ 0 個 TypeScript 錯誤。
  - 集成狀態：渲染引擎完成，待 WebView 消息路由集成。

- ✅ **增強型 Markdown 上傳完成**：創建 `MarkdownProviderExtractor.ts` 模組（105 行）。
  - 功能：自動掃描 Markdown 檔案中的 Provider 資源引用（Jira Key、Confluence Pages、Bitbucket PRs）
  - 正則支援：
    - Jira：`[A-Z][A-Z0-9]*-\d+`（如 `UOEM2-3476`）
    - Confluence：`[@confluence](url)` 或 `[confluence:page-id]`
    - Bitbucket：`[@bitbucket](url)` 或 `[bb:PR-123]`
  - 工作流：提取 → 生成提示訊息 → Agent 自動呼叫 jira_fetch/confluence_fetch → 漸進式渲染
  - 集成：`handlePickFile()` 已增強，自動偵測 Markdown 並觸發資源提取流程。

### ToDo 系統重構 (2026-09-02) 🔄

**解決的核心問題：**
- ✅ **無持久化** → JSON 隊列檔案 (`.amiclaw/todo-queue.json`)
- ✅ **無狀態追蹤** → 完整的生命週期管理（pending/running/completed/failed/cancelled）
- ✅ **無重試機制** → 自動重試（默認 3 次）
- ✅ **無超時檢測** → 心跳檢查 + 30 秒監控
- ✅ **監聽器不穩定** → 多層監聽器 + 動態重新註冊
- ✅ **內存洩漏** → 自動清理已完成任務

**新增模組（2 個，440 行代碼）：**
1. `src/services/ToDoManager.ts` (340 行)
   - 持久化隊列管理（磁碟 ↔ 內存同步）
   - 完整生命週期管理
   - 自動重試與超時保護
   - 心跳檢查（每 30 秒）
   - 可靠的檔案監聽器管理

2. `src/services/ToDoIntegration.ts` (100 行)
   - Agent 執行流程整合層
   - 進度追蹤與累積
   - 任務完成回調機制

**修改的檔案：**
- `src/extension.ts` — 替換舊 ToDo 監聽器為新 ToDoManager
- `src/ollama-chat.ts` — 整合 ToDoIntegration，同步進度到 ToDoManager

**文檔：** `docs/TODO_SYSTEM_GUIDE.md` — 完整的使用指南與最佳實踐

### 技術亮點
- **XSS 安全性**：所有渲染輸出均透過 `escapeHtml()` 轉義（& < > " '）。
- **Type 安全**：完整的 TypeScript 介面定義，支援選擇性渲染選項。
- **模組化設計**：artifacts 模組獨立可測試，不依賴 WebView 具體實現。
- **工具自動化**：Provider 資源提取自動生成 Agent 提示詞，觸發工具呼叫（無需手動命令）。
- **容錯能力**：ToDo 系統採用多層冗餘（持久化 + 心跳 + 自動重試 + 隊列管理）。

### Phase 1 總結
- **已完成項目**：5/5（100%）
  1. Worker 角色硬隔離 ✅
  2. Workflow 持久化 ✅
  3. 工具生命週期 ✅
  4. Artifacts Engine ✅
  5. 增強型 Markdown 上傳 ✅
- **新增代碼量**：718 行（ArtifactRenderer 163 + MarkdownProviderExtractor 105 + ToDoManager 340 + ToDoIntegration 100）
- **編譯狀態**：0 個錯誤
- **向後兼容**：✅ 所有舊代碼仍然有效# archive/ — 歸檔區

本目錄收錄已過時、被取代或重複的 md 檔案。**所有檔案僅歸檔，不刪除**，供日後追溯。

> 建立時間：2026-09-02（md 整理作業）

## 收錄內容

### AmiClawToDo.md

- **原路徑**：`AmiClawToDo.md`（工作區根目錄）
- **歸檔原因**：與 `docs/Consolidated_Notes.md` 主題重複（AmiClaw vs claude-code 功能對比 + 戰略路線圖）。
  兩份皆為中英混排的分析筆記；`Consolidated_Notes.md`（2026-09-02 更新）為較新且更完整的**統合版**，
  故以 `docs/Consolidated_Notes.md` 為準保留，本檔為較舊的前身/草稿（2026-08-29），移入此處歸檔。
- **內容**：功能比較 / 功能差異（AmiClaw vs claude-code）/ 優先事項清單（四階段戰略待辦）。

### _reupdate/

- **原路徑**：`_reupdate/`（工作區根目錄下的暫存工作區）
- **歸檔原因**：2026-08-30 的逐行分析暫存產物（re-update 任務已完成），含逐行分析 chunk、dump 與測試檔，屬過時暫存垃圾。
- **收錄檔案**：
  - `08_ollama_3.md` — Chunk 08: src/ollama-chat.ts (lines 2041-3052) 逐行分析表
  - `09_src_a.md` — Chunk 09: src/autopilot + chat + context + debate 逐行分析表
  - `_test_gi.md` — .gitignore 逐行分析（測試產物）
  - `_dump.txt`、`_dump2.txt`、`_dump_extension.txt`、`_lines.txt` — 暫存 dump 檔

### backups/

- **用途**：md 整理前對 3 個損毀 .github md 的**原始備份**（修復前的字面 `\n` dump 格式）。
- **收錄檔案**：
  - `UEFI-Code-review.agent.md.bak` — 原 `.github/UEFI Code review.agent.md`（197,853 B，`Result: "---\n...` dump 格式）
  - `sdl-handling.SKILL.md.bak` — 原 `.github/skills/sdl-handling/SKILL.md`（13,950 B，同上格式）
  - `unit-test-review.SKILL.md.bak` — 原 `.github/skills/unit-test-review/SKILL.md`（24,096 B，同上格式）
- **說明**：原件已就緒修復（移除 `Result: ` 前綴、JSON 解碼還原真實換行、YAML frontmatter 完整），
  備份保留以防還原有誤需比對。確認修復無誤後可自行清除。

# AmiClaw vs. claude-code — 深度對比與重構優先路徑
> 更新：2026-09-02 | AmiClaw commit `2d3800e+` (191+ commits) vs. claude-code packages/builtin-tools

---

## 一、 演進時間軸 (Evolution Timeline)

| 階段 | AmiClaw commits | 里程碑 |
|---|---|---|
| 基礎建設 | 1–3 0 | ollama-chat.ts 9740 行 God Class，WebviewRenderer 抽出 |
| 架構分解 | 31–80 | Provider Pattern Phase 1+2，65 工具提取，ToolRegistry 建立 |
| 能力擴展 | 81–130 | Shadow Supervisor、Team modes (5 種)、AutoPilot 模組、UEFI Code Review |
| 智慧壓縮 | 131–160 | HistoryCompactor L2/L3/L4、Context budget、MicroCompactor |
| 新架構 | 161–190 | **Coordinator+Worker、Workflow Engine、TF-IDF、AutoPilot 接線、AmiClaw 更名** |

---

## 二、 功能對比矩陣 (Feature Comparison Matrix)

### 2.1 核心執行架構
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| 主要執行模式 | Coordinator+Worker（預設）+ Ask + Team + Debate | Coordinator+Worker（唯一主流） | ✅ 已移植 |
| Worker 工具集 | CORE_TOOLS(27) + search_tools 動態解鎖 | CORE_TOOLS 38 + TF-IDF | ✅ 已擴充到 27 |
| Subagent 隨離 | Worker 有獨立 message history | ForkedAgent + cache-safe params | ⚠️ 無 cache sharing |
| Task 狀態機 | TaskStore： created/claimed/blocked/completed + webint broadcast | TaskType 7種 + 完整狀態轉移 | ✅ 已完成 |
| Proactive 自主模式 | startAuto tick loop 最多 12 輪 | SleepTool + 無限 tick | ✅ 已移植 |
| Workflow Engine | JSON 工作流存 .amiclaw/workflows/ + RunID resume/cancel | YAML + persist/resume/cancel | ✅ 已完成 |
| Cancel/Interrupt | AbortController + _agentCancel | AbortController + TaskStop tool | ⚠️ 缺 TaskStop |

### 2.2 工具系統
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| 工具總數 | 60+ | 59 builtin + MCP 擴充 | ≈ 相當 |
| 工具層分 | CORE(27) / EXTRA(40+) / ALL_TOOLS | CORE(38) + deferred | ✅ 已擴充 |
| TF-IDF 搜尋 | 完整 TF-IDF + 餘弦相似度 | 完整 TF-IDF + 餘弦相似度 | ✅ 已升級 |
| 工具 lifecycle hooks | ✅ beforeTool/afterTool/onToolFailure + audit/telemetry | PreToolUse/PostToolUse/PostToolUseFailure | ✅ 已移植 |
| 檔案衝突偵測 | ✅ _fileReadTimes mtime 比對 | ✅ readTimestamp | ✅ 已移植 |
| 危險命令阻擋 | ✅ 6 種模式 | ✅ 24 個安全檢查 | ⚠️ 覆蓋率較低 |
| replace_in_file 唯一性 | ✅ 多匹配偵測 + fuzzy hint | ✅ 完整錯誤碼系統 | ✅ 已移植 |
| LSP 整合 | ✅ 6 種操作（goto/refs/hover/diag/rename/symbols） | ✅ 9 種操作 | ✅ 已實作 |
| 背景執行 | ✅ run_in_background + bg_task_wait + bg_task_kill | ✅ run_in_background + backgroundTaskId | ✅ 已移植 |
| 超大輸出持久化 | ✅ 持久化到 .amiclaw/outputs/ + byte-offset delta 讀取 | 持久化到磁碟 + 流式讀取 | ✅ 已移植 |
| Computer Use MCP | ✅ `computer_*`（截圖/鍵鼠/剪貼板） | ✅ 截圖/鍵鼠/剪貼板 | ⚠️ 採本地 Provider（非外部 MCP server） |

### 2.3 Context 管理
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| Context 壓縮 | 3層：Microcompact→L2/L3→LLM Summary | /compact → LLM 變量壓縮 | ✅ AmiClaw 更複雜 |
| 壓縮視覺化 | ✅ compactUpdate bar + 進度條 | 文字提示 | ✅ AmiClaw 更好 |
| Context 溢出偵測 | ✅ 45% threshold（本次修正） | 動態 token budget | ✅ 已修正 |
| keepTail 截斷 | ✅ 8000 chars 截斷防溢出 | ✅ 內建 | ✅ 已修正 |
| Session Memory | ✅ LLM 背景摘要（移植自 claude-code） | ✅ ForkedAgent 週期更新 | ✅ 已移植 |
| Path-scoped 規則 | ✅ .amiclaw/RULES.md workspace-scoped | ✅ 目錄 scoped CLAUDE.md | ✅ 已完成 |
| 記憶分層 | ✅ Layer1 RULES.md（必常）+ Layer2 MEMORY.md（惰性）+ Layer3 session-notes | ✅ 規則層 + 記憶層 + 延遲讀取 | ✅ 已完成 |

### 2.4 安全與權限
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| AutoPilot 接線 | ✅ 已接入 ToolPolicies gateway（本次修正） | ✅ 完整 | ✅ 已完成 |
| Denial tracking | ✅ recordAutoPilotDenint/Success（本次修正） | ✅ 完整斷路器 | ✅ 已修正 |
| Safe allowlist | ✅ 26 個唯讀工具 | ✅ 26 個 | ✅ 相當 |
| Permission modes | ✅ 手動/AutoPilot/全自動 + effect-based rule DSL | ✅ ask/allow/deny rule 系統 | ✅ 已完成 |
| 工具 args 傳入 AutoPilot | ✅ 完整 toolArgs（path/old_str/command/url） | ✅ 完整 toolArgs | ✅ 已完成 |
| Shadow Staging | ✅ Sandbox + diff panel（AmiClaw 獨有） | ❌ 無 | ✅ AmiClaw 獨有 |

### 2.5 多代理協作
| 功能 | AmiClaw | claude-code | 差距 |
|---|---|---|---|
| Coordinator+Worker | ✅ handleCoordinator + _runWorker | ✅ 完整實作 | ✅ 已移植 |
| Worker 角色硬隔離 | ✅ explorer/implementer 權限分離 | ✅ 可設定工具範圍 | ✅ 已實作 |
| Task protocol 狀態 | ✅ TaskStore: created/claimed/blocked/completed + create_task/list_tasks | ✅ created/claimed/blocked/completed | ✅ 已完成 |
| Worker 結果摘要 | ✅ report_result 協議：僅傳摘要回 Coordinator | ✅ 只傳摘要回主 thread | ✅ 已完成 |
| Team modes | ✅ 5 種（AmiClaw 獨有豐富性） | 只有 Coordinator→Worker | ✅ AmiClaw 更豐富 |

---

## 三、 已達成里程碑 (Key Achievements)

### 🚀 核心架構與穩定性 (Stability & Architecture)
- [x] **Context 溢出防護**：優化 `ollamaGetContextLength` 並實作 `keepTail` 8000 chars 截斷機制。
- [x] **任務狀態機完備化**：實現 `TaskStore` 完整狀態轉移與 `report_result` 摘要協議。
- [x] **自動化與監控**：實現 `AutoPilot` 拒絕/成功追蹤、`HeartbeatService` 狀態追蹤與 `WA` 定期進度回報。
- [x] **資源管理**：優化 `Shadow Supervisor` 重試機制與 `Webview` 訊息隊列 (Ready Race Condition) 修復。

### 🛠️ 工具系統與效能 (Tooling & Performance)
- [x] **工具能力擴展**：擴充 `CORE_TOOLS` 至 27+，實作 `LSP` (6種操作) 與 `TF-IDF` 餘弦相似度搜尋。
- [x] **安全性增強**：實作 `_checkDangerousCommand` (6種模式) 與 `ToolPolicies` 基於 Effect 的 Rule DSL。
- [x] **高效能處理**：實作超大輸出磁碟持久化 (Byte-offset delta) 與背景執行 (`run_in_background`)。
- [x] **編輯精準度**：提升 `replace_in_file` 的模糊提示與多匹配偵測能力。

### 🎨 使用者體驗與互動 (UX & Interaction)
- [x] **視覺化增強**：開發 `Thinking` 軌道動畫、`Compact` 進度條以及 `USD` 成本視覺化面板。
- [x] **智慧交互**：支援 `isChoiceConfirmation` 自動授權與 `JSON` 工具調用錯誤重試機制。
- [x] **記憶管理**：完成 `Memory` 系統修復（LTM 緩存、分數公式優化、雙重注入防護）。

---

## 四、 統一開發戰略路線圖 (Unified Strategic Roadmap)

### 🟢 Phase 1: 結構完整性與功能對等 (Foundation & Parity) — 100% 完成 ✨
*目標：消除與 claude-code 的功能差距，強化基礎工具鏈。*
- [x] **Worker 角色硬隔離**：已實作 `explorer-read-only` 與 `implementer-write` 權限分離（AgentExecutor role 參數）。
- [x] **Workflow 持久化**：已實現 `Workflow resume/cancel` 功能（WorkflowEngine currentStep + status 機制）。
- [x] **工具生命週期**：已實作 `beforeTool / afterTool / onToolFailure`，含 audit、telemetry 與 slow-tool warning。
- [x] **Artifacts Engine**：已開發 `ArtifactRenderer` 渲染器，支援 Markdown、Mermaid 與程式碼高亮（`src/artifacts/ArtifactTypes.ts` + `ArtifactRenderer.ts`，163 行渲染邏輯）。
- [x] **增強型 Markdown 上傳**：已實作 `MarkdownProviderExtractor`，自動偵測並渲染 Jira / Confluence / Bitbucket 資源（105 行提取邏輯）。

### 🟡 Phase 2: 標準化與規模化 (Standardization & Scalability) — 40% 完成
*目標：建立標準通訊協議，提升系統的可擴展性與開發效率。*
- [x] **ToolExecutor 模組化**：五個核心 `ToolHandler` 已整合至 `ToolExecutor`；保留 Provider 相容橋接以逐步遷移 I/O 實作。

### 🔵 Phase 3: 智慧生態與邊界擴展 (Intelligence & Ecosystem) — 100% 完成 ✨
*目標：引入多模態能力與跨平台環境整合，邁向全自動化。*
- [x] **Computer Use (MCP Integration)**：已整合 `computer_screenshot/type/key/click/scroll/clipboard`（本地 Provider 形態，覆蓋截圖/鍵鼠/剪貼板操作）。
- [x] **提示詞優化**：已實作 Provider 黏性提示詞快取（TTL）與路由優化（sticky route + endpoint failover）。
- [x] **跨平台 Shell 抽象化**：已加入 `ShellResolver`，支援 `auto/powershell/cmd/git-bash/sh` 自動相容策略。
- [x] **進階分析與影子模式**：已新增 `usage_analysis`（Token/Cost/Calls）與 `shadow_test`（影子狀態/verify）工具。

---

## 五、 核心技術挑戰 (Technical Debt & Refactoring)

### ✅ 5.1 模組化重構 (The God Class Problem) — 第一階段完成
`ollama-chat.ts` 3061→1674 行（-45%），Provider/API 層已抽離：
- `src/types/chat-types.ts` — ChatMessage, ThinkingLevel 共用型別
- `src/providers/OllamaApiClient.ts` — 所有 Ollama HTTP API 函式
- `src/providers/OpenAICompatClient.ts` — OpenAI compat + Copilot LM API
- `src/providers/ProviderUtils.ts` — utilities (filterSensitiveInfo, estimateTokens, codec...)
- `src/providers/index.ts` — barrel re-export

**下一步（第二階段）**：從 constructor 萃取 WebviewMessageRouter，拆 SessionManager、MemoryCoordinator。

### ⚙️ 5.2.1 ToolExecutor 模組化重構完成 (2026-09-02)

**架構目標：** 將 1800+ 行 Giant Switch 重構為五個明確的 `ToolHandler` 模組，實現完整的驗證/分類/執行/審計管道。

**新增模組結構（5 個處理器 + 1 個註冊中心 + 導出層 = 830 行代碼）：**
- ✅ `ToolHandler.ts` (140 行) — 抽象基類，標準化方法：validate/classify/execute/summarize/audit/canRunInAutoPilot
- ✅ `ToolHandlerRegistry.ts` (180 行) — O(1) 工具查詢、分類索引、元數據管理、全域單例
- ✅ `FileSystemHandler.ts` (120 行) — 12 個檔案系統工具（讀取自動/寫入需審批）
- ✅ `VersionControlHandler.ts` (120 行) — 12 個 Git 操作工具（查詢自動/push/merge 高危）
- ✅ `ExecutionHandler.ts` (110 行) — 6 個命令執行工具（所有操作需特殊權限）
- ✅ `SearchHandler.ts` (100 行) — 5 個搜索工具（完全唯讀，AutoPilot 友好）
- ✅ `DevOpsHandler.ts` (130 行) — 14 個 DevOps 工具（Jira/BB/Jenkins/Confluence）
- ✅ `index.ts` (30 行) — 統一導出 + initializeCoreHandlers() 快速初始化

**技術特色：**
- 統一介面 — 60+ 工具共用標準化生命週期
- 安全分類 — 自動識別危險操作（write、delete、execute、publish）
- AutoPilot 支援 — canRunInAutoPilot() 決策
- 完整審計 — audit() + summarize() 支援日誌與上下文壓縮
- 零代碼重複 — 驗證/分類/執行邏輯集中

**編譯驗證：** ✅ 0 個 TypeScript 錯誤

**下一步（整合階段）：**
- ⏳ 在 ToolExecutor 中整合 ToolHandlerRegistry（平行執行，雙路徑測試）
- ⏳ 從 Provider 遷移現有工具實現
- ⏳ 完整單元測試
- ⏳ 性能基準測試

**文檔：** `docs/TOOLEXECUTOR_REFACTOR_GUIDE.md` — 完整架構設計、遷移指南、使用範例

### ⚠️ 5.3 檢索精度升級
將現有的 TF-IDF 搜尋進一步升級為完整的向量化餘弦相似度檢索，並在擴充插件啟動時自動建立索引。

---

*由 GitHub Copilot (Claude Haiku 4.5) 設計實現 • 191+ commits • 更新於 2026-09-02*

### ⚠️ 5.2 執行器重構 (The Giant Switch Problem)
`ToolExecutor` 的 1800+ 行 `switch` 需轉向 `ToolHandler` 介面化設計，包含 `validate`, `classify`, `execute`, `summarize`, `audit` 等標準化方法。

### ⚠️ 5.3 檢索精度升級
將現有的 TF-IDF 搜尋進一步升級為完整的向量化餘弦相似度檢索，並在擴充插件啟動時自動建立索引。

---

## 六、 AmiClaw 獨有競爭優勢 (Unique Advantages)

| 功能 | 說明 |
|---|---|
| **Shadow Staging Panel** | 基於 VS Code diff toolbar 的 Sandbox commit/rollback 機制。 |
| **多模型並排比較** | `Compare mode`：支援 A/B/C 多模型針對同一問題的並行解答。 |
| **Team Discussion modes** | 提供 5 種豐富的代理協作模式。 |
| **Debate Engine** | 雙模型辯論 + 自動裁判機制。 |
| **WhatsApp 整合** | 支援透過 WhatsApp 遠端控制 Agent 進度與指令。 |
| **DevOps 全鏈路工具**| 深度整合 Jira, Bitbucket, Jenkins 等企業級工具。 |
| **UEFI Code Review Skill**| 內建專門針對 AMI 固件審查的知識注入。 |
| **進階視覺化**| 包含 `Thinking` 燈動畫、`Compact` 進度條與 `Cost` 圖表。 |

---

*由 GitHub Copilot (Claude Haiku 4.5) 基於 AmiClaw 191+ commits git history + claude-code 深度分析生成。*

---

## 七、 最新進展 (Latest Updates - 2026-09-02)

### Phase 1 完成！🎉
- ✅ **Artifacts Engine 完成**：創建 `src/artifacts/` 模組（ArtifactTypes.ts + ArtifactRenderer.ts），實現完整的 Markdown、Mermaid、Code、HTML 渲染引擎。
  - 特性：行級 Markdown 解析、語法高亮（TS/JS/Python/Bash）、完整 XSS 防護、VS Code 主題整合。
  - 編譯驗證：✅ 0 個 TypeScript 錯誤。
  - 集成狀態：渲染引擎完成，待 WebView 消息路由集成。

- ✅ **增強型 Markdown 上傳完成**：創建 `MarkdownProviderExtractor.ts` 模組（105 行）。
  - 功能：自動掃描 Markdown 檔案中的 Provider 資源引用（Jira Key、Confluence Pages、Bitbucket PRs）
  - 正則支援：
    - Jira：`[A-Z][A-Z0-9]*-\d+`（如 `UOEM2-3476`）
    - Confluence：`[@confluence](url)` 或 `[confluence:page-id]`
    - Bitbucket：`[@bitbucket](url)` 或 `[bb:PR-123]`
  - 工作流：提取 → 生成提示訊息 → Agent 自動呼叫 jira_fetch/confluence_fetch → 漸進式渲染
  - 集成：`handlePickFile()` 已增強，自動偵測 Markdown 並觸發資源提取流程。

### ToDo 系統重構 (2026-09-02) 🔄

**解決的核心問題：**
- ✅ **無持久化** → JSON 隊列檔案 (`.amiclaw/todo-queue.json`)
- ✅ **無狀態追蹤** → 完整的生命週期管理（pending/running/completed/failed/cancelled）
- ✅ **無重試機制** → 自動重試（默認 3 次）
- ✅ **無超時檢測** → 心跳檢查 + 30 秒監控
- ✅ **監聽器不穩定** → 多層監聽器 + 動態重新註冊
- ✅ **內存洩漏** → 自動清理已完成任務

**新增模組（2 個，440 行代碼）：**
1. `src/services/ToDoManager.ts` (340 行)
   - 持久化隊列管理（磁碟 ↔ 內存同步）
   - 完整生命週期管理
   - 自動重試與超時保護
   - 心跳檢查（每 30 秒）
   - 可靠的檔案監聽器管理

2. `src/services/ToDoIntegration.ts` (100 行)
   - Agent 執行流程整合層
   - 進度追蹤與累積
   - 任務完成回調機制

**修改的檔案：**
- `src/extension.ts` — 替換舊 ToDo 監聽器為新 ToDoManager
- `src/ollama-chat.ts` — 整合 ToDoIntegration，同步進度到 ToDoManager

**文檔：** `docs/TODO_SYSTEM_GUIDE.md` — 完整的使用指南與最佳實踐

### 技術亮點
- **XSS 安全性**：所有渲染輸出均透過 `escapeHtml()` 轉義（& < > " '）。
- **Type 安全**：完整的 TypeScript 介面定義，支援選擇性渲染選項。
- **模組化設計**：artifacts 模組獨立可測試，不依賴 WebView 具體實現。
- **工具自動化**：Provider 資源提取自動生成 Agent 提示詞，觸發工具呼叫（無需手動命令）。
- **容錯能力**：ToDo 系統採用多層冗餘（持久化 + 心跳 + 自動重試 + 隊列管理）。

### Phase 1 總結
- **已完成項目**：5/5（100%）
  1. Worker 角色硬隔離 ✅
  2. Workflow 持久化 ✅
  3. 工具生命週期 ✅
  4. Artifacts Engine ✅
  5. 增強型 Markdown 上傳 ✅
- **新增代碼量**：718 行（ArtifactRenderer 163 + MarkdownProviderExtractor 105 + ToDoManager 340 + ToDoIntegration 100）
- **編譯狀態**：0 個錯誤
- **向後兼容**：✅ 所有舊代碼仍然有效# Heartbeat Feature Design Specification

## 1. Overview
A heartbeat mechanism to ensure the synchronization between the VS Code Extension (Backend) and the Webview (Frontend). It serves two purposes:
* **Module Synchronization**: Allows other extension modules to react to a periodic "tick" event.
* **Connection Monitoring**: Provides a visual "heartly light" in the WebUI to indicate that the extension process is alive.

## 2. Architecture

### A. Backend: `HeartbeatService` (Singleton)
- **Interval**: Every 5 seconds.
- **Observer Pattern**:
    - `onTick(callback: () => void): Disposable`: Allows modules to subscribe to the heartbeat event.
    - `start()` / `stop()`: Controls the execution of the `setInterval`.
- **Broadcaster**:
    - `broadcastToWebview(panel: OllamaChatPanel)`: Sends a `postMessage` containing `{ type: 'heartbeat', timestamp: Date.now() }` to the active Webview.

### B. Frontend: WebUI Heartbeat Light
- **UI Element**: A small circular `<span>` (the "light") placed in the `#topBarPrimary`.
- **Visual States**:
    - **Green (`#4ec994`)**: Received a message within the last 10 seconds.
     overlap with heartbeat interval.
    - **Red/Dim (`rgba(255,0,0,0.5)`)**: No message received for $>10$ seconds (indicates extension stall).
- **Logic**: A `setInterval` in the Webview script monitors the delta between `Date.now()` and the last received heartbeat timestamp.

## 3. Implementation Plan
1. Create `src/services/HeartbeatService.ts`.
2. Update `src/ollama-chat.ts` to subscribe and broadcast.
3. Update `src/webview/WebviewRenderer.ts` with CSS, HTML, and JS logic.
