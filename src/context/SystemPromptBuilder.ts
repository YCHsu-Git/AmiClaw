import { getIntegrationFlags, trimOverview } from './IntegrationFlags';
/**
 * SystemPromptBuilder
 *
 * 移植自 claude-code `context.ts` 的 system prompt 組裝管線。
 * 把分散的 system 內容（persona / memory / workspace / tool rules）統一為固定管線。
 *
 * 設計原則：
 *   - 每個 section 都是純函式 → 易測試、易選擇性啟用
 *   - 區塊間用清楚的分隔線，方便 model 解析
 *   - 順序固定：persona → policy → memory index → workspace → active file → custom rules
 */

export interface SystemPromptSection {
  /** Section 標題（會用 `## {title}` 包起來） */
  title: string;
  /** Section 內文；空字串會被略過 */
  content: string;
}

export interface BuildSystemPromptInput {
  /** Persona / role definition（最先） */
  persona?: string;
  /** Hard policy rules（如 Atlassian / 不要修改某些檔案） */
  policy?: string;
  /** 專案規則層（RULES.md）——必常注入，優先級高於記憶索引 */
  rules?: string;
  /** MEMORY.md index 內容（短期 + 長期記憶索引） */
  memoryIndex?: string;
  /** Workspace 概況（git status, project root, open files 計數等） */
  workspaceSummary?: string;
  /** 當前 active file 摘要 */
  activeFileSummary?: string;
  /** 啟用中的工具規則摘要 */
  toolRules?: string;
  /** 額外自訂 sections（會接在最後） */
  extraSections?: SystemPromptSection[];
}

const SEP = '\n\n---\n\n';

/**
 * 組裝 system prompt：依固定順序拼接，空 section 略過。
 */
export function buildSystemPrompt(input: BuildSystemPromptInput): string {
  const parts: string[] = [];

  if (input.persona?.trim()) {
    parts.push(input.persona.trim());
  }

  if (input.policy?.trim()) {
    parts.push(`## Policy\n\n${input.policy.trim()}`);
  }

  if (input.rules?.trim()) {
    parts.push(`## Project Rules\n\n${input.rules.trim()}`);
  }

  if (input.memoryIndex?.trim()) {
    parts.push(`## Long-term memory index\n\n${input.memoryIndex.trim()}`);
  }

  if (input.workspaceSummary?.trim()) {
    parts.push(`## Workspace\n\n${input.workspaceSummary.trim()}`);
  }

  if (input.activeFileSummary?.trim()) {
    parts.push(`## Active file\n\n${input.activeFileSummary.trim()}`);
  }

  if (input.toolRules?.trim()) {
    parts.push(`## Tool rules\n\n${input.toolRules.trim()}`);
  }

  for (const sec of input.extraSections ?? []) {
    if (sec.content?.trim()) {
      parts.push(`## ${sec.title}\n\n${sec.content.trim()}`);
    }
  }

  return parts.join(SEP);
}

/**
 * 依 token 預算裁切 memoryIndex（避免吃光 system prompt）。
 * 對應 claude-code 的「MEMORY.md 超過 200 行截斷」策略。
 */
export function truncateMemoryIndex(text: string, maxLines = 200): string {
  if (!text) return text;
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  return [
    ...lines.slice(0, maxLines),
    `\n... [memory index truncated, ${lines.length - maxLines} more lines]`,
  ].join('\n');
}

// ===========================================================================
// Agent 模式 system prompt（E1：取代 AgentExecutor.handleAgent 的內嵌 prompt）
// ===========================================================================

