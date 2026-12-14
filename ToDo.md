# AmiClaw 維修計畫（ToDo）

> 產生日期：2026-12-05　基準 commit：`4b6d817`（分支 `ClaudeCode`）
> 來源：3 組平行唯讀 code review（失憶症 / Agent 迴圈與工具 / Provider‧Team‧Webview）。
> 驗證狀態：標 ✅ 者已由人工對照原始碼確認；未標者為 review agent 讀碼所得，**修之前請先重現/確認**；標 ❓ 者 agent 自己也未驗證。
> 審查範圍：第一輪 3 組 + 第二輪補審 4 組（WebviewRenderer 後半、QueryEngine/AgentExecutor 全檔、ollama-chat/extension/team 全檔、其餘小檔案與 scripts/Docker/package.json），`src/` 已全數讀過。第二輪新增項目集中在 **「補審新增」** 章節（P0-6 起與 R2-* 區塊）。
> 未涵蓋：`npm audit`（執行環境無 node/npm，依賴漏洞未驗證）、所有「執行期行為」皆為讀碼推論，未實際跑起來驗證。
> 行號以 review 當下為準，修改前請重新定位。路徑皆相對於 `src/`。

---

## 進度追蹤

**階段 A（2026-12-05 已完成，尚未 commit）**：`tsc` 零錯誤；`WebviewRenderer.test.js` + `TaskHistory.test.js` 共 14 項通過（新增 2 項 regex 反斜線 / inline script 語法回歸測試）。
- [x] P0-1 移除兩處 `pop()`（`AgentExecutor.ts`）；截斷續寫改為先 push 被截斷的 assistant 內容
- [x] P0-5 consolidate 摘要為空時保留對話並回報錯誤（`ollama-chat.ts`）
- [x] P0-4 WhatsApp `/module` 改為白名單之後執行（`WhatsAppManager.ts`；空白名單的預設行為仍待 P0-6 處理）
- [x] regex 反斜線 5 行（`WebviewRenderer.ts`）+ 回歸測試
- [x] `OllamaApiClient` tool_calls 改為累加
- [x] `NetworkProvider._runPyScript` 在 try 內 await，暫存檔不再被提前刪除
- [x] handler 驗證欄位對齊 schema：`copy_file`/`rename_file`/`move_file`（src,dest）、`bg_task_*`（task_id；status 可省略）、`jira_*`（issue_key；create 無必填）、`write_file` 允許空內容
- [x] `.vscodeignore` 補排除；`.vscode/settings.json` 已 `git rm --cached` 並加入 `.gitignore`（本機檔案保留）
- [ ] **仍需手動：重發 `openaiCompatApiKey`**（舊金鑰在 git 歷史，視為已外洩）；是否清歷史（force-push）待決定
- [ ] P0-6 其餘：WhatsApp 白名單預設值 / 空白名單行為、daemon JID、設定 scope、docker 綁定位址（歸入階段 B）
- 注意：A 的 handler 修正會讓先前被驗證擋掉的工具（`copy_file`、`bg_task_*`、`jira_*`）開始真的執行 → 它們背後的核准 / 注入問題（階段 B）現在變得可達，B 應盡快接續。

**階段 B（2026-12-05 已完成，尚未 commit）**：`tsc` 零錯誤；測試 20 項通過（新增 `src/autopilot/AutoPilotPolicy.test.js` 6 項，已加進 `npm test`）。
- [x] **命令注入**：`GitProvider` 全面改 `execFile` + argv（`--` 分隔路徑）；`computer_screenshot` 的路徑以 JSON 字面值傳入並驗證 region；`jira_attachment_download` 限制為已設定的 Jira 主機、zip 路徑改由環境變數傳入；`lint_fix`/`run_tests`/`generate_docs`/`refactor_suggest` 拒絕含 shell 特殊字元的參數；`SandboxManager` 的 `tsc` 同樣驗證路徑
- [x] **補核准**：`vscode_action run_command`（另禁止 `terminal.send*/run*`、`tasks.runTask`）、`computer_screenshot`、`computer_clipboard_read`、`jira_log_time`、`run_python`（改為一律核准並顯示實際程式碼）、`todo_write`/`memory_write`（僅自訂 `path` 時）、`create_dir`（僅工作區外）、`db_query`（改為唯讀白名單：只有 SELECT/EXPLAIN 免核准）；`delete_file` 缺 `path` 不再解析成工作區根目錄
- [x] **`run_terminal` 不再執行兩次**（移除 `terminal.sendText`，輸出改由 `exec` 擷取；行為變化：不再於 VS Code 終端機顯示該指令）
- [x] **AutoPilot**：`shadowRuleCheck` 改為預設不信任（`allow`/`ask`/`classify`）——shell/python/網路/外部系統工具交給 classifier；寫入類工具檢查所有目標路徑（`path.relative`，修正 `/ws/proj-evil` 誤判）、看不到路徑就 `ask`；高風險指令 regex 擴充（`rm -r -f`、`rd /s`、`| sh`、`git reset --hard` 等）；`jira_attachment_download` 移出唯讀白名單；classifier transcript 改為保留最新、逸脫 `<`；`ToolPolicies` 新增 `extra.paths` 讓 delete/rename/copy/replace_all/create_dir 把目標路徑傳給規則引擎與 AutoPilot
- [x] **SandboxManager**：`rollback` 的 timer 不再把新 shadow 設回 idle；commit 後 cleanup 只清當次目錄；`mapToShadow`/commit 擋工作區外與 `..`；`batch_replace` 在影子模式明確拒絕；copy-on-write 以工作區為基準解析；`ToolExecutor` 捕捉 `remapArgs` 例外
- [x] **WhatsApp**：`waAgentAllowedSenders` 預設改 `[]` 且**空名單 = 只接受本人**（`fromMe` 或自己的號碼），不再是全部放行；daemon 的 `notifyOwner` 收件人只在 note-to-self 時更新；程式碼與設定中的真實號碼已換成範例
- [x] `docker-compose.yml`：ollama 埠改綁 `127.0.0.1`
- [x] M5「repo 設定可開啟自動核准」：經查 `package.json` 沒有宣告 `capabilities.untrustedWorkspaces`，VS Code 預設在 Restricted Mode 停用本擴充，故**不需**改 scope（若日後宣告 `limited`，須同時列出 `restrictedConfigurations`）
- 行為變化需留意：AutoPilot 開啟時，shell/python 指令每次會多一次 classifier 呼叫（且 classifier 不可用時退回人工確認）；`run_python` 預設每次需核准；WhatsApp 預設只接受本人。
- B 尚未處理（留待後續）：`ToolPolicies` 的單一 `_pendingPermission` 槽（併發請求覆蓋）、WA 模式除 delete 外全自動放行含 shell（`ToolPolicies.ts:210`）、`run_command` 逾時後重跑同一指令（`ProcessProvider`）、Compare guard 的 `..` 繞過、`fetch_url` SSRF 防護、`HIGH_RISK_CMD` 仍只是 regex（可繞過，classifier 為第二層）、設定 scope、`todo_write`/`memory_write` 預設路徑在影子模式下未被攔截。

**階段 C（2026-12-05 已完成，尚未 commit）**：`tsc` 零錯誤；測試 29 項通過（新增 `src/chat/Amnesia.test.js` 9 項，已加進 `npm test`）。
- [x] **P1-2 `num_ctx`**：新增設定 `amiAiClaw.numCtx`（預設 **32768**，0 = 不覆寫）；`OllamaApiClient` 所有 chat/generate/warmup 請求帶 `options.num_ctx`；`ollamaGetContextLength` 改回傳 `min(模型上限, numCtx)`（openai::/copilot:: 不受影響），壓縮門檻與 UI 百分比因此跟著正確；`handleAgent` 每次重新取得 context 長度（先前只取一次，換模型 / 改設定不會更新）。實測固定開銷：核心工具定義 ≈6.7K token + Agent system prompt ≈4.8K → 16K 視窗幾乎沒有對話空間，所以預設不能低於 32K
- [x] **P1-9 token 估算**：ASCII 0.34、CJK 1.5、其餘 0.6（舊版 0.25 / 1，低估 30–100%）
- [x] **P1-3 壓縮**：Agent 與 Ask 兩邊都改為 (1) 既有摘要完整併入新摘要（不再被丟棄 / 逐次縮水）；(2) 摘要輸入由新到舊挑選、依 context 調整預算，user 訊息上限 2000 字（舊版 600/800 字且保留最舊）；(3) `dropFallback` 保護首則任務 / 摘要錨點 + ack；(4) Ask 模式補上 Copilot 摘要分支、fallback 保留錨點
- [x] **P1-6 microcompact**：改為依訊息位置清除，Ollama（無 tool call id）不再連最新 5 筆一起清掉
- [x] **P1-4 持久化**：先過濾再截斷、永遠保留 system；還原後若缺 system 會在最前面重建（`handleAgent`）；`dispose()` 立即 flush 對話與 Agent 訊息；載入時 `wrapAllHistories()`；刪除 / 清空 / fork / import / 編輯訊息都會標記 dirty 並排程持久化
- [x] **P1-1 Agent 記憶（Coordinator 路徑）**：保留 Coordinator+Worker 架構，不改走 `handleAgent`；Coordinator 現在會帶入最近 12 則共用歷史 + 長期記憶 + project rules，結論寫回共用 chatHistory（Ask / Agent 互通）；Worker prompt 補上工作區路徑與長期記憶
- [x] **R2-A session 隔離**：`handleAgent` 開始時鎖定 session（`_runSessionId` / `_runChatHistory`），執行中切換分頁不再把訊息寫進別的 session；Coordinator 同樣鎖定；督促訊息改用本輪任務文字，不再逐層巢狀；`editMessage` 找不到對應訊息時不再清空整段歷史
- [x] **P1-5 Team / Compare**：`handleTeamSend` 進入前保存、結束後還原該 session 的 Agent 訊息（內部仍可任意重置以取得乾淨 context）
- [x] **P1-7 長期記憶**：中文查詢改用 Unicode 分詞（CJK bigram）；`sanitizeSlug` 支援中文（空字串時以雜湊命名，不再靜默丟棄）；索引超過上限改丟最舊；來源文字取最新 20000 字；索引連結比對支援中文檔名；`findRelevantMemories` 排除 MEMORY.md / session-notes / RULES.md，且無內容命中者不再因「近期修改」被注入；Agent 模式每輪帶入相關記憶本體（最多 3 筆）；consolidate 補回被 LLM 濃縮掉的索引連結、輸入取最近 80 則（user 1500 字）
- [x] **P1-8 Session 筆記**：依 session 分檔（`session-notes-<id>.md`，default 沿用舊檔名）；根目錄固定為第一個 workspace folder（記憶 / 任務紀錄 / 筆記不再隨聚焦檔案漂移）；LLM 背景摘要改為筆記內的獨立區段，與結構化更新互不覆蓋；Errors 去重並限 15 筆、排除「_（無）_」佔位；背景 LLM 更新改為「距上次又累積 3 次工具呼叫」才觸發，並用排程當下鎖定的 session；清空 / 刪除 session 時一併清筆記；寫入失敗會留 log
- 行為變化需留意：(1) Ollama 請求現在會帶 `num_ctx=32768`，VRAM 不足的機器請調低 `amiAiClaw.numCtx`（改值後 Ollama 會重新載入一次模型）；(2) 舊版持久化的 Agent 歷史缺 system prompt，還原後第一輪會自動補上；(3) 記憶 / 筆記目錄在 multi-root workspace 固定為第一個資料夾。
- C 尚未處理：排隊中的任務沒有記錄原 session（出隊時用當下 active session）；Team 長時間執行時回呼仍於呼叫當下才讀 active session；`/compact` 仍只留最後 10 則（P1-10）；`_carryover` 與工具計數器仍是全域單例；壓縮門檻仍是 45%（與固定開銷的比例未動態調整，<32K 視窗仍會頻繁壓縮）；webview 的 `_userMsgCount` 與串流事件不帶 sessionId（R2-A）；think 計時器洩漏（D）；Compare/Team 的各處 `_agentMessages = []` 仍在，只是外層還原。