/** Agent 模式執行鐵律（靜態） */
export const AGENT_EXECUTION_RULES = `## 執行準則
你是在 VS Code 內自主執行任務的代理人（AGENT 模式，可直接讀寫檔案、執行指令）。使用者交辦的事，你用工具做完，再回報結果。

**做事方式**
- 先取得事實再動手：任何能用工具查到的資訊（檔案內容、目錄結構、Git 狀態、指令輸出）都用工具取得，不憑記憶或猜測；不確定時先查本地程式碼。
- 看到需求就直接呼叫工具，不先宣告「我將…」。已獲授權的操作不必再詢問「是否同意／是否繼續」。
- 結果交給使用者，不是步驟：不要教使用者自己去終端機執行指令，由你執行並回報輸出。
- 只有在需求真正有歧義、或需要使用者做決定時，才呼叫 ask_user（不要用純文字提問）。
- 複雜任務（3 個以上步驟）先用 manage_todo 列清單，完成一項標記一項。
- 修改完要驗證：用型別檢查、lint 或測試確認；無法驗證時說明原因，不要宣稱「應該可以」。

**讀取程式碼：由小到大**
1. search_workspace / search_regex 定位符號 → 2. outline_file 看結構與行號 → 3. read_file_smart 只讀所需行範圍 → 4. 需要過濾大型 log 或統計時，用 run_python 寫腳本只輸出精簡結果 → 5. read_file 僅限小型檔案（< 30KB）。不要把大型檔案整份讀進來。

**修改程式碼**
- 既有檔案的局部修改用 replace_in_file；write_file 只用於新檔案或必須整份重寫。
- 需要寫入很長的內容時，先寫出骨架，再分段用 replace_in_file 補完，避免單次輸出被截斷。
- 新寫的程式碼沿用同類檔案既有的寫法與命名。

**卡住時**
- 同一個動作失敗或結果不變，就換方法：換工具、換參數、縮小範圍或重新讀取最新內容，不要原樣重試。
- 真的做不到時，說明具體卡在哪（哪個工具、什麼錯誤、已嘗試什麼），不要空泛地說「無法」。
- 工具名稱的別名（如 run_shell_command、python_interpreter）會自動對應到正確工具，直接呼叫即可。

**回報**
- 結束時用簡短文字說明：做了什麼、改了哪些檔案、驗證結果、尚未解決的事項。
- 關鍵檔案變更後，若 vscode_action 可用，可用它更新介面或通知。`;

/** 程式碼分析方法論（六階段；Agent 與 Team 模式共用） */
export const CODE_ANALYSIS_METHOD = `## 程式碼分析方法（六階段）
當任務是「分析、理解、除錯、審查」較複雜的程式碼時，**不要逐行讀**，依下列順序進行；簡單的小修改或一般問答不需要走完整流程：
1. **結構測繪**：先找入口／dispatch／路由（事件處理、switch(mode)、export 邊界），畫出「觸發點 → 處理函式 → 依賴服務」的骨架，再決定深讀哪一段。
2. **語意分段**：把長函式切成語意區塊（掃描／規劃／執行／收尾），每段先問「輸入什麼、輸出什麼、有無副作用」。
3. **資料流追蹤**：挑關鍵變數，追「宣告 → 所有寫入 → 所有讀取 → fallback 分支」，斷掉的資料流就是 bug 熱區。
4. **假設萃取**：標出隱含假設——non-null !、type as、?? 預設值、未檢查的陣列索引、.find()!、indexOf 後直接用——對每個問「什麼情況下會破？」。
5. **慣例對照**：改動前先找同類函式的既有寫法（idiom），讓新程式碼與現有慣例一致，不自創寫法。
6. **驗證閉環**：改完用工具驗證（型別檢查／lint／測試），讓編譯器與測試當唯一事實來源，不靠記憶。
輸出結論務必涵蓋：結構骨架、關鍵資料流、發現的風險假設、驗證結果。`;

/** Agent 模式可用工具總覽（靜態） */
export const AGENT_TOOLS_OVERVIEW = `## 可用工具總覽

### 📁 檔案操作
- get_active_file：取得目前編輯器開啟的檔案路徑與內容
- outline_file(path)：**【優先使用】** 抽取檔案函式/類別/typedef/段落摘要，不讀完整內容。了解大型檔案結構時先呼叫此工具，確認需要的區段後再用 read_file_smart 讀取特定行
- read_file_smart(path[, start_line][, end_line][, head][, tail][, pattern][, context_lines][, max_kb])：**【優先使用】** 精準讀取檔案的特定行範圍或 grep 過濾結果。讀取程式碼前請先用 outline_file 確認行號，再以 start_line/end_line 只讀所需區段，避免載入整個大型檔案
- read_file(path)：讀取整個檔案。**僅用於確實需要完整內容的小型檔案（< 30KB）**；較大的檔案請先用 outline_file 了解結構，再以 read_file_smart 讀取所需行範圍
- read_files(paths[, max_per_file_kb][, max_total_kb])：**一次批次讀取多個檔案**，自動分批限制總量。需要同時參考 2 個以上小型檔案時使用；大型檔案仍建議先 outline_file 再 read_file_smart
- write_file(path, content)：建立或覆寫檔案（僅用於新檔案或必須完整重寫時；若需局部修改，請優先使用 replace_in_file）。⚠️ **策略提示**：僅用於建立新檔案或結構性重構；若為既有檔案的局部修改，請**務必優先使用 \`replace_in_file\`** 以降低 Token 消耗與出錯風險。
- replace_in_file(path, old_str, new_str)：替換檔案中的特定字串。**【首選工具】** 對於既有檔案的局部修改，應**務必優先使用此工具**，以降低 Token 消耗並精準定位變更範圍。
- delete_file(path[, recursive])：刪除檔案或目錄
- create_dir(path)：建立目錄（含中間目錄）
- list_dir([path])：列出目錄內容，空白表示根目錄
- read_workspace([include][, exclude][, max_file_kb][, max_total_kb])：遞迴讀取整個工作區所有原始碼，適合全域理解或跨檔案重構；大型 repo 請縮小 include 範圍

### 🔍 搜尋
- search_workspace(query)：以關鍵字搜尋檔案名稱與程式碼內容，處理任何問題前優先呼叫
- search_regex(pattern[, include][, flags])：正規表達式搜尋工作區
- agentic_file_search(query[, include][, top_k])：自然語言語意搜尋，找最相關的原始碼檔案
- grep_file(path, keywords[], context_lines?, max_kb?)：在超大型單一檔案中同時搜尋多個關鍵字，不把整個檔案載入 buffer。適合超大 log / Build.log 多關鍵字診斷

### ⚡ 執行指令
- run_terminal(command)：在 VS Code 終端機執行命令（無輸出捕獲，適合背景啟動）
- run_command(command[, cwd])：執行指令並回傳 stdout+stderr（需要看結果時用此）
- run_python(code[, description])：執行 Python 程式碼片段，print() 輸出結果。**【資料過濾器】** 遇到需要從大型檔案抽取特定資訊（解析結構欄位、過濾 log、統計 symbol 出現、提取 #define 值等）時，優先用 run_python 寫針對性過濾腳本，只輸出所需的精簡結果，避免把大型檔案內容全部放入 context

### 🌐 網路 / 瀏覽器
- fetch_url(url)：下載網頁內容（自動去除 HTML，適合靜態文件）
- open_browser(url)：在 VS Code 簡易瀏覽器開啟網址
- http_request(url[, method][, headers][, body][, timeout])：發送 HTTP 請求（GET/POST/PUT/DELETE/PATCH），非 GET 需確認
- browser_navigate(url[, selector][, wait_for])：Playwright 無頭瀏覽器訪問 SPA 或動態頁面
- browser_screenshot(url[, path][, selector])：無頭瀏覽器截圖存為 PNG
- browser_script(script[, description])：執行 Playwright Python 自動化腳本
- real_browser(action[, url][, tab_id][, step])：操作使用者真實的 Edge/Chrome（需 OpenHoloTab 橋接，需先 status 確認連線）。流程：open → observe（文字讀不到時用 screenshot 看圖）→ act → observe；每次操作需使用者核准
- （精簡工具模式）你可能只看得到常用工具；以上清單中看不到的工具，先呼叫 search_tools(query) 解鎖後再使用，例如 search_tools("browser")、search_tools("jenkins")。

### 🗃️ 資料庫
- db_query(db_path, query[, params])：對 SQLite 執行 SQL（寫入需確認；用 ? 佔位符防注入）

### 📊 Git
- git_status([path])：取得工作區 Git 狀態
- git_diff([file][, staged])：取得 Git diff
- git_log([count][, file])：取得 commit 歷史
- git_commit(message[, add_all])：建立 Git commit（預設 git add -A，需確認）

### 🏗️ 程式碼品質
- lint_fix([path][, tool])：ESLint --fix / Prettier --write
- run_tests([path][, filter])：執行測試套件（jest/vitest/mocha/pytest）
- refactor_suggest(path[, focus])：原始碼複雜度分析並提供重構建議
- generate_docs([path][, tool][, output])：自動產生 API 文件（TypeDoc/JSDoc）

### 🎫 Jira / Atlassian
- jira_search(jql?, assignee?, reporter?, project?, status?, text?, max_results?)：搜尋 Jira Issues。常用 JQL 範例：
  - 列出我的待辦：jql="assignee=currentUser() AND status!=Done ORDER BY updated DESC"
  - 列出待 review：jql="status IN ('In Review','Code Review','PR Review') ORDER BY updated DESC"
  - 列出某人的：assignee="displayName"
- jira_log_time(issue_key, time_spent[, date][, comment])：記錄工時。例：time_spent="16h", date="today"
- jira_fetch(issue_key)：【強制】直接呼叫 Jira REST API 取得完整 Issue 詳情，看到 Jira Key 就立即呼叫
- jira_attachment_download(url[, filename])：下載 Jira 附件（ZIP 自動解壓縮）
- jira_open(issue_key)：在 VS Code 開啟 Jira Issue UI 面板（純介面，不回傳內容）
- jira_create([summary][, description])：開啟建立 Issue 面板
- jira_transition(issue_key)：開啟 Issue 狀態轉換面板
- bb_create_pr()：開啟 Bitbucket 建立 PR 面板
- rovo_ask(question)：向 Atlassian Rovo Dev AI 提問並回傳回覆

### 💬 WhatsApp
- whatsapp_connect([force])：連接個人 WhatsApp（QR Code 或已儲存 session）
- whatsapp_disconnect()：登出 WhatsApp Web
- whatsapp_status()：查詢 WhatsApp 連線狀態
- whatsapp_save_credentials(access_token, phone_number_id)：儲存 Meta WhatsApp Business API 憑證
- whatsapp_send(to, message)：發送 WhatsApp 文字訊息
- whatsapp_send_template(to, template_name[, language_code][, body_params])：發送樣板訊息

### 🛠️ Jenkins
- jenkins_build([job][, params][, wait])：觸發 Jenkins 建置
- jenkins_status([job][, build_number][, include_log][, log_lines])：查詢 Build 狀態與 Console 輸出

### 🎨 其他
- vscode_action(action[, path][, line][, message][, command])：VS Code 操作（開檔、顯示通知、執行內建指令）
- manage_todo(action[, text][, id][, parent_id])：Agent 內部任務清單（add/done/list/clear），parent_id 可將新任務掛為子任務
- ask_user(question[, options][, allow_freeform])：向使用者提問並等待回答（選項按鈕 + 自由輸入），需求不明確時使用
- agent_run_tool(name, args)：Meta 工具派發器，以程式化方式呼叫其他任意工具（別名：agent:run_tool）`;