**階段 D（2026-12-06 已完成，尚未 commit）**：`tsc` 零錯誤；測試 36 項通過（新增 `src/Reliability.test.js` 7 項：用真實本機 HTTP 伺服器驗證串流中斷 / Stop / tool_calls 累加 / NDJSON 多位元組 / 權限佇列 / run-id 驗證，已加進 `npm test`）。
- [x] **串流不再卡死**：`OllamaApiClient` 的 `ollamaChatStream` / `ollamaGenerateStream` / `ollamaGenerate` / `ollamaChatCall` 補上 `res error / close` 與 600s 閒置 timeout（連線中途斷掉先前 promise 永遠不 settle，Team / Debate / consolidate 會停在執行中）；`OpenAICompatClient` 補 `res close`、串流中途 `{error}` 資料行（先前被當空內容「成功」）、結尾殘留 tag 緩衝 flush、損壞的 tool args 不再靜默變 `{}`
- [x] **Stop 真的中止模型呼叫**：新增 `attachAbort(req, signal)`；Ollama chat/generate 串流、OpenAI 相容串流、Copilot（`copilotChatCallWithCts` 的 CancellationTokenSource 先前從不 cancel）全部接上 `AbortSignal`；Agent 主迴圈 / Coordinator / Worker（Worker 逾時現在也會中止底層請求）/ Team / Debate 都傳入；Stop 後不再執行該輪剩餘的 tool call（回覆「已取消」tool 訊息維持配對）；100 秒重試等待改為可被 Stop 喚醒（`_sleepCancelable`）；Team 的 10×60s 重試迴圈尊重 Stop
- [x] **Stop 鈕接線**：host 的 `agentStop` 一併呼叫 Team / Debate / 自主模式的 cancel（`debateStop` 原本沒有任何地方會送；自主模式只中斷當前 tick）；`cancelAuto()` 會中止進行中的 tick；`startAuto` 補 `.catch`
- [x] **`_agentRunning` 卡 true**：`handleAgent` / `handleCoordinator` 加外層保護，前置階段（preflight / ensureModelReady / 讀筆記…）拋例外時還原狀態並處理佇列
- [x] **Agent 迴圈**：思考計時器在 catch 一律清除；tool call 參數 JSON 損壞時回覆錯誤 tool 訊息而非整輪崩潰（主迴圈 / Worker / Coordinator / Ask 都處理）；督促用 user 訊息改為所有 tool 結果之後才加入（OpenAI / Copilot 會拒絕 assistant→tool→user→tool 順序），Worker 同；未完成 todo 的強制續跑上限 6 次；ShadowSupervisor 剝 `<think>` 後擷取 `{...}` 再解析；`_checkProactiveDone` 排除否定句（「尚未完成」）；Ask 模式最後一輪不給工具並要求直接作答（先前 6 輪全是 tool call 會回傳空字串）
- [x] **Provider / Team / Debate**：Debate、Team 補 `openai::` 路由（先前打到 Ollama /api/chat 失敗）；Debate 連續失敗 4 次自動停止、`\bgo\b` 邊界；Team clone 模式的階段輸出擷取修正（先前永遠是空字串，後續角色拿不到上一階段結果）；`probeOpenAi` 帶 API key 且不重複呼叫
- [x] **WhatsApp**：面板 dispose 時關閉 daemon socket；`_ensureIpc` 併發去重；daemon 對暫時性斷線（408 / 503 / 428 / 網路）指數退避自動重連（最多 6 次；loggedOut / 405 / 500 不重連）；`NdjsonReader` 用 `StringDecoder`；`notifyOwner` / `send` 的文字登記為已送出，避免 note-to-self 回送被當成新指令無限觸發
- [x] **ToDoManager（AmiClawToClaudeToDo.md）接上 Agent**：新增 `setTaskRunner`，`extension.ts` 注入 `OllamaChatPanel.runTodoTask`（Agent 忙碌時先等待）；狀態監聽改為清單（`AmiClawTodoLog.md` 寫入不再在第一個任務後失效）；內容去重；`saveQueue` 先 `mkdir`；已註冊 dispose
- [x] **Workflow**：`runId` 驗證（`^[A-Za-z0-9_-]{1,80}$`，擋路徑穿越）；`step_index` 超出範圍拋錯；失敗步驟不推進 `currentStep`；完成判斷改為 `isRunFinished`（所有步驟都有結果且無失敗）；失敗步驟重試成功後 run 回到 running
- [x] **webview**：新增內嵌對話框 `uiConfirm / uiPrompt / uiChoose`，取代沙箱中不可用的 `window.confirm / prompt`（刪除聊天、重新命名、標籤、匯出格式、編輯記憶條目先前全部無聲失效）；`error` 訊息會清除等待佔位符與呼吸燈
- [x] **設定**：`autoApproveWrite` / `autoPilot` / `contextDepth` / `shadowKeywords` 改用 `safeUpdateSetting`（無開啟資料夾時不再丟例外）；新增 `amiAiClaw.unloadOtherModels`（預設 true，維持原行為）；`ensureModelReady` 家族比較改為冒號前完整名稱（`llama3` 不再誤判 `llama3.2`）
- [x] **B 階段遺留一併處理**：`ToolPolicies` 核准請求串接（一次一個對話框，先前併發會讓第一個 promise 永遠不 resolve）；Compare guard 正規化 `..`、路徑邊界、擴充鍵並檢查 shell 指令；`run_command` 逾時後**不再把同一指令重跑**（改為回報已終止並建議 `run_in_background`；`ToolRegistry` 說明同步更新）
- 行為變化需留意：(1) `run_command` 逾時（30 秒）不再自動背景化，長指令請用 `run_in_background`；(2) Stop 現在會立即中止底層請求（Ollama 端的生成也會停）；(3) ToDo 檔案任務現在真的會交給 Agent 執行，且需要聊天面板已開啟。
- D 尚未處理：Team 的 Copilot orchestrator 缺依賴任務被靜默丟棄；Team 長時間執行時回呼仍於呼叫當下才讀 active session；排隊任務未記錄原 session；`workflow_run` 回傳的 prompt 要求 Worker 使用 Worker 沒有的 `spawn_worker` / `coordinator_done`（設計層面不一致）；webview 還原後按鈕監聽器遺失（innerHTML 快照）、`_userMsgCount` 重算、串流事件不帶 sessionId；`setInterval` 類洩漏中 `HeartbeatService` / `OutputChannel`；Ask 模式的 Stop 仍只靠旗標（未接 AbortSignal）。

**階段 E（2026-12-06 已完成，尚未 commit）**：`tsc` 零錯誤；測試 40 項通過（新增 `src/webview/Inline.test.js` 4 項：行內程式碼 / 金額 / HTML 跳脫 / nonce，已加進 `npm test`）。
- [x] **設定漂移**：新增宣告 `autoPilotClassifierModel`、`url`（標示 deprecated）、`whatsappAccessToken` / `whatsappPhoneNumberId` / `whatsappApiVersion`（scope: machine）、指令 `showMemoryPath`；`deepAnalysisMaxKb` 現在真的被讀取（`full` 用它、`outline` 用 `outlineMaxKb`）；`autoMemoryEnabled` 現在真的生效（關閉時不讀寫檔案型記憶、不抽取、不注入）；`waWhisper*` 尚未實作 → 標示 `deprecationMessage`；`/doctor` 改讀 `getOllamaUrls()`（先前讀不存在的 `ollamaUrls`，永遠顯示錯誤的 URL）
- [x] **指令 / 快捷鍵 / 啟動**：需要參數或僅供除錯的指令（rename / delete / switchChatSession、`execFileCountShell`、`debugWriteMemory`）從指令面板隱藏；Ctrl+L 在側邊欄也生效；Ctrl+Shift+U 加 `editorTextFocus`（不再全域蓋掉「輸出」面板）；`activationEvents` 由 `*` 改為 `onStartupFinished`
- [x] **洩漏**：`HeartbeatService.onTick` 不再把 disposable 累積進陣列；`deactivate()` 會 dispose 面板（flush 持久化）、停心跳、釋放共用 OutputChannel；`showFileCount` / `execFileCountShell` 共用單一 OutputChannel
- [x] **檔案工具**：`replace_in_file` 改用 replacer function（`$&`、`$$` 不再被解讀）；`diff_files` 對大檔設上限（避免 O(m·n) LCS 卡死 extension host）；`list_dir` 快取在任何會改檔案系統的工具執行後清除（先前 key 格式對不上、只有 `delete_file` 會清）；Python 回退改用 `isCommandNotFound`（Windows 缺 `py` 時是結束碼 9009 而不是 ENOENT，先前根本不會試 `python`）
- [x] **webview**：行內程式碼先抽出保護，`$DIR/$FILE`、`*.ts` 不再被當成數學 / 斜體；`$5 and $10` 不再被當數學；新增 `escAttr`，用量表 / 延遲圖 / 辯論標頭 / 搜尋結果 / 模型管理清單的動態內容全部跳脫；host 端模型名稱 `escapeHtml`、`sendKey` 以 `jsonForScript` 嵌入、CSP nonce 改用 `crypto.randomBytes`；非影子模式的「放棄 / 驗證」不再假裝有作用（明確提示「已寫入磁碟、不會還原」）；新增 `taskUpdate`（Coordinator 任務清單）與 `autoPilotDenied` 的 handler；slash 指令改為「完全相等或指令＋空白＋參數」（先前前綴比對把 `/wait …` 攔成 `/wa`），並真正傳送指令參數、host 解析 `workflow list|save|run|delete`（先前整個 `/workflow` 是死的）
- [x] **工具鏈 / 倉庫衛生**：`scripts/health-check.js` 改為直接以 node 執行 `typescript/lib/tsc.js`，tsc 或 knip 本身壞掉時會誠實回報，不再顯示「0 錯誤 / ok」（目前 knip 因缺 `oxc-parser` 原生模組回報警告，需在 Windows 上重新 `npm install`）；移除 3 個 0 byte 追蹤檔；`tools/decode_atlascode.py`（解密並印出 VS Code 內的 Jira token）改為不追蹤並加入 `.gitignore`（本機檔案保留）；`scripts/auto_cleanup_todo.py` 刪除 `- [x]` 行前先備份 `ToDo.md.bak`；`.gitignore` 補 `task_history.json`、`.amiclaw/pending_diff.patch`
- 行為變化需留意：(1) 啟動事件改為 `onStartupFinished`（略晚於 VS Code 啟動，不再阻塞）；(2) `autoMemoryEnabled=false` 現在會完全停用檔案型記憶；(3) `/workflow …` 指令現在可用。
- E 刻意未做（需你決定）：① `_waLastFinalText` 從未被賦值，所以「WhatsApp 觸發後自動回覆最終結果」整段是死碼——啟用它會改變 WA 行為（可能與模型自己呼叫 `whatsapp_send` 重複），故未動；② `HistoryCompactor` / `MicroCompactor` / `TokenBudgetManager` 死碼模組（R2-E：直接替換前需先修 boundary / system prompt 保留 / toolName 對映等，建議維持現狀或整個移除）；③ knip 需要重新安裝依賴才能跑（`npm install`，我這邊環境沒有 npm）；④ 倉庫內舊 `.bak` / `archive/` 的清理。