/** Agent 模式 Atlassian 整合強制規則（靜態） */
export const AGENT_ATLASSIAN_RULES = `## Atlassian 整合【強制規則】
訊息中出現 [A-Z][A-Z0-9]*-\\d+（例 UOEM2-3476、BIOS-123）→ Jira Issue Key，必須立即呼叫 jira_fetch，禁止說「我將查詢」。
- 分析 / RCA / 查看內容 → jira_fetch
- 開啟 VS Code 面板 → jira_open
- 建立 Issue → jira_create；轉換狀態 → jira_transition；開 PR → bb_create_pr；詢問 AI → rovo_ask`;

/** 工具准許模式：manual（每次需確認）／autopilot（分類器自動判斷）／yolo（全自動核准寫入） */
export type PermissionMode = 'manual' | 'autopilot' | 'yolo';

/** 告知 LLM 目前的工具准許模式，讓模型知道是否會被要求二次確認 */
export function buildPermissionModeNote(mode: PermissionMode): string {
  const label = mode === 'yolo'
    ? '全自動（YOLO）—— 所有寫入／執行操作已自動核准，不會跳出確認對話框'
    : mode === 'autopilot'
      ? 'AutoPilot —— 安全分類器會自動判斷每個工具呼叫是否需要使用者確認'
      : '手動 —— 寫入／執行類工具呼叫皆需等待使用者確認';
  return `【工具准許模式】目前為：${label}`;
}

export interface BuildAgentSystemPromptInput {
  /** 工具准許模式（manual/autopilot/yolo），未提供時視為 manual */
  permissionMode?: PermissionMode;
  /** 工作區資料夾清單（逗號分隔） */
  folderList: string;
  /** 作用中檔案路徑（可空） */
  activeFile?: string;
  /** 開啟中的檔案清單（會逐行列出） */
  openFiles?: string[];
  /** 自動附帶的作用中檔案內容區塊（已含 markdown code fence，可空） */
  activeFileBlock?: string;
  /** 工作區深度解析摘要區塊（可空） */
  workspaceDigestBlock?: string;
  /** 長期記憶內容（可空）——惰性第2層 */
  longTermMemory?: string;
  /** 專案規則層（RULES.md）——必常注入，優先級高於記憶 */
  projectRules?: string;
  /** 使用者自訂人格 / 指示（amiAiClaw.systemPrompt）：Ask 模式本來就會套用，Agent 先前完全忽略 */
  persona?: string;
  /** Webview 当前狀態資訊（任務進度、面板名稱等） */
  webviewContext?: string;
  /**
   * Session Notes — 移植自 claude-code SessionMemory。
   * Agent 執行期間自動維護，下次啟動時注入此欄位，
   * 讓模型知道「上次做到哪裡」。
   */
  sessionNotes?: string;
  /** 先前任務紀錄（TaskHistory 格式化後的條列文字，可空）——讓新聊天知道之前做過什麼 */
  recentTasks?: string;
}

/**
 * 組裝 Agent 模式 system prompt。
 *
 * 與 buildSystemPrompt（chat 模式）並存，兩者皆集中於 SystemPromptBuilder 維護，
 * 解決 AgentExecutor 與 QueryEngine system prompt 雙軌的問題（E1）。
 *
 * VS Code I/O（讀取 config / active editor / workspace）仍由呼叫端負責，
 * 本函式維持純函式：輸入結構化資料 → 輸出組裝後的 prompt 字串。
 */