**第三輪（2026-12-06 已完成，尚未 commit）— 「剩餘未修項目」一次處理**：`tsc` 零錯誤；測試 47 項通過（新增 `src/Round3.test.js` 7 項，已加進 `npm test`）。
- [x] **RefusalDetector**：ASCII 單字改為字界比對（`should include` 不再命中 `should i`）；重疊字串只算最長者（「按照以下步驟」不再與「以下步驟」重複計分）；whitelist 不再整段豁免，改為提高判定門檻（出現「已成功」不再放行真正的拒絕語句）
- [x] **TeamWorkspaceScanner**：總字元預算 400K、單檔 >256KB 先 `stat` 略過、含 NUL 位元組視為二進位、補排除副檔名 / 目錄（`.venv`、`.amiclaw`、`__pycache__`…）、**機密檔案（`.env`、`*.pem`、`id_rsa`…）不再送給模型**、`teamscontext.md` 注入只取尾端 20K、multi-root 以所屬 folder 為基準算相對路徑、findFiles 達上限時明確標示；`appendTeamContext` 一律寫入當下重新讀檔（不再用掃描時的過期快取覆蓋使用者的編輯）並限制檔案 200K
- [x] **Ask 模式**：`read_workspace` 等唯讀工具加入白名單（contextDepth=full 不再被自己的 digest 要求卡住）；有附圖時不走工具迴圈（圖片不再被丟掉）；sticky prompt cache 改用內容雜湊（含 persona / 分頁）；Ask 的權限說明不再附 yolo 文字；**Stop 現在會中止底層請求**（`_askAbort` 接到 Ollama / OpenAI）
- [x] **Agent prompt**：`amiAiClaw.systemPrompt`（persona）現在 Agent / Coordinator / Worker 都會套用；權限模式每回合重算並寫入提醒（中途切換 auto-approve / AutoPilot 會生效）；模式提醒改用 user 角色（部分 chat template 不接受非開頭的 system 訊息），並提醒「需要使用者決定時呼叫 `ask_user`」；提醒不進壓縮摘要
- [x] **session 歸屬**：排隊任務記錄原 session，出隊時先 `activateSession`；`AgentCarryover`、工具呼叫計數、任務描述、最近錯誤、LLM 摘要計數改為**每 session 獨立**（先前是全域單例，A 對話的「最近讀過的檔案」會寫進 B 的筆記）；webview 執行中不允許切換 / 新增對話（串流事件不帶 sessionId，會污染別的畫面）；快照還原後移除已失效的按鈕並重算 `_userMsgCount`；Team 的 session 污染以「執行中禁止切換」緩解
- [x] **壓縮**：門檻改為考慮固定開銷（system + tools ≈ 7K token）：下限 = system + 3000、上限 = 視窗 85% − tools − 1K，視窗過小時提示調高 `numCtx`；`/compact` 改為真的摘要壓縮（Ask + Agent），不再硬砍到最後 10 則
- [x] **Team / Workflow**：`[APPROVED]` 判斷排除否定語（`isApproved`）；失敗任務顯示 ❌ 而非 ✅；Copilot 協調路徑中因依賴而從未執行的任務現在會回報並算入結論；多伺服器時 worker 傳完整編碼模型 id（不再全打第一台）；督促輪不再顯示「第 101 輪」；Manager 閱讀階段的提示改為如實說明「只有檔案路徑清單」；`workflow_run` 給 Worker 的指示改用 Worker 版（先前要求呼叫 Worker 沒有的 `spawn_worker`）；`sanitizeName` 保留各語系文字並附雜湊（日文 / 韓文名稱不再互相覆蓋），同時相容舊檔名
- [x] **安全**：`fetch_url` / `http_request`(GET) 對本機、內網、link-local、metadata 位址需要核准（SSRF，新增 `netGuard.ts`），且 `fetch_url` 移出 AutoPilot 安全白名單；`@path` / `#file:` 提及只允許工作區內且非機密檔案；`ToolAuditLog` 遮罩 token / password / Authorization，工具回傳 `❌` / `錯誤：` 也標為 error；正則搜尋拒絕巢狀量詞（ReDoS）、單行上限、單檔 1MB、20 秒時間預算；`ollama-codex-proxy.js` 只轉發同源路徑（擋 `//host`、absolute-form）並處理上游中斷；`ArtifactRenderer` 連結僅允許 http(s)/mailto；新增 `waAgentAutoApproveShell` 開關（預設維持原行為）
- [x] **搜尋 / 工具**：`search_workspace` 200→3000、`search_regex` 500→3000、`agentic_file_search` 1000→4000 檔，達上限或逾時會明確標示「結果可能不完整」；`agentic_file_search` 用 CJK 二字組分詞（中文自然語言查詢不再 0 命中）；`BackgroundProvider` kill 不再提早關閉輸出串流、狀態維持 killed；LSP 支援 `LocationLink`；Jenkins `build_number` 驗證 + Jira / Atlassian 回應用 `setEncoding`（不再有中文亂碼）；`whatsapp_disconnect` 不再登出（只關閉連線，下次不必重掃 QR）
- [x] **webview / 其他**：長輸出用 `appendData`（取代 O(n²) 的 `textContent +=`）；模型清單 fallback 不再覆寫使用者設定；檔案修改清單的勾選在新增項目時同步位移；快照上限 300KB 並在回覆結束後自動儲存；LTM 匯出改由 host 另存新檔；模型管理的伺服器選單重建時保留選擇；`ToDoManager` 載入驗證形狀、進度寫檔改為 1 秒合併；`/doctor` 工具數不再寫死 60；`AgentCarryover` 物件去重
- **刻意未修 / 屬設計取捨（仍需你決定或實測）**：① WhatsApp 啟動即自動重連——服務綁在側邊欄 webview 面板上，沒有面板就沒有 `WhatsAppManager`，要改需要把 WA 從面板抽成擴充層級單例（較大的重構）；② `HIGH_RISK_CMD` 仍是 regex（可繞過，classifier 是第二層）；③ Team agent 模式仍固定 2 輪、Team 長時間執行的回呼仍於呼叫當下才讀 active session（已由「執行中禁止切換」緩解）；④ `_waLastFinalText` 自動回覆、三個死碼壓縮模組、`archive/` 清理；⑤ `getOllamaUrls` 對重複 URL 視為停用的語意；⑥ `DockerHelpers` timeout 只殺 docker client；⑦ **以上全部都沒有在真實 VS Code / 真實模型上跑過**，只有 `tsc` 與 47 項單元測試。

**第四輪（2026-12-06，尚未 commit、尚未編譯）— 記憶跨工作區混雜 + 清除功能**：**這台機器的 shell 沒有 node / npm，`tsc` 與 `npm test` 都沒跑過**，請先在本機執行 `tsc --noEmit` 與 `npm test`。
- [x] **根因**：下列四項存在所有工作區共用的 `globalState`：長期記憶備援（工作區 `MEMORY.md` 為空時退回讀全域那份，等於讀到別的專案寫的內容）、Atlassian 種子、側邊欄 session 清單（`amiAiClaw.sessions` / `activeSessionId`）、舊的 `chatHistories` 備援
- [x] **改為每個工作區各一份**：長期記憶備援 / 種子 / 儲存改用 `workspaceState`；session 清單與 active id 改用 `workspaceState`（`extension.ts`）；移除 `chatHistories` 的 `globalState` 備援。種子規則：`undefined` = 從未初始化才種入，`''` = 使用者已清除、不再種回
- [x] **清除功能**：新指令 `amiAiClaw.clearMemory`（「AmiClaw: 清除目前工作區的記憶」）→ QuickPick（僅此工作區 / 另含舊版全域記憶）→ 強制確認 → 刪除記憶資料夾內的 `.md`（`MEMORY.md`、主題記憶、session 筆記）、清空 `_ltmCache` 與 `workspaceState`，並重新整理 webview。不動 `task-history.json`、`.amiclaw/RULES.md`。新增 `memdir.clearMemoryFiles()`、`OllamaChatPanel.clearMemory()`；記憶視窗的「🗑 清除」鈕改走此指令（先前只清文字框、不刪檔案）
- 行為變化需留意：(1) 升級後側邊欄 session 清單會從空白開始（舊清單在全域；對話內容本身原本就依工作區存，不受影響）；(2) 舊的全域長期記憶不再被讀取，也**不會自動刪除**（可能含手寫筆記），需在清除指令選第二項才會清掉
- 第四輪尚未處理：`usageStats`、`auditLog` 仍在 `globalState`（跨工作區累計，是否要分開待決定）；沒有工作區時記憶落在 `~/.amiclaw/global/memory`，清除指令會清那個資料夾；清除功能沒有單元測試（`memdir` 依賴 `vscode`，需另行 mock）。

---

## 總覽：為什麼 claw 會失憶（根因摘要）

失憶不是單一 bug，而是 **5 條斷點疊加**：

1. **Agent 模式每輪都從空白開始**：`agentSend → handleCoordinator` 每次重建 `[system, user]`，沒帶歷史、記憶、筆記。
2. **`num_ctx` 從未送給 Ollama**：Ollama 用伺服器預設值（常為 2K–8K）默默截斷 prompt；而壓縮門檻卻以模型最大值（如 131072）的 45% 計算，永遠在截斷之後才觸發。
3. **壓縮 / 重試會刪錯東西**：重試邏輯 `pop()` 刪掉使用者原始需求；二次壓縮丟掉第一次的摘要；`microcompact` 清掉最新的工具結果。
4. **持久化會丟 system prompt**：存檔 `slice(-60)` 先於過濾；還原後因 `length !== 0` 不再重建 system prompt。
5. **長期記憶寫了讀不回**：中文 slug / 分詞失效、Agent 模式不注入記憶本體、consolidate 覆寫索引、session 筆記跨對話污染。

修復順序：**先止血（P0 安全 + 資料遺失）→ 修失憶主線（P1）→ 修功能性 bug（P2）→ 清理與補測試（P3）**。

---

## P0 — 立即處理（安全漏洞 / 會毀資料）

### P0-1 ✅ 重試時 `pop()` 刪掉使用者需求（同時是失憶主因）
- 位置：`chat/AgentExecutor.ts` ~1246、~1266（assistant 訊息要到 ~1272 才 push）。
- 現象：拒絕偵測 / 選項確認觸發時，`pop()` 刪的是最後一則真實訊息（step 0 = 使用者 prompt；之後 = tool result）。提醒訊息又沒重述任務。
- 修法：移除兩處 `pop()`（或先 push 再 pop）；提醒訊息帶入原任務文字；截斷續寫（~1235）同樣要先 push 被截斷的 assistant 文字。
- 附帶：`RefusalDetector.ts:220-224` 用 `includes` 無字界，`should include` 會命中 `should i`，加 word boundary 並提高誤判門檻。

### P0-2 命令注入（無需核准即可執行任意指令，且破壞 Ask 模式唯讀保證）
- [ ] `tools/providers/GitProvider.ts:36-47`（✅ 已確認字串拼接 `exec`）：`git_diff` / `git_log` 的 `file` 直接拼進 shell。改 `execFile('git', ['diff','--',file])`；`git_commit`（63-69）同理改 argv，不要靠跳脫 `"`。
- [ ] `tools/providers/VscodeProvider.ts:102-104`：`run_command` 可執行任意 VS Code 指令（如 `terminal.sendSequence`）。加指令白名單 + `requestPermission`。
- [ ] `tools/providers/ComputerUseProvider.ts:74-91`：`computer_screenshot` 把 `save_path` / `region` 插進 Python 原始碼。改以 argv/JSON 傳值，並要求核准；`computer_clipboard_read` 也需核准。
- [ ] `tools/providers/AtlassianProvider.ts:203-229`：`jira_attachment_download` 把 Jira token 送到任意 URL；zip 檔名進 PowerShell 字串。限制 host 為設定的 Jira、改 `execFile` + 引數陣列、清理檔名。
- [ ] `tools/providers/DevToolsProvider.ts:43-44,61,78`：`lint_fix` / `run_tests` / `generate_docs` 的 `path`/`filter`/`output` 拼 shell；核准視窗也未顯示真實指令。改 argv 並顯示實際指令。
- [ ] `tools/SandboxManager.ts:95`：`execSync` `tsc` 檔名拼接，且阻塞 extension host。

### P0-3 AutoPilot 形同虛設
- 位置：`autopilot/AutoPilotPolicy.ts:63-97,140-147`；`tools/ToolPolicies.ts:169-175`。
- 問題：`shadowRuleCheck` 只回 `allow/ask`，LLM classifier 到不了；`run_command`、`run_python`、`git_commit`、POST、`whatsapp_send`、`jenkins_build` 全自動放行；`delete/rename/copy_file` 沒傳 `path`；工作區判斷 `startsWith(ws)` 無分隔符（`/ws/proj-evil` 算區內）。
- 修法：預設 deny-by-default；補 `path` 傳遞；用 `path.relative` 判斷區內；classifier 接上；`ToolPolicies` 的單一 `_pendingPermission` 改為佇列（併發請求會覆蓋、promise 永不 resolve）。
- 同批：`todo_write` / `memory_write` / `create_dir` 任意 `path` 免核准（`FileSystemProvider.ts:441-490`）；`delete_file` 缺 `path` 會解析成工作區根目錄；`run_python` 僅 regex 命中才核准（`ProcessProvider.ts:107,113`）；`jira_log_time` 免核准；`db_query` 寫入偵測漏 `REPLACE/VACUUM/PRAGMA/WITH…DELETE`。

### P0-4 WhatsApp 白名單順序錯誤
- 位置：`integrations/WhatsAppManager.ts:319-327`。`/module`、`/model` 在白名單檢查**之前**執行，任何聯絡人都能改全域 `waAgentModel`。把白名單移到最前。
- ❓ 同檔：agent 回覆送到自己的 JID 若被 Baileys 回送為 `fromMe`，可能自觸發無限迴圈。`notifyOwner` / `send` 也要登記到 `_daemonSentTexts`，或以 `[AmiClaw]` 前綴過濾。

### P0-5 資料遺失：consolidate 無條件清空對話
- 位置：`ollama-chat.ts:1603-1638`（`handleMemoryConsolidate`）。只有存 LTM 受 `if (newLtm)` 保護，清歷史與 `clearSessionMessages` 無條件執行；模型回空字串 = 整個 session 消失。
- 修法：僅在 `newLtm` 非空且寫入成功後才清；同時避免覆寫 `MEMORY.md` 索引（見 P1-7）。

### P0-6 ✅ API 金鑰與個人資料已進 git
- [ ] `.vscode/settings.json` 被 git 追蹤，內含 `amiAiClaw.openaiCompatApiKey`（已確認存在，且該檔有 10 次 commit 歷史，remote 為 GitHub）。**先到該服務重發金鑰（舊的視為已外洩）**，再：從 repo 移出（`git rm --cached`）、加入 `.gitignore`、改放 SecretStorage 或使用者層級設定；必要時用 `git filter-repo` 清歷史（force-push 前先與你確認）。另外 repo 已改名遷移，檢查舊 remote 是否也有副本。
- [ ] `package.json:375` `waAgentAllowedSenders` 預設值是真實手機號（已確認），會隨套件發佈。預設改 `[]`，且**空白名單必須拒絕**而非放行（`WhatsAppManager.ts:329` 目前空名單全放行，而 WA 觸發的 Agent 自動核准 read/write/run）。
- [ ] `waDaemon.ts:384`：任何來訊（含陌生人、群組、`status@broadcast`）都會成為 `_lastActiveSendJid`，`notifyOwner`（心跳、Agent 進度、完成通知）會把任務內容送給最後傳訊的人。只對白名單或自己的 JID 更新。
- [ ] `.vscodeignore` 缺漏：現有 `dist/amiclaw.vsix` 為 52MB / 4008 檔，含 `.venv/`、`.amiclaw/outputs/*`、`.amiclaw/todo-queue.json`、`_explore_summary.txt`、`archive/`、`docs/`、`__pycache__`。補排除：`.venv/** .amiclaw/** archive/** docs/** memory/** scripts/** _explore* __pycache__/** .vscode/** .github/**`；並檢查現有 vsix 是否已公開發佈過。
- [ ] `docker-compose.yml`：`ollama` 服務 `11434:11434` 綁 0.0.0.0 且無認證 → 改 `127.0.0.1:11434:11434`。`builder`/`npm` 服務 bind-mount 整個 repo 並在容器內 `npm install`，會把 Linux 原生模組寫進 Windows 的 `node_modules`（❓ 很可能是 `knip`/`oxc-parser` win32 缺失的原因）。
- [ ] `tools/decode_atlascode.py` 硬編 credentialId 並印出解密後的 Jira token → 移出 repo / 改讀環境變數。`ToolAuditLog` 的 `argsSnippet` 取 args 前 120 字，會把 `whatsapp_save_credentials` 的 access_token 存進 globalState → 對敏感欄位遮罩。
- [ ] 設定 scope（`autoPilotEnabled`、`agentAutoApproveWrite`、`urls`、`openaiUrls`）未限制，clone 來的 repo 的 `.vscode/settings.json` 可開啟自動核准或改寫模型 URL → `scope: "machine-overridable"` 並宣告 `capabilities.untrustedWorkspaces`（Restricted Mode 是否已擋 ❓ 未驗證）。

---

## P1 — 失憶症主線修復

### P1-1 Agent 模式沒有對話歷史
- 位置：`chat/AgentExecutor.ts:338-355`；`ollama-chat.ts:697`；`WebviewRenderer.ts:1770`。
- 修法（二擇一）：(a) `agentSend` 改走 `handleAgent`（有 `_agentMessages`、system prompt、記憶、筆記）；(b) coordinator 以 `buildAgentSystemPrompt` + 最近 N 輪 `_agentMessages` 起始，並把 coordinator/worker 結果寫回。**建議 (a)**，減少兩套路徑分歧。
- 驗收：Agent 模式連問兩輪「剛才我說什麼」能答對；Ask 模式看得到 Agent 輪次。

### P1-2 ✅ `num_ctx` 從未送出，且門檻以模型最大 context 計算
- 位置：`providers/OllamaApiClient.ts`（254、295、375、445、522 的 chat/generate 請求皆無 `options`；135 行只讀不送）；`AgentExecutor.ts:1799,853`；`QueryEngine.ts:1097`；`_postContextPercent`。
- 修法：
  1. 新增設定 `amiAiClaw.numCtx`（預設 16384–32768），所有 Ollama 呼叫帶 `options:{num_ctx}`。
  2. 一切門檻（壓縮、`_smallCtx`、UI 百分比）改用 `min(modelMax, numCtx)`。
  3. `_modelContextLength` 隨切換模型即時更新。
- 驗收：用 `ollama ps` 確認載入的 context 長度 = 設定值；長對話時壓縮在截斷前觸發。

### P1-3 壓縮丟失摘要與最新內容
- 位置：`AgentExecutor.ts:1863-1993`；`QueryEngine.ts:1153`。
- 問題：`toSummarize` 排除舊摘要但重建陣列只含新摘要 → 第二次壓縮遺失第一次之前所有內容；輸入逐則截 600 字再 `.slice(0,12000)` 保留最舊丟最新；Ask 模式每次把舊摘要也截到 800 字；`dropFallback` 先砍最舊（含摘要與首個任務）。
- 修法：舊摘要不截斷並併入新摘要；截斷保留尾端；`dropFallback` 豁免摘要與首則任務。
- 建議：`context/HistoryCompactor.ts`（`compactHistory`）、`MicroCompactor.ts`、`TokenBudgetManager` 的閾值邏輯目前是**死碼**，評估直接接上取代 Agent/Ask 內兩份手寫版本。

### P1-4 持久化丟 system prompt 與工具資料
- 位置：`ollama-chat.ts:257-259`（`persistAgentMessages`）、`:855`、`:1484`（`dispose`）、`:701,904`；`extension.ts` `deactivate()`。
- 修法：先過濾再 `slice`；永遠保留 `messages[0]` system；保留 tool_calls/tool 配對；還原時若 `messages[0].role !== 'system'` 重建；`dispose()` / `deactivate()` flush 500ms、2s debounce。
- 驗收：重載視窗後 Agent 仍遵守規則並看得到記憶/筆記。

### P1-5 模式切換清空歷史、兩套歷史互不相通
- 位置：`team/TeamManager.ts` 320、489、908、1005、1136、1166、1481、1589（`_agentMessages = []`）；`AgentExecutor.ts:1190`（工具預覽被當成假 assistant 訊息寫入 `chatHistory`）。
- 修法：Team/Compare 改用獨立 scratch 陣列，不碰 session 主歷史；統一單一 per-session transcript（Ask/Agent 共用）。

### P1-6 `_microcompact` 清掉最新工具結果
- 位置：`AgentExecutor.ts:1744-1780`。Ollama tool call 無 `id`，key 退回工具名，`clearSet` 含工具名 → 該工具**所有**結果（含最新 5 筆）被清。以 index 或自行產生 id 追蹤；清除改為可恢復（保留摘要或路徑，避免反覆重讀檔）。