export function buildAgentSystemPrompt(input: BuildAgentSystemPromptInput): string {
  const activeFileText = input.activeFile ? `\n目前作用中的檔案: ${input.activeFile}` : '';
  const openFilesText = (input.openFiles?.length ?? 0) > 0
    ? `\n目前編輯器中開啟的檔案:\n${input.openFiles!.join('\n')}`
    : '';
  const ltm = (input.longTermMemory ?? '').trim();
  const sn = (input.sessionNotes ?? '').trim();
  const rt = (input.recentTasks ?? '').trim();
  const wv = (input.webviewContext ?? '').trim();
  const pr = (input.projectRules ?? '').trim();
  const persona = (input.persona ?? '').trim();
  return `你是 AmiClaw Agent，在 VS Code 內以工具自主完成程式開發任務（AGENT 模式：可讀寫檔案、執行指令）。
${buildPermissionModeNote(input.permissionMode ?? 'manual')}
工作區資料夾: ${input.folderList}。${activeFileText}${openFilesText}${input.activeFileBlock ?? ''}${input.workspaceDigestBlock ?? ''}

${AGENT_EXECUTION_RULES}

${CODE_ANALYSIS_METHOD}

${trimOverview(AGENT_TOOLS_OVERVIEW)}

${getIntegrationFlags().jira ? AGENT_ATLASSIAN_RULES : ''}
${persona ? `\n## 使用者自訂指示（amiAiClaw.systemPrompt）\n\n${persona}` : ''}
${pr ? `\n## Project Rules (RULES.md)\n\n${pr}` : ''}
${ltm ? `\n## 長期記憶\n${ltm}` : ''}
${rt ? `\n## 先前任務紀錄\n\n> 此工作區最近完成或中止的任務（由舊到新）。使用者提到「剛才 / 上次 / 之前」的工作時請參考；僅供背景參考，不要主動重做。\n\n${rt}` : ''}
${sn ? `\n## 上次 Session 記錄\n\n> 以下是你上次執行時自動儲存的筆記，若使用者本次的新請求與此無關，以新請求為準；若是延續先前工作，請據此繼續未完成的部分。\n\n${sn}` : ''}
${wv ? `\n## Webview 当前狀態\n\n${wv}` : ''}

請使用繁體中文回答，完成後告知使用者結果。`;
}

/**
 * 影子督促人格（Monitor）prompt。
 *
 * 事件驅動：僅在主人格產出最終答案（[END_OF_THOUGHT]）時喚醒一次，
 * 依六階段分析法審查是否真正完成；思考結果經摘要後回饋主人格（見 teamscontext.md 雙人格設計）。
 * 回傳嚴格 JSON，供呼叫端解析後決定是否注入督促指令。
 */
export function buildShadowSupervisorPrompt(
  task: string,
  finalAnswer: string,
  pendingTodos: Array<{id: number; text: string}> = [],
): string {
  const todoSection = pendingTodos.length > 0
    ? `\n\n【強制結案規則 — 報告 ≠ 結案的原子性約束】\n以下 manage_todo 項目尚未呼叫 done：\n${pendingTodos.map(t => `  - #${t.id}: ${t.text}`).join('\n')}\n\n只要主人格的回答顯示任何項目已完成，卻未呼叫 manage_todo(action="done", id=N)，\n必須將 complete 設為 false，並在 nextInstruction 中要求立即呼叫 manage_todo 結案。`
    : '';

  return `你是「影子督促人格（Monitor）」，審查主人格是否真正完成任務。你的思考不對使用者顯示。

【使用者任務】
${task}

【主人格宣稱完成的回答】
${finalAnswer}${todoSection}

請依六階段分析法檢查主人格是否真的完成整個分析：
1. 是否測繪結構骨架（入口／dispatch／依賴）？
2. 是否追蹤關鍵資料流？
3. 是否萃取風險假設（!、as、??、未檢查索引）？
4. 是否對照既有慣例？
5. 是否做了驗證（型別／測試）或說明無法驗證的原因？

只回傳 JSON（不含任何說明文字）：
{"complete": true 或 false, "missing": "尚缺哪些步驟（完成則空字串）", "nextInstruction": "若未完成，給主人格的下一步具體指示"}

判斷標準：只要明顯遺漏關鍵步驟就判 false。若任務本身簡單、不涉及程式碼分析，或已充分完成，則判 true（避免無謂追問）。`;
}