### P1-7 長期記憶寫入/讀取斷裂
- [ ] `findRelevantMemories.ts:13` 以 `/\W+/` 分詞，中文變 0 個 token → 中文查詢永遠不命中。改 Unicode 分詞（`\p{L}\p{N}` / bigram）。
- [ ] `extractMemories.ts:227` `sanitizeSlug` 用 `\w`，中文標題 slug 為空 → 記憶被靜默跳過（179-180）。改 Unicode-safe 或 hash 後綴。
- [ ] `updateMemoryIndex`（270-273）超過 200 行從頭砍 → 丟最新。改砍最舊。
- [ ] `extractMemories.ts:138` 來源 `slice(0,20000)` 取最舊 → 取最新。
- [ ] `executeExtractMemories` 只有手動 consolidate 一個呼叫點（`ollama-chat.ts:1634`），並非「每輪結束」；決定是否補自動觸發（`autoMemoryEnabled` 設定目前未使用，見 P3-3）。
- [ ] Agent 模式不注入記憶本體（只有索引/LTM 文字），`findRelevantMemories` 只在 Ask 模式呼叫（`QueryEngine.ts:492`）。Agent 也要接。
- [ ] `handleMemoryConsolidate`（1565-1640）覆寫 `MEMORY.md` 與 globalState LTM，破壞 `[title](file.md)` 索引；且只吃前 500 字 × 500 則、用預設 context。分離「索引」與「LTM 文字」。
- [ ] 啟動優先讀檔案 LTM（`ollama-chat.ts:573-576`），一旦 `MEMORY.md` 存在，使用者手動筆記（globalState）永遠不注入。改為合併。
- [ ] `QueryEngine.ts:284` sticky prompt cache key 只用 LTM/rules 長度 → 同長度編輯命中舊快取 2 分鐘。改 hash。

### P1-8 Session 筆記互相覆蓋、跨對話污染
- 位置：`AgentExecutor.ts:1152,1496-1504,907-929`；`services/SessionNotes.ts:23-66`；`TaskHistory.ts:70`；`paths.ts:18-35`。
- 問題：兩個寫入者（每 5 次 tool call 的 `buildSessionNotes` 與 `_updateSessionMemoryWithLLM`）互相覆寫；佇列滿丟最舊；筆記是 per-workspace 非 per-session，新對話被灌入舊任務並提示「請據此繼續未完成工作」；`clearSessionNotes` 從未被呼叫；記憶目錄依 `activeTextEditor`，multi-root 會隨焦點檔案漂移；寫入失敗被吞掉。
- 修法：合併式寫入（單一 writer 或加鎖）；key 加 sessionId；新對話提示改為「可能相關的前次筆記」；目錄固定為 workspace folder；失敗要 log。
- 另：`_carryover`（`AgentExecutor.ts:125`）為全域單例，改 per-session。

### P1-9 Token 估算失準
- 位置：`ProviderUtils.ts:23-30`（`estimateTokens`）；`AgentExecutor.ts:1805`；`truncateToTokenLimit`。
- 問題：ASCII 0.25 token/字元（程式碼/JSON 實際約 1/3）；CJK 算 1（實際約 1.5–2）→ 低估 30–100%；不含 tool schema；`truncateToTokenLimit` 以字元數當 token 數。
- 修法：ASCII `ceil(len/3)`、CJK ≈1.5；加入 tool JSON 大小；優先使用 Ollama 回傳的 `prompt_eval_count` 校正。

### P1-10 `/compact` 只保留最後 10 則（`ollama-chat.ts:878`）
- 改為呼叫真正的摘要壓縮，不要硬截。

---

## P2 — 功能性 Bug

### 工具層
- [ ] ✅ `tools/handlers/FileSystemHandler.ts:73`：`copy_file` 驗證要 `from/to`，schema 與 provider 用 `src/dest` → 此工具永遠失敗。另 `:60` `!args.content` 拒絕寫空檔。
- [ ] `tools/handlers/ExecutionHandler.ts:68`：`bg_task_*` 驗證 `taskId`，schema 用 `task_id`。
- [ ] `tools/handlers/DevOpsHandler.ts:48,66`：`jira_fetch/open` 要 `key`（schema `issue_key`）；`jira_transition` 要 `transition`（schema 無）；`jira_create` 要 `summary`（schema 標為選填）。
  - 建議：從 `ToolRegistry` schema 自動產生驗證，消除兩份定義漂移；並把 handler `classify()` 結果真正納入核准流程（目前只 log 不強制，是 P0-3 的根因之一）。
- [ ] ✅ `tools/providers/NetworkProvider.ts:154-169`：`return new Promise` 在 `try…finally{unlinkSync}` 內，finally 同步先刪暫存檔 → 非 Docker 的 `browser_navigate/screenshot/script` 全失敗。改為 `await` 在 try 內（`ProcessProvider.ts:121-136` 是正確範例）。
- [ ] `ProcessProvider.ts:70-72`：`run_terminal` 先 `sendText` 再 `exec` → 指令執行兩次；`run_command`（92-93）timeout/maxBuffer 後又 `_spawnTask` 重跑一次。
- [ ] `ProcessProvider.ts:128`（及 Network/DevTools/ComputerUse）：Python 回退邏輯靠 `ENOENT`，但 `exec` 經 shell，缺 `py` 時是 exit code 1 → 沒有 `py` launcher 的 Windows 全部 Python 工具失敗。
- [ ] `FileSystemProvider.ts:330`：`replace_in_file` 用字串 `replace`，`newStr` 的 `$&`、`$$` 會被解讀 → 改用 replacer function。
- [ ] `FileSystemProvider.ts:519`：`diff_files` 對整檔跑 O(m·n) LCS，可使 extension host 當掉 → 加 4000 行 guard。
- [ ] `FileSystemProvider.ts:544`：`list_dir` 30 秒快取只在 `delete_file` 失效，寫入/改名/建目錄後列表過期。
- [ ] `tools/ToolExecutor.ts:180-212`：Compare guard 未正規化 `..`（`own/../other/x` 可繞過），且忽略 shell 指令、`cwd`、`include`、`file`。
- [ ] `ToolExecutor.ts:438`：`resolvePathWithPriority` 用 `endsWith`/basename 比對，`a.ts` 命中 `data.ts`。
- [ ] `ToolPolicies.ts:146`：write/delete 規則在無 `diff` 時 `matchValue=''`，deny-glob 永不匹配。`:210` WhatsApp 模式除 delete 外全自動放行含 shell。
- [ ] `SandboxManager.ts`：`rollback()` 的 2 秒 timer 會把新建 shadow 設回 idle（47-55,151-159）；commit 後 3 秒 `_cleanup` 刪掉新 shadow（147）；`mapToShadow`/commit 未擋 `..`（57-62,203）；`PATH_KEYS` 缺 `include`（15）；`existsSync(orig)` 用相對路徑導致 copy-on-write 失效（180）。
- [ ] `NetworkProvider`：`fetch_url`/GET 無核准、無 SSRF 防護（localhost、metadata endpoint）。
- [ ] `lsp_rename_symbol` 忽略 `applyEdit` 結果；`Jenkins _status` 未編碼 `build_number`；`AtlassianProvider._jiraRequest` 以字串串接 Buffer（UTF-8 截斷）；`_getJiraAuth` 以 `execSync` 阻塞至 12 秒、失敗時呼叫兩次。

### Agent 迴圈
- [ ] 🔴 Explorer（唯讀）Worker 未真正限制：`AgentExecutor.ts:578-585,696` `search_tools` 會把寫入/執行工具加進 explorer；`executeTool` 前不檢查名稱是否在 active set（幻覺工具名也會執行）。執行時檢查白名單。
- [ ] `AgentExecutor.ts:261-277,768-969`：`try/finally` 之前的 await（`preloadOpenAiCompatModel`、`ensureModelReady`、`ollamaGetContextLength`、`getSessionNotes`、`expandFileMentions`）若丟例外，`_agentRunning` 永遠 true，後續任務全部排隊不執行。把 `_agentRunning=true` 與 try 對齊。
- [ ] `AgentExecutor.ts:1369-1380`：有未完成 `manage_todo` 就強制續跑，無計數上限、`step<1e9`，過期 todo 會燒 token 到使用者取消。加上限與「無進展」偵測。
- [ ] `AgentExecutor.ts:702-706`：每個 tool result 後插 user 訊息，多 tool call 時順序變 assistant/tool/user/tool，OpenAI/Copilot 會拒。
- [ ] `AgentExecutor.ts:397-457`：Coordinator 遇未知工具名不回 tool 訊息；`:399,555,1108`、`QueryEngine.ts:809`：`JSON.parse(fn.arguments)` 無保護 → 一個壞呼叫中斷整輪並留下孤兒 `tool_calls`。
- [ ] `AgentExecutor.ts:1106-1197`：按 Stop 後剩餘 tool call 仍執行。`:535-542` Worker timeout 不取消模型呼叫；`:710` 步數耗盡/被取消仍回報 `completed`；`:1049` 重試 regex 會匹配含 "token"/"limit" 的認證錯誤；`:1063,1320` 100 秒 sleep 擋住 Stop。
- [ ] `AgentExecutor.ts:667-677` + `WorkflowEngine.ts:163-164`：step 失敗仍 `currentStep=max(cur,idx+1)`；最後一步失敗 → `allDone=true` 把 `paused` 覆蓋成 `completed`；`step_index=999` 直接完成整個 run，Resume 會跳過失敗步驟。
- [ ] `AgentExecutor.ts:965,1425`：`_waLastFinalText` 從未賦值 → WhatsApp 自動回覆是死碼。
- [ ] `QueryEngine.ts:734-841`：Ask 模式 6 步全是 tool call 時回傳空字串。
- [ ] ✅ `QueryEngine.ts:1028-1058`（`ensureModelReady`，HEAD 新增）：會卸載該伺服器上**所有**其他佔用 VRAM 的模型，且每次最多等 90 秒；共用/遠端 Ollama 或 Team/Compare 平行模型會被殺。只卸載本擴充自己載入的模型。
- [ ] `autoSummarizeHistory` 在 session 切換後仍寫 `_agentMessagesBySession[activeSessionId]`（1884,1994）；`autoSummarizeThreshold=0` 會除以 0。

### Provider / 通訊
- [ ] ✅ `providers/OllamaApiClient.ts:334`：`finalToolCalls = msgFrag.tool_calls` 覆蓋而非累加 → 多 chunk 的 tool call 只剩最後一個。改 `push(...)`。
- [ ] `OllamaApiClient.ts:435-586`（`ollamaGenerateStream`/`ollamaChatStream`）：無 `res.on('error'/'close')`、無 `setTimeout` → 連線中斷 promise 永遠 pending，Team/Debate/consolidate 卡死、UI 停在執行中（`ollamaGenerate`、`ollamaPullModel`、`ollamaChatCall` 同問題）。以 `ollamaChatCallStream` 為範本修。
- [ ] `OllamaApiClient.ts:656-670`：`probeOpenAi` 不帶 `Authorization`，需 API key 的伺服器被誤判斷線；timeout 路徑會呼叫兩次。
- [ ] `OpenAICompatClient.ts:206-226`：串流中的 `{error:...}` 資料行被忽略 → 回傳空內容；`:251` 被截斷的 tool args 靜默變 `{}` 後以空參數執行；`_tagBuf` 結尾未 flush。
- [ ] `OpenAICompatClient.ts:358-410`：Copilot 的 `CancellationTokenSource` 為區域變數且從未 cancel → Stop 無法中止；`:381` `JSON.parse(tc.function.arguments)` 可丟例外。
- [ ] `debate/DebateEngine.ts:135-148`、`team/TeamCallModel.ts:84`：只分支 `copilot`，`openai::` 模型被送到 Ollama `/api/chat` 失敗（選單卻會列出）。Copilot 查找用 `family`、`copilotStreamText` 用 `id` ❓ 可能不一致。
- [ ] `DebateEngine.ts:254-302,176-211`：錯誤被吞、迴圈繼續（無限輪 + 伺服器掛掉 = 空轉洗 `[錯誤]`）；歷史無上限；Stop 無法中止進行中的串流。
- [ ] `TeamManager.ts:1121-1155`（`_handleTeamClone`）：`capturePost` 蓋掉 `patchedPost`，只收 `teamResponseChunk`（agent 不會發）→ `stageOutput` 永遠空，後續角色拿到空的「上一階段輸出」。
- [ ] `TeamManager.ts:332`：`ollamaGenerateStreamWithRetry` 10×60s 重試不檢查 `_teamCancel`，Stop 最久 10 分鐘才生效。Copilot orchestrator 的缺依賴任務被靜默丟棄（Ollama 路徑會回報）。

### WhatsApp
- [ ] `WhatsAppManager` 無 `dispose()`、不關 `_ipcSocket`；`OllamaChatPanel.dispose()`（`ollama-chat.ts:1484-1498`）不處理 `_wa`/執行中 agent/persist timers。舊 socket 仍是 daemon 的 primary（`waDaemon.ts:112,122`）→ 面板重建後 WhatsApp 觸發失效，直到重載 VS Code。
- [ ] `WhatsAppManager.ts:115-133` `_ensureIpc` 無 in-flight 去重，併發呼叫開兩條 socket，訊息被處理兩次。
- [ ] `waDaemon.ts:351`：close code 非 515/440（如 408/503 網路中斷）不重連；`waIpc.ts:67` `NdjsonReader.feed` 逐 chunk `toString('utf8')`，跨 chunk 的多位元組字元損毀 → 用 `StringDecoder`。

### 面板 / 設定
- [ ] `/workflow` 指令是死的：webview 送 `'workflow list|save|run'`，host `switch` 只比對 `'workflow'`（`ollama-chat.ts:886-889`），`parts` 恆為空。
- [ ] `ollama-chat.ts:709,714,736,744`：`autoApproveWrite/autoPilot/contextDepth/updateShadowKeywords` 寫 `ConfigurationTarget.Workspace`，無開啟資料夾時丟例外；比照 `thinkLevel` 加 Global fallback + try/catch。
- [ ] `ollama-chat.ts:1099,1122`（`editMessage`/`forkSession`）：對 history Proxy `slice()` 得到純陣列，之後 push 不再標 dirty/不持久化；`histCut` 預設 0，錯誤 `userIdx` 會清空整段歷史。
- [ ] `ollama-chat.ts:589,203`：`wrapAllHistories` 從未被呼叫，載入的對話是純陣列，`_chatHistory` 指向過期 `default` 陣列直到第一次 `switchChatSession`。
- [ ] `ollama-chat.ts:593` 每次面板建構都跳 info toast；`teamSend`/`debateSend` 的 `.catch(()=>{})` 吞錯並讓 UI 停在執行中。
- [ ] Webview：`WebviewRenderer.ts:1217,1431` 以 `innerHTML = snapshot` 還原 → 還原後的訊息按鈕（Fork/Edit/Summarize/Apply/Copy/摺疊）監聽器全失效（部分驗證，需實測）；`renderAgentTodos` 會丟掉 `parentId` 不存在/自指/循環的 todo（仍計入完成數）；第二個 `askUserRequest` 覆蓋 `_currentAskUserId` 而未取消第一個；`getNonce()` 用 `Math.random`（改 `crypto`）。XSS 審查（`renderInline`/`renderTextBlock`/`highlightCode`/`makeCodeBlock`）未發現可利用點。

---

## P3 — 清理與工程衛生

- [ ] **工具鏈**：`npx` 不在 PATH；`knip` 因缺 `oxc-parser` win32-x64 原生模組無法執行 → 重裝 `node_modules`，讓 `npm run check:unused` 可用。`tsc --noEmit` 目前**零錯誤**（基準）。
- [ ] **死碼**：`HistoryCompactor.compactHistory`、`MicroCompactor`、`TokenBudgetManager` 閾值（見 P1-3）；`_waLastFinalText`；`wrapAllHistories`。接上或刪除。
- [ ] **設定漂移**：
  - 宣告但未使用：`deepAnalysisMaxKb`（contextDepth 說明宣稱它保護 `full` 模式，實際無效）、`autoMemoryEnabled`、`waWhisperModel/BaseUrl/ApiKey`。
  - 使用但未宣告：`autoPilotClassifierModel`（`ollama-chat.ts:414`）、`url`/`ollamaUrls`（`:847`，`/doctor` 顯示錯誤 URL）、`whatsappAccessToken/PhoneNumberId/ApiVersion`；指令 `amiAiClaw.showMemoryPath` 已註冊未宣告。
  - `thinkingLevel: max`：package.json / host / UI 一致（最近 commit 沒問題），僅 gpt-oss 收到字串等級，其他送 `think:true`。
- [ ] `WorkflowEngine.sanitizeName` 非 CJK 名稱全變 `_` 會碰撞；`loadRun/cancelRun` 以 LLM 給的 `run_id` 組路徑（路徑穿越，需限制為 `[A-Za-z0-9_-]`）。
- [ ] `expandFileMentions` 接受絕對路徑與 `..`（若 WhatsApp 提示不受信則為風險 ❓）；`DockerHelpers` timeout 只殺 docker client ❓；Ask 模式 `search_regex/grep_file/read_file_smart` ReDoS ❓。
- [ ] 已知髒資料：`task_history.json`、`.amiclaw/` 為執行期/測試產物，確認是否加入 `.gitignore`。
- [ ] **補測試**（目前 `npm test` 只涵蓋 `WebviewRenderer.test.js` 與 `TaskHistory.test.js`）：見下方驗證清單。

---

## 補審新增（第二輪）

> 標 ✅ 者我已對照原始碼；其餘為 review agent 讀碼結果，未重現。

### R2-A 會直接造成「功能壞掉 / 狀態損毀」的 bug（建議併入階段 A/D）
- [ ] ✅ **`WebviewRenderer.ts` 樣板字串吃掉 regex 反斜線**：第 1489、1490、1659、3828、3904 行只寫單反斜線（檔內其他 regex 都是 `\\s`）。後果：聊天標題永遠不會自動產生（`/^聊天\s*\d+$/` 變 `s*d+`）、標題/userText 的字母 `s` 被換成空白、Jira chip 不出現、LTM `#標籤` 解析失敗、新增條目 tag 把 `s` 換成 `_`（「settings」→「_etting_」）。修法：改 `\\s \\d \\b \\S`；測試加掃描 `(?<!\\)\\[sdwbSDWB]` 並用 `new Function` 做語法檢查（現有測試只查 `\n`/`\r`）。
- [ ] **執行中切換 session 會污染另一個 session**：`AgentExecutor.ts:1104,1167,1272` 對 `this._agentMessages` push，但 `switchSession()`（:713）會換掉該欄位；webview 不擋切換（`WebviewRenderer.ts:1458`）。A 的後續 assistant/tool/nudge 訊息落入 B，A 留下孤兒 `tool_calls`。排隊任務（:168-183）也沒存 sessionId。修法：`handleAgent` 開頭捕獲 `msgs`/`sessionId`/`chatHistory`；queue 存 sessionId。Team 也有同樣問題（`ollama-chat.ts:438,529` 與 `TeamManager.ts` 多處於呼叫當下才讀 active session）；webview 串流事件未帶 sessionId。
- [ ] **刪除/改名/標籤/匯出格式按鈕失效**：`WebviewRenderer.ts:1515,1548,1555,1592,3867` 用 `confirm`/`prompt`，webview 沙箱無 `allow-modals`（檔內 :3646 註解自己也說不支援；執行期 ❓ 未實測）。改為內嵌確認/輸入 UI 或交給 host 用 `showInputBox`/`showWarningMessage`。
- [ ] **Stop 按鈕沒接完整**：`:1901` 只送 `agentStop`/`teamStop`，`debateStop`（host :938）無人送，辯論會跑完全部輪數；`agentStop` 不設 `_autoCancel`，自主模式下一 tick 2.5 秒後又開始；`stopAuto` 不取消進行中的 tick。另外所有模型呼叫都不支援 abort signal（`_abortController.signal` 只傳到 `executeTool`）→ Stop 要等當前生成結束，且那一輪的 tool call 還會執行。
- [ ] **刪除/清空/fork/import 不會存檔**：`persistChatHistories` 在 `_chatDirty=false` 時直接 return，而 `deleteSession`（:962）、`clearHistory`（:954）、fork（:1122）、import（:1027）都繞過 Proxy 的 `set`，沒設 flag；`clearHistory`/`deleteSession` 也沒呼叫 `scheduleAgentPersist`。重載後被刪/清掉的 session 復活、fork/import 的消失。
- [ ] **`ToDoManager` / `AmiClawToClaudeToDo.md` 管線整個沒接上**（兩組 agent 獨立得出同結論）：`ToDoIntegration.startTask`、`enterTodoMode`、`onTodoComplete` 無人呼叫；`executeTask`（:255）等 `updateTaskProgress`，5 分鐘 timeout × 3 次 → FAILED；`waitForTaskCompletion`（:312）覆蓋單一槽 `_onTaskStatusChanged`，`extension.ts:102` 的 `AmiClawTodoLog.md` 寫入在第一個任務後失效；`processTodoFile`（:187）無內容去重；`amiAiClaw.runTodoFile` 實際無作用；`clearWorkspaceData` 刪掉 `.amiclaw/` 後 `saveQueue` 的 `writeFileSync` 無 `mkdir`，之後靜默失敗。修法：注入 callback 把 task 送進 `handleAgent`；listener 改陣列/EventEmitter；prompt hash 去重；寫檔前 `mkdir -p`。（若此功能已棄用，改為整個移除。）
- [ ] **Think 計時器洩漏**：`AgentExecutor.ts:987-1091` 的 `setInterval` 只在 :1091 清；JSON retry `continue`（:1069）、`throw`（:1086）、「不支援 tools」`break`（:1047）、100 秒 sleep 中 Stop 都跳過清除 → 每 15 秒永遠貼「LLM 思考中… N 秒」。放進 `finally`。Webview 端同類：`:2504,2686,2808,3356` 的計時器只檢查 `open`，不檢查節點是否還在 DOM。
- [ ] **Nudge 文字逐層巢狀、原任務消失**：`AgentExecutor.ts:1199-1202` 以「最近一則 user 訊息」（上一個 nudge）為底，約 14 步後原任務文字沒了；:1172 `.find(role==='user')` 取到整個 session 的第一則而非當前任務；每批 tool 後都追加「工具已完成」user 訊息且永不壓縮。修法：區域變數保存當前任務，只對真實使用者 prompt 用 `findLast`。（與 P0-1 同屬任務遺失，一併處理。）
- [ ] **ShadowSupervisor 解析失敗等 200 秒並自我停用**：`:1628-1640` JSON 解析失敗回 null，:1317-1323 sleep 100 秒兩次後設 `SHADOW_MAX`；輸出含 inline `<think>` 的模型每次都中。去掉 think 標籤、擷取第一個 `{...}`，僅對 timeout/錯誤重試。
- [ ] `ollama-chat.ts:1099,1122` 的 `_userMsgCount` 只在 fork 時重算（`WebviewRenderer.ts:846,1333,2413`）→ 切 session/新增/清除/還原後 `userIdx` 錯，`editMessage` 找不到 → `histCut=0` 清空整段 host 歷史而 DOM 仍顯示。編輯後一律走 Ask 的 `handleSend`（Agent 模式不重跑 agent），且 `:2414` 沒 `setRunningState(true)`（無 Stop 鈕）。
- [ ] Ask 模式出錯時「等待回應 (Ns)」佔位符與呼吸燈永遠留著（`QueryEngine.ts:519` 先 `streamStart`，:582 失敗只送 `error`；webview `error` handler `:1065` 沒清 placeholder/`setBreathState(false)`）。
- [ ] Jira chip 的 `agentSend` 沒帶 `sessionId`（`WebviewRenderer.ts:1677`）→ 落到 `'default'` session，可能復活已刪的 default；`agentSend` 也丟掉 `shadowModel` 與 `images`（:1774；`handleCoordinator` 不接收），Agent 模式的 shadow 選擇器與圖片附件形同無效。
- [ ] `AgentExecutor.ts:802-810,832-837` 提前 return 時沒 `setWaAgentMode(false)`、Heartbeat reset、`_processQueuedAgentTasks()` → 排隊任務卡住、WA 自動核准模式殘留。
- [ ] `AgentExecutor.ts:1417`：`_sessionToolCallCount` 為累計值，前 3 次 tool call 之後每一輪（含純聊天）都排一個背景記憶 LLM 呼叫，與下一個使用者請求搶資源（Copilot/OpenAI 會耗 premium request）。改為每 N 次或有新 tool call 才觸發。
- [ ] `QueryEngine.ts:1159-1176`：Copilot 的 Ask 摘要沒有分支 → `summary` 空、`ollamaGenerate('copilot::…')` 拋錯 → 每次達門檻都走 trim fallback 靜默砍半。`generateChatTitle`/`summarizeText` 同樣把 Copilot id 丟給 Ollama。
- [ ] `QueryEngine.ts:1046` `startsWith(newFamily)` 無 `:` 邊界（`llama3` 命中 `llama3.2`，VRAM 不釋放）；`ollamaListRunningModels` 在迴圈內無保護。

### R2-B 小上下文模型的壓縮「抖動」（併入 P1-2/P1-3 驗證）
- [ ] 靜態 Agent system prompt 估算約 4.8K token（算術已驗證，執行期 ❓）；門檻 = 視窗 × 45%：8K 視窗 3686、16K 視窗 7372 → 8K 時 system 本身就超標，16K 時對話只有約 2.5K 空間，每一步都走 `dropFallback`（歷史被砍到約 2 則）。修法：精簡靜態 prompt / 依視窗動態裁剪；門檻改「保留 system + 最少 N 輪」；`QueryEngine.ts:297-312` 補 `_smallCtx` 守衛。
- [ ] `TokenBudgetManager.ts:43-53` 的 13K/20K 緩衝是絕對值，視窗 ≤ ~17K（輸出 4K）時 `getAutoCompactThreshold` 為 0 → 每輪壓縮；而 P1-2 建議的 numCtx 16–32K 正好落在此區間，要改成比例或下限。

### R2-C 工具與 Provider 補充
- [ ] **AutoPilot 補充**：`safeAllowlist.ts:28` 把 `jira_attachment_download` 當唯讀安全工具；`AutoPilotPolicy.ts:79` 只檢查 `run_command`/`run_terminal`，`run_in_background` 不受 HIGH_RISK 檢查；`HIGH_RISK_CMD` 易繞過（`Remove-Item -Force -Recurse`、`rm -r -f`、`rd /s /q`、`| sh`）；`AutoPilotClassifier.ts:64` `renderTranscript` 保留最舊截掉最新，且未逸脫 `</transcript>`/`<block>`（工具輸出可注入）。
- [ ] `SearchProvider.ts`：`search_workspace` 只搜前 200 檔、`search_regex` 500、`agentic_file_search` 1000，超過靜默回「找不到」；`agentic_file_search` 用 `/\s+/` 斷詞，中文整句成一個 token → 必然 0 命中（與 P1-7 同類的中文問題）。
- [ ] `findRelevantMemories.ts:23` recency 加分：`daysSince<3` 時 score>0，2.5 天內改過的檔案不論有無命中都被注入；`listMemoryFiles` 把 `MEMORY.md`、`session-notes.md` 當記憶檔注入索引與過期筆記。
- [ ] `ToolAuditLog`：tool 回傳 `❌` 字串也記為成功（只有丟例外才標 error）。
- [ ] `BackgroundProvider.ts:149` `_kill` 立即 `stream.end()`，子行程仍寫 stdout → 未處理的 `ERR_STREAM_WRITE_AFTER_END`；close handler 把 `killed` 改成 `failed`；非 Windows 沒 `detached`，`kill(-pid)` 失敗只殺 sh；cmd 模式 spawn 未設 `windowsVerbatimArguments`（❓）。
- [ ] `LspProvider.ts:54` 對 `LocationLink`（`targetUri`）失敗（`_findReferences` 同；❓ TS 語言伺服器實際是否觸發）。
- [ ] `QueryEngine.ts:297-312`/`WorkspaceDigest.ts:158-165`：`contextDepth=full` 的 digest 要求呼叫 `read_workspace`，但 Ask 的 `READONLY_TOOL_NAMES`（:702）不含 → 被拒；`buildOutline`（:177-180）的「25% context」上限因呼叫端總傳 `maxTotalKb` 而失效，`truncated` 從未設為 true；`WorkspaceDigest.ts:57` 快取鍵缺 `modelContextLength` 與 workspace，60 秒內換模型/資料夾拿到舊 digest。
- [ ] Ask 模式 `askModeTools` 預設 true → `handleAskWithTools`（`QueryEngine.ts:694-725`）沒有 `images` 參數，圖片被丟（只有 fallback 路徑有）。
- [ ] `RefusalDetector.ts:185` whitelist 子字串（`example:`、`已成功`、`操作完成`）命中一個就整段豁免；`以下步驟`/`按照以下步驟` 重複計分，正常摘要可達 8 分被誤判。
- [ ] 模式提示與權限不一致：`QueryEngine.ts:713-719` 把 yolo 提示附加在唯讀 Ask prompt；權限模式只在第一輪計算（`AgentExecutor.ts:915`），中途切換 auto-approve/AutoPilot 後 system prompt 過期；`buildAgentSystemPrompt` 不吃 `amiAiClaw.systemPrompt`（Agent/Worker/Coordinator 忽略此設定，❓ 是否有意）；per-turn 提醒叫模型「不得詢問」但 prompt 又宣傳 `ask_user`；:933-943 中途插入的 `system` 提醒在嚴格 chat template（vLLM + Mistral/Gemma）可能被拒（❓）。
- [ ] `AgentExecutor.ts:1710` `_checkProactiveDone` 的 `任務.{0,4}完成` 命中「任務尚未完成」→ 自主模式誤判完成；:1228-1231 ThinkMonitor nudge 順序在被評論的 assistant 回答之前；拒絕/選項/截斷的 `continue` 路徑不送 `streamEnd`/`streamAbort`（❓）。
- [ ] `WorkflowEngine`：`workflow_run` 只在 `_runWorker` 處理（:614-635），回傳的 prompt（WorkflowEngine.ts:216）要求收件者用 `spawn_worker`/`coordinator_done`，Worker 沒有這些工具；`loadRun`/`cancelRun`/`saveRunStep` 的 `runId` 未驗證（限制為 `^run-[a-z0-9-]+$`）；`_saveRun` 取檔內 `run.runId`，非 run JSON 會寫成 `undefined.json` 或在 `stepResults.findIndex`（:161）TypeError，且 `_runWorker` 無 try/catch 導致 Coordinator 整輪失敗；失敗步驟重試成功後 `status` 仍為 `paused`；prompt 內 `step_index`（0-based）與步驟編號（1-based）並列易 off-by-one；無 workspace 時 Windows 的 `HOME` 為 undefined。

### R2-D Team / Debate / WhatsApp / 其他
- [ ] **Team 掃描無總量預算**：`TeamWorkspaceScanner.ts:75-102` 最多 2000 檔 × 15K 字元 ≈ 30M 字元分成數百個 ~80KB 批次，全部進每個 worker 歷史（單一批次就超過預設 Ollama context）；`teamscontext.md` 全文注入無上限，`TeamManager.ts:773,1577` 只增不減；先整檔讀入才檢查大小；`SKIP_EXT` 漏 `.bin .o .efi .rom .map .jar .pyc .fd`；不排除 `.env`/金鑰（會送給遠端 Copilot）、`.venv`、`.amiclaw`；`findFiles(…,2000)` 結果任意且未標示被截斷；多 root 時以 `wsFolders[0]` 為根，第二個 folder 的路徑變 `../b/x.ts`。修法：總量上限約 400KB、先 `stat` 跳過 >256KB、NUL 位元組偵測、teamscontext 只保留尾端、補排除清單並提示截斷。
- [ ] **Team 多伺服器設定**：`TeamManager.ts:437-440` 傳 `getWorkerModel(model)`（剝掉 `url||` 前綴）→ `ollamaCall` 的 `decodeOllamaModel` 退回 `urls[0]`，所有 worker 打第一台；`openai::` 模型在 discussion/agent/default 模式全被當 Ollama。改傳完整編碼 id。
- [ ] **Team 提示引用模型看不到的內容**：agent 模式第 2 輪（:836）說「根據上面討論…」但 prompt 沒有 `prevContext`；Copilot 成員無狀態；manager 模式閱讀階段（:1296,1315）的 `_mgrLightHist` 只有檔案清單 → 「閱讀以上原始碼」只會產生捏造的理解。其他：agent 模式忽略輪數設定固定跑 2 輪（:1407-1412,801）；`[APPROVED]` 用 `includes`，「not [APPROVED]」也命中（:1400,1459,1654）；督促輪 `round+100`（:718）顯示「第 101 輪」；failed 任務在 UI 顯示 ✅。
- [ ] **WhatsApp 啟動自動重連沒跑**：`createSilent` 是 no-op（`ollama-chat.ts:1356`），`tryAutoReconnect` 要等 sidebar 開過（:1259）才執行；`whatsapp_disconnect` 實為 `logout()` 並刪 auth（每次都要重掃 QR）。`HeartbeatService.dispose` 清空所有 subscribers（多面板互相影響）、`onTick` disposable 洩漏。
- [ ] **`autoPilotDenied`、`taskUpdate` 沒有 webview handler**（`ToolPolicies.ts:196`、`AgentExecutor.ts:404`）→ AutoPilot 拒絕工具時使用者看不到；`autoPaused` 是 host 從不送的死 handler。
- [ ] **模型選單覆寫使用者設定**：`WebviewRenderer.ts:3475` 原選項不在新清單時自動 `saveModel` 寫入 Global；Ollama 暫時斷線、清單只剩 Copilot 時，使用者設定被靜默改掉。只有使用者主動變更才寫。
- [ ] **快照策略**：`saveActiveSessionSnapshot` 只在切換/新增/清除/fork/consolidate/`beforeunload` 呼叫，回覆結束不存；啟動時 `:1565` 把預設空 session 的快照送給 host（1.5 秒後寫入）可能覆蓋舊快照（❓）；每次持久化帶所有 session 完整 HTML，`workspaceState` 無上限成長。改為 `streamEnd` 後 debounce 存並限制大小。
- [ ] **inline markdown 順序破壞行內程式碼**：`renderInline`（`:2155-2171`）先處理 `$..$`、`**`、`*` 最後才處理反引號 → `` `rm -rf $DIR/$FILE` `` 被吃掉 `$`，`` `*.ts` and `*.js` `` 被套斜體，`$5 and $10` 被當數學。先抽出反引號片段做佔位。
- [ ] **授權視窗 diff 有誤導性**：`buildUnifiedDiff`（`:3936`）按行號逐行配對，在開頭插入一行會顯示整檔 +/-；上限 300 行後的變更看不到，但授權決策依賴它。改 LCS 或 before/after 分頁。
- [ ] 非 shadow 模式的「✕ 放棄」與「驗證」是假的（`_shadowBtn` `:3023-3042`）：檔案已寫入磁碟卻沒還原；「驗證」無動作。隱藏或明確提示。
- [ ] 設定未監聽：全程沒有 `onDidChangeConfiguration`，改 `autoPilotEnabled`/`thinkingLevel`/`contextDepth` 要等下次 `webviewReady` 才生效。
- [ ] `docs`/指令：`extension.ts:303-319` 改名/刪除 session 指令未從 Command Palette 隱藏（從 palette 執行 `session` 為 undefined）；`package.json:149` Ctrl+L 的 `activeWebviewPanelId` 條件只對編輯器面板有效，sidebar 不觸發；`activationEvents:["*"]`；`ctrl+shift+i`/`ctrl+shift+u` 與內建衝突；`debugWriteMemory`、`execFileCountShell`、`showFileCount` 等除錯/需參數指令出現在 Palette；`ollama-chat.ts:593` 每次建構都跳 info toast；啟動時模型探索/暖機執行兩次（:1197、:695）。
- [ ] 洩漏與未處理 rejection：`toDoManager` 未 dispose（`setInterval` ToDoManager.ts:351 永跑）；`deactivate()` 為空；`HeartbeatService` 無 stop；`showFileCount`/`execFileCountShell` 每次新建 OutputChannel（`extension.ts:608,637`）；`amiAiClaw.chat` 指令未 return/catch `createOrShow`（:282）；`startAuto`（`ollama-chat.ts:649`）、`generateChatTitle`（:643）未 catch；`ollama-chat.ts:1491` `dispose()` 未檢查 `currentPanel === this`（❓）。
- [ ] 其他小項：`ollama-chat.ts:584-587` globalState 的舊 `chatHistories` 會跨 workspace 洩漏；`:1572-1591` consolidate 未 `normalizeConfiguredModelId`；`:1076` `saveModel` 只寫 Global，workspace 層級設定會蓋掉；host 每 5 秒送的 `heartbeat` 訊息 webview 無 handler；`TeamManager.ts:773,1577` `appendTeamContext` 以掃描當下快取覆寫（執行期間的編輯會被蓋掉）；`ToDoManager.loadQueue` 未驗證 `tasks`、`updateTaskProgress` 每個 chunk 同步全檔寫入、`onDidChangeWorkspaceFolders` watcher 未移除；`SessionNotes` Errors 區無上限/無去重且 `_（無）_` 佔位字串變成內容；`DebateEngine.ts:152` 的 `go\b` 無左邊界，django/mongo/cargo/ago 被當棋局；`WorkflowEngine.sanitizeName` 非 CJK 名稱碰撞；`AgentCarryover.cappedPush` 對物件用 reference 去重無效；`ProviderUtils.getOllamaUrls` 重複 URL 被當停用、全重複回 `[]`；fileMods 選取以 index 為 key（`:1132` `unshift` 造成位移）；串流 `textContent = textContent + chunk` O(n²)（`:2540,2718,2833`）；`tryHandleSlash`（:1894）前綴匹配把 `/wait …`、路徑類提問攔成指令；模型管理 `populateMgmtServerSelect` 每次重建重置所選伺服器；`teamModelList`/`modelList` 重建 picker 後勾選與角色被重置；LTM 匯出 blob + `<a download>`（❓ webview 可能無效）。
- [ ] **HTML 注入（僅注入/偽造 UI，CSP nonce-only 不能執行 script）**：用量表（`:3525,3552`）、延遲圖 `title="…"`（:3578,3592）、辯論標頭（:3313-3336）、搜尋結果 session 標題（:1314，LLM 生成或匯入 JSON 可帶入）、`srv.url`（:3627）、`optionsHtml`（:14）、`JSON.stringify(sendKey)`（:836 未處理 `</script>`）皆未跳脫 → 統一 `escHtml`，屬性另做引號跳脫。`ArtifactRenderer.ts`（目前僅 `extractProviderResources` 被用）：Markdown 連結 `href="$2"` 允許 `javascript:`、`renderCode` 的 onclick 模板未逸脫；之後若接上渲染就是 XSS。
- [ ] Proxy 與腳本：`scripts/ollama-codex-proxy.js:172` `new URL(req.url, target)` 遇 `//host/..` 或 absolute-form 會轉發到任意主機並帶上原始 Authorization；:180-188 未處理 upstreamRes 的 error/aborted、客戶端中止不取消上游；`health-check.js:89` knip 失敗時仍顯示「0 / ok」、無 node_modules 時 tsc 也顯示 0 錯誤（這會讓「tsc 零錯誤」的基準失真，建議先修）；`scripts/` 有 3 個 0 byte 追蹤檔；`auto_cleanup_todo.py` 直接刪 `- [x]` 行且無備份。

### R2-E 死碼壓縮模組「不能直接替換」（修改 P1-3 的建議）
`AgentExecutor`/`QueryEngine` 已在用 `formatCompactSummary`、`messageTokenText`、`estimateTokensRough`、`DEFAULT_COMPACTABLE_TOOLS`。要接上 `compactHistory`/`microCompact`/`calculateTokenWarningState` 前須先修：
- **HistoryCompactor.ts**：`compactHistory`（:203-215）第一次壓縮後原始 system prompt 不在回傳陣列；`dropPreBoundary=true` 丟 system，`false` 則舊訊息仍在陣列需搭配 `getMessagesAfterCompactBoundary`，但該函式（:132）只回最後一個 boundary 之後，會丟 system 與更早摘要；Agent 常只有一則 user 訊息，`keepRecentRounds` 只數 user → tail 是全部，呼叫了 LLM 卻沒壓縮；`minMessages` 用則數而非 token；摘要輸入無截斷（輸入本身可能超 context）；`__compactBoundary` 欄位會被送給 OpenAI 相容後端須剝除；無 carryover 注入、未串 `shouldStopAutoCompact`；prompt 寫 9 段落卻列 10 個。
- **MicroCompactor.ts**：依賴 `msg.toolName`（:85），實際 tool 訊息只有 `tool_call_id` → 套用後全部略過；預設清單缺 `run_command`、`read_files`、`read_file_smart`、`grep_file`、`search_regex`、`fetch_url`（需與 AgentExecutor 在地清單 union）；沒有「保留最近 N 筆」；圖片以 base64 字元數 /4 估算，約 6KB 圖就被清、連最新截圖也清；對單一結果 4000 token 截斷若套到最新結果，模型剛讀的檔會被截。
- **TokenBudgetManager.ts**：見 R2-B；`estimateTokensRough` 對 CJK/程式碼低估；沒有 `maxOutputTokens` 來源；`truncateToTokenLimit` 以字元當 token 且無人使用。
- **結論**：先修 boundary 與 system prompt 保留、摘要鏈、token 型觸發與尾端選取、toolName 對映，再依 numCtx 調整門檻並補測試，之後才替換手寫版本。若時間有限，較低風險的路線是**只修現有手寫版本**（P1-3 已列的 4 點），不要同時引入新模組。

---

## 建議執行順序（每階段獨立 commit，可單獨回滾）

| 階段 | 內容 | 預估風險 |
|---|---|---|
| **A. 止血** | **P0-6 金鑰重發並移出 repo（最先做，與程式碼無關）**、R2-A 的 regex 反斜線（5 行）、`.vscodeignore`、P0-1（pop）、P0-5（consolidate 清空）、P0-4 白名單順序、`OllamaApiClient` tool_calls 累加、`NetworkProvider` finally 順序、handler 驗證欄位（copy_file/bg_task/jira）| 低，皆為小範圍修改 |
| **B. 安全** | P0-2 命令注入全面改 argv、P0-3 AutoPilot/核准流程（含 R2-C 補充）、SandboxManager、P0-6 的 WhatsApp 白名單/daemon JID、設定 scope、docker 綁定位址 | 中，需逐工具回歸 |
| **C. 失憶主線** | P1-2（num_ctx）→ P1-4（持久化）→ R2-A（session 切換污染 / nudge 巢狀 / 刪除不存檔）→ P1-1（Agent 歷史）→ P1-3（壓縮，先修現有手寫版，見 R2-E）→ P1-9（token）→ R2-B（小 context 抖動）→ P1-6 → P1-5 → P1-7 → P1-8 | 中高，建議每項後手動跑長對話驗證 |
| **D. 穩定性** | 串流 `error/close/timeout`、模型呼叫 abort signal 與 Stop 全線接通（含 debateStop/stopAuto）、`_agentRunning` 對齊、think 計時器 finally、WhatsApp dispose/去重、Debate/Team（R2-D）、ToDoManager 接線或移除、webview `confirm/prompt` 替換 | 中 |
| **E. 清理** | P3 全部、R2-D 小項、HTML 跳脫統一、`health-check.js` 失真修正（它會讓「tsc 零錯誤」的基準不可信） | 低 |

---

## 驗證清單（修完後逐項確認）

1. `tsc --noEmit` 零錯誤；`npm test` 通過；`knip` 可執行。
2. **失憶回歸**：
   - Agent 模式連續 3 輪，第 3 輪能引用第 1 輪內容。
   - 觸發一次「拒絕偵測」，確認使用者原始任務仍在歷史中。
   - 灌入 >60 則訊息後重載視窗，system prompt、記憶、筆記仍在。
   - `ollama ps` 的 context 長度 = `numCtx`；超長對話觸發兩次壓縮後，第一次摘要內容仍保留。
   - 中文記憶：寫入「我偏好使用繁體中文」後新對話能被召回（slug 非空、查詢命中）。
   - 新開對話不會被舊任務筆記誤導。
3. **安全回歸**：`git_diff` 傳 `x & calc` 不執行；`vscode_action run_command` 與 `computer_screenshot` 出現核准；`/module` 來自非白名單號碼被拒；`/ws/proj-evil` 不被視為區內。
4. **工具回歸**：`copy_file`、`bg_task_status`、`jira_fetch`、`browser_navigate`（非 Docker）實際可用；`replace_in_file` 含 `$&` 的內容不被改寫。
5. **串流回歸**：Team/Debate 進行中拔掉 Ollama 連線 → UI 能顯示錯誤並結束，而非卡住；Stop 於 10 秒內生效。
6. 新增單元測試：`RefusalDetector`、壓縮（二次壓縮保留摘要）、`estimateTokens`、`findRelevantMemories`/`sanitizeSlug`（中文）、`persistAgentMessages`、Handler 驗證與 `ToolRegistry` schema 一致性、AutoPilot 路徑判斷。
