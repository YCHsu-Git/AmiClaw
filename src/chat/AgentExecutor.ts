import * as vscode from 'vscode';
import { filterToolsByIntegration } from '../context/IntegrationFlags';
import { getFileCheckpoints } from '../tools/FileCheckpoints';
import { DEFAULT_COMPACTABLE_TOOLS } from '../context/MicroCompactor';
import { estimateTokensRough, messageTokenText } from '../context/TokenBudgetManager';
import { formatCompactSummary } from '../context/HistoryCompactor';
import { buildWorkspaceDigest, getCurrentContextDepth, fmtSize } from '../context/WorkspaceDigest';
import { buildAgentSystemPrompt, buildShadowSupervisorPrompt, buildPermissionModeNote, PermissionMode } from '../context/SystemPromptBuilder';
import { isAutoPilotActive } from '../autopilot';
import { AgentCarryover } from './AgentCarryover';
import { isRefusalResponse, isChoiceConfirmation } from './RefusalDetector';
import { isContextOverflowError, isTransientLlmError, backoffMs, isEmptyModelResponse, ToolRepeatDetector } from './LlmResilience';
import { TaskQueue, QueuedTask } from './TaskQueue';
import { TaskStore } from './TaskStore';
import { HeartbeatService } from '../services/HeartbeatService';
import {
  buildSessionNotes,
  extractLlmSection,
  withLlmSection,
  loadSessionNotes,
  saveSessionNotes,
  shouldUpdateNotes,
} from '../services/SessionNotes';
import { findRelevantMemories } from '../memdir/findRelevantMemories';
import { appendTaskRecord, loadTaskHistory, formatTaskHistoryForPrompt } from '../services/TaskHistory';

export interface AgentExecutorChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  thinking?: string;
  tool_calls?: Array<{ id?: string; function: { name: string; arguments: Record<string, unknown> | string } }>;
  tool_call_id?: string;
  images?: string[];
  truncated?: boolean;
}

export interface AgentExecutorCallbacks {
  postToWebview: (msg: object) => void;
  log: (msg: string) => void;
  getChatHistory: () => AgentExecutorChatMessage[];
  setChatHistory?: (history: AgentExecutorChatMessage[]) => void;
  getChatHistories?: () => Record<string, AgentExecutorChatMessage[]>;
  getActiveSessionId: () => string;
  /** 把 host 的目前 session 切到指定 id（佇列任務出隊時使用） */
  activateSession?: (sessionId: string) => void;
  getLongTermMemory: () => string;
  trackUsage: (model: string, tokens: number, multiplier?: string, toolCall?: boolean, inputTokens?: number, outputTokens?: number) => void;
  trackLatency: (model: string, ms: number) => void;
  ensureModelReady: (baseUrl: string, model: string) => Promise<void>;
  executeTool: (name: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<string>;
  handleInsert: (code: string) => Promise<void>;
  setWaAgentMode: (value: boolean) => void;
  clearAgentTodos: () => void;
  recordAuditEntry: (tool: string, args: Record<string, unknown>, error: boolean) => void;
  expandFileMentions?: (prompt: string) => Promise<string>;
  /** Session Notes — 啟動時載入上次筆記（可空字串） */
  getSessionNotes: (sessionId?: string) => Promise<string>;
  /** 取得目前未結案的 manage_todo 項目，供影子審查用途 */
  getAgentTodos?: () => Array<{id: number; text: string; done: boolean}>;
  /** Session Notes — Agent 執行中每 N 次工具呼叫後自動呼叫，持久化筆記 */
  onSessionNotesUpdate: (notes: string, sessionId?: string) => Promise<void>;
  /** 專案規則層（RULES.md）——必常注入，優先級高於記憶 */
  getProjectRules?: () => string;
  /** WA 觸發完成後自動回傳精簡結果（取代模型手動呼叫 whatsapp_send） */
  notifyWaOwner?: (text: string) => void;
}

export interface AgentExecutorServices {
  getOllamaUrls: (cfg: vscode.WorkspaceConfiguration) => string[];
  decodeOllamaModel: (modelId: string, fallbackUrls: string[]) => { url: string; model: string };
  ollamaChatCallStream: (
    baseUrl: string,
    model: string,
    messages: AgentExecutorChatMessage[],
    tools: unknown[],
    onThinkChunk?: (chunk: string) => void,
    onTextChunk?: (chunk: string) => void,
    onStats?: (tokens: number, tps: number) => void,
    signal?: AbortSignal
  ) => Promise<AgentExecutorChatMessage>;
  openaiCompatChatCallStream: (
    baseUrl: string,
    model: string,
    messages: AgentExecutorChatMessage[],
    tools: unknown[],
    onTextChunk?: (chunk: string) => void,
    onStats?: (tokens: number, tps: number) => void,
    onThinkChunk?: (chunk: string) => void,
    signal?: AbortSignal
  ) => Promise<AgentExecutorChatMessage>;
  copilotChatCallWithCts: (
    modelId: string,
    messages: AgentExecutorChatMessage[],
    tools: unknown[],
    signal?: AbortSignal
  ) => Promise<AgentExecutorChatMessage>;
  /** 對 openai:: 相容端點預先探測/載入模型；用於在啟動階段就能改用其他候選模型，而非等到中途才失敗。 */
  preloadOpenAiCompatModel: (baseUrl: string, model: string) => Promise<{ ok: boolean; reason?: string }>;
  ollamaGetContextLength: (url: string, model: string) => Promise<number>;
  ollamaGenerate: (url: string, model: string, prompt: string, signal?: AbortSignal) => Promise<{ response: string; thinking?: string }>;
  estimateTokens: (text: string) => number;
  getCopilotMultiplierById: (id: string) => string;
  filterSensitiveInfo: (text: string) => string;
  getToolIcon: (name: string) => string;
  formatToolTitle: (name: string, args: Record<string, unknown>) => string;
  agentTools: unknown[];
}

// ── Carry-over 追蹤狀態（搬到 ./AgentCarryover） ──────────────────────────

const COMPACTABLE_TOOL_RESULT_CHARS = 4000;
// 在地工具名稱 + context/MicroCompactor 預設清單 union，確保跨模組通用
const COMPACTABLE_TOOLS = new Set<string>([
  'read_file','read_file_smart','read_files','read_workspace','search_workspace','search_regex','agentic_file_search','run_command','run_python','batch_replace','replace_all_in_file',
  ...DEFAULT_COMPACTABLE_TOOLS,
]);
const MC_CLEARED = '[舊工具結果已清除]';
/** 自動摘要錨點訊息的開頭；壓縮 / fallback 必須識別並保護它 */
const SUMMARY_PREFIX = '[自動摘要';
const SUMMARY_ACK = '已了解先前對話的進度與重要資訊，繼續執行任務。';
const MODE_REMINDER_PREFIX = '【模式提醒】';

export class AgentExecutor {
  private _agentMessagesBySession: Record<string, AgentExecutorChatMessage[]> = { default: [] };
  /** 目前「顯示中」的 session 的訊息（供 UI / 非執行中使用）。執行中請一律透過 _agentMessages 存取。 */
  private _activeMessages: AgentExecutorChatMessage[] = this._agentMessagesBySession.default;
  /** handleAgent 執行期間鎖定的 session id；非執行中為 null */
  private _runSessionId: string | null = null;
  private _runChatHistory: AgentExecutorChatMessage[] | null = null;
  /**
   * 執行中使用者切換分頁時，switchSession 只會換掉 _activeMessages；
   * 這裡讓 handleAgent 一路操作「開始時那個 session」的訊息，不會把 assistant/tool/nudge 訊息寫進別的 session。
   */
  private get _agentMessages(): AgentExecutorChatMessage[] {
    if (this._runSessionId) {
      return (this._agentMessagesBySession[this._runSessionId] ??= []);
    }
    return this._activeMessages;
  }
  private set _agentMessages(value: AgentExecutorChatMessage[]) {
    if (this._runSessionId) { this._agentMessagesBySession[this._runSessionId] = value; }
    else { this._activeMessages = value; }
  }
  private _sessionKey(): string {
    return this._runSessionId ?? this._callbacks.getActiveSessionId();
  }
  private _modelContextLength = 0;   // 從 Ollama /api/show 取得的實際 context window（0 = 未知）
  private _agentRunning = false;
  private _agentCancel = false;
  private _agentQueue = new TaskQueue();
  private _agentQueueProcessing = false;
  private _agentProgress = 0;
  private _autoRunning = false;
  private _autoCancel = false;
  private _autoMaxIterations = 50;
  // Session Notes 追蹤
  /**
   * 每個 session 各自的執行期狀態（carry-over、工具呼叫計數、任務描述、最近錯誤）。
   * 先前這些都是 AgentExecutor 的全域單例：在 A 對話累積的「最近讀過的檔案 / 工作紀錄」會被寫進 B 對話的筆記與壓縮摘要。
   * 以下 getter / setter 維持原本的屬性名稱，依 _sessionKey()（執行中 = 鎖定的 session）取得對應狀態。
   */
  private _runtimes = new Map<string, { carryover: AgentCarryover; toolCalls: number; taskDesc: string; errors: string[]; lastLlm: number }>();
  private _rtFor(key: string) {
    let rt = this._runtimes.get(key);
    if (!rt) { rt = { carryover: new AgentCarryover(), toolCalls: 0, taskDesc: '', errors: [], lastLlm: 0 }; this._runtimes.set(key, rt); }
    return rt;
  }
  private get _rt() { return this._rtFor(this._sessionKey()); }
  private get _carryover(): AgentCarryover { return this._rt.carryover; }
  private get _sessionToolCallCount(): number { return this._rt.toolCalls; }
  private set _sessionToolCallCount(v: number) { this._rt.toolCalls = v; }
  private get _sessionTaskDescription(): string { return this._rt.taskDesc; }
  private set _sessionTaskDescription(v: string) { this._rt.taskDesc = v; }
  private get _sessionRecentErrors(): string[] { return this._rt.errors; }
  private set _sessionRecentErrors(v: string[]) { this._rt.errors = v; }
  /** 最後一次儲存的筆記（避免重複 I/O），依 session 分開保存；存取一律走 _sessionNotesCache（使用目前執行 / 顯示中的 session） */
  private _notesCacheBySession: Record<string, string> = {};
  private get _lastLlmMemoryCallCount(): number { return this._rt.lastLlm; }  // 上次 LLM 背景摘要時的累計工具呼叫數
  private set _lastLlmMemoryCallCount(v: number) { this._rt.lastLlm = v; }
  private get _sessionNotesCache(): string { return this._notesCacheBySession[this._sessionKey()] ?? ''; }
  private set _sessionNotesCache(value: string) { this._notesCacheBySession[this._sessionKey()] = value; }
  // 影子督促人格（Monitor）：本次執行已介入的次數（斷路器上限見 SHADOW_MAX）
  private _shadowInterventions = 0;
  private _shadowJustInjected = false; // 督促注入後跳過下一輪的確認語審查
  private _abortController = new AbortController();
  /**
   * 背景 LLM 工作（任務結束後的記憶摘要等）專用的取消控制器。
   * 這類工作與使用者的下一個請求共用同一個 Ollama，若不可取消，下一個請求就得排在它後面等。
   */
  private _bgAbort = new AbortController();

  /** 使用者開始新的請求時呼叫：中止進行中的背景 LLM 工作。 */
  public cancelBackgroundLlm(): void {
    this._bgAbort.abort();
    this._bgAbort = new AbortController();
  }
  // 有界筆記佇列：容量上限 + Error Boundary（Fix 2）
  private _notesQueue: Array<() => Promise<void>> = [];
  private _notesQueueRunning = false;
  private static readonly NOTES_QUEUE_CAP = 5;
  private static readonly HOT_STEPS = 2;    // L1: 最新 N 個 assistant turn 保留全文
  private static readonly L2_MIN_LEN = 500; // L2: 工具輸出超過此長度才去噪
  /** 最少工具呼叫數才值得觸發 LLM 背景記憶更新 */
  private static readonly LLM_MEMORY_MIN_CALLS = 3;

  public constructor(
    private readonly _callbacks: AgentExecutorCallbacks,
    private readonly _services: AgentExecutorServices
  ) {}

  public getAgentMessages(): AgentExecutorChatMessage[] {
    return this._agentMessages;
  }

  public setAgentMessages(messages: AgentExecutorChatMessage[]): void {
    this._activeMessages = messages;
    this._agentMessagesBySession[this._callbacks.getActiveSessionId()] = messages;
  }

  public getAgentMessagesBySession(): Record<string, AgentExecutorChatMessage[]> {
    return this._agentMessagesBySession;
  }

  public isAgentRunning(): boolean {
    return this._agentRunning;
  }

  private _nextRunMaxSteps: number | null = null;
  /** 下一次 handleAgent 的步數上限（一次性；Compare 模式用來限制每個模型的預算）。 */
  public setNextRunMaxSteps(n: number | null): void { this._nextRunMaxSteps = n; }

  public cancelAgent(): void {
    this._agentCancel = true;
    this._agentQueue.clear();
    this._abortController.abort();
  }

  private _queueAgentTask(task: {
    kind: 'agent' | 'coordinator';
    prompt: string;
    modelOverride?: string;
    recordToShortTerm?: boolean;
    waTriggered?: boolean;
    shadowModelOverride?: string;
  }): boolean {
    if (!this._agentRunning) return false;

    this._agentQueue.enqueue(task.prompt, task.modelOverride, {
      kind: task.kind,
      recordToShortTerm: task.recordToShortTerm,
      waTriggered: task.waTriggered,
      shadowModelOverride: task.shadowModelOverride,
      sessionId: this._callbacks.getActiveSessionId(),
    });

    const queueDepth = this._agentQueue.length;
    const label = task.kind === 'coordinator' ? '協調器' : 'Agent';
    this._callbacks.postToWebview({
      type: 'error',
      text: `${label} 已在執行中，任務已排入序列佇列，請等待完成後自動繼續。`,
    });
    this._setExpectedProgress(this._queueStatusText(queueDepth), 5);
    return true;
  }

  private async _processQueuedAgentTasks(): Promise<void> {
    if (this._agentRunning || this._agentQueueProcessing) return;
    this._agentQueueProcessing = true;
    try {
      while (this._agentQueue.length > 0) {
        const next = this._agentQueue.dequeue();
        if (!next) break;

        const task = next as QueuedTask & {
          kind?: 'agent' | 'coordinator';
          recordToShortTerm?: boolean;
          waTriggered?: boolean;
          shadowModelOverride?: string;
        };

        // 回到排隊當時的 session（先前出隊時用「現在顯示中」的 session，使用者切換分頁後任務會跑進別人的對話）
        if (task.sessionId && task.sessionId !== this._callbacks.getActiveSessionId()) {
          this._callbacks.activateSession?.(task.sessionId);
        }

        if (task.kind === 'coordinator') {
          await this.handleCoordinator(task.prompt, task.modelOverride, task.waTriggered);
        } else {
          await this.handleAgent(
            task.prompt,
            task.modelOverride,
            task.recordToShortTerm,
            task.waTriggered,
            task.shadowModelOverride,
          );
        }

        if (this._agentCancel) break;
      }
    } finally {
      this._agentQueueProcessing = false;
    }
  }

  /** `/compact` 指令：立即摘要壓縮目前 session 的 Agent 訊息（Agent 執行中不處理，避免與執行迴圈互相覆寫）。 */
  public async compactNow(): Promise<boolean> {
    if (this._agentRunning) { return false; }
    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    const urls = this._services.getOllamaUrls(cfg);
    const raw = cfg.get<string>('model') ?? '';
    const normalized = raw.startsWith('copilot/') ? `copilot::${raw.slice('copilot/'.length)}` : raw;
    const { url, model } = normalized.startsWith('copilot::') ? { url: urls[0], model: normalized } : this._services.decodeOllamaModel(normalized, urls);
    const before = this._agentMessages.length;
    await this.autoSummarizeHistory(model, url, true);
    return this._agentMessages.length !== before;
  }

  public cancelAuto(): void {
    this._autoCancel = true;
    // 自主模式正在執行某個 tick 時，一併中止該 tick（先前只設旗標，要等當前 tick 自然結束）
    if (this._autoRunning && this._agentRunning) { this.cancelAgent(); }
  }

  private _setExpectedProgress(text: string, percent: number): void {
    const pct = Math.max(0, Math.min(100, Math.round(percent)));
    this._agentProgress = pct;
    this._callbacks.postToWebview({ type: 'agentProgress', text, percent: pct });
  }

  private _queueStatusText(queueDepth: number): string {
    if (queueDepth <= 0) return '前一個任務完成後自動執行';
    return `佇列第 ${queueDepth} 個：前一個任務完成後自動執行`;
  }

  private _estimateAgentProgress(step: number, queueDepth: number): number {
    const queueBonus = queueDepth > 0 ? Math.min(20, queueDepth * 8) : 0;
    const base = 12 + Math.min(68, (step + 1) * 7);
    return Math.min(95, base + queueBonus);
  }

  // ── Coordinator + Worker 架構（claude-code 模式） ────────────────────────

  /**
   * Coordinator 模式：模型只持有 spawn_worker / coordinator_done 兩個工具，
   * 負責規劃和拆解任務。每次呼叫 spawn_worker 時，在隔離 context 內啟動一個
   * 擁有完整工具集的 Worker agent 並等待其完成，再把結果回傳給 Coordinator。
   */
  /** 解析 tool call 參數：已是物件直接用；字串則 JSON.parse；損壞（或非物件）回傳 null，由呼叫端回報錯誤而不是整輪崩潰 */
  private static _parseToolArgs(raw: unknown): Record<string, unknown> | null {
    if (raw === undefined || raw === null || raw === '') { return {}; }
    if (typeof raw === 'string') {
      try {
        const v = JSON.parse(raw) as unknown;
        return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
      } catch { return null; }
    }
    return typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  }

  /** 將歷史中自稱 Ask / 唯讀模式的 assistant 訊息改為中性占位，避免模型模仿錯誤的模式自我認知 */
  private _scrubModeConfusion(): void {
    const re = /ask\s*(mode|模式)|唯讀模式|read-?only\s*mode|切換(到|至)\s*agent\s*模式/i;
    for (const m of this._agentMessages) {
      if (m.role === 'assistant' && typeof m.content === 'string' && m.content.length < 4000 && re.test(m.content)) {
        m.content = '（先前回覆已省略）';
      }
    }
  }

  /** 可被 Stop 立即喚醒的 sleep（先前的 100 秒固定等待期間按 Stop 完全沒反應） */
  private _sleepCancelable(ms: number): Promise<void> {
    return new Promise<void>(resolve => {
      const signal = this._abortController.signal;
      if (signal.aborted) { resolve(); return; }
      const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done, { once: true });
    });
  }

  /** 前置階段（preflight / ensureModelReady / 讀取筆記…）若拋例外，`_agentRunning` 會永遠卡在 true、後續任務全部排隊不執行 → 統一在這裡保底還原 */
  private _resetRunStateAfterFailure(e: unknown): void {
    this._callbacks.log('[AgentExecutor] 執行前置階段失敗：' + (e instanceof Error ? e.message : String(e)));
    this._callbacks.postToWebview({ type: 'error', text: 'Agent 錯誤：' + (e instanceof Error ? e.message : String(e)) });
    this._agentRunning = false; this._runSessionId = null; this._runChatHistory = null; this._agentCancel = false;
    this._callbacks.setWaAgentMode(false);
    this._callbacks.postToWebview({ type: 'agentStatus', running: false });
    void this._processQueuedAgentTasks().catch(() => { /* ignore */ });
  }

  public async handleCoordinator(userPrompt: string, modelOverride?: string, waTriggered = false): Promise<void> {
    try {
      await this._handleCoordinatorInner(userPrompt, modelOverride, waTriggered);
    } catch (e) {
      if (this._agentRunning) { this._resetRunStateAfterFailure(e); } else { throw e; }
    }
  }

  private async _handleCoordinatorInner(userPrompt: string, modelOverride?: string, waTriggered = false): Promise<void> {
    if (this._queueAgentTask({ kind: 'coordinator', prompt: userPrompt, modelOverride, waTriggered })) {
      return;
    }
    this._agentRunning = true;
    this._runTools = undefined;
    try { getFileCheckpoints()?.beginRun(userPrompt); } catch { /* 還原點失敗不影響任務 */ }
    this._agentCancel = false;
    this._agentProgress = 0;
    this._callbacks.setWaAgentMode(waTriggered);
    this._abortController = new AbortController();
    this._callbacks.postToWebview({ type: 'agentStatus', running: true });
    this._setExpectedProgress('協調器開始分析…', 5);

    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    const urls = this._services.getOllamaUrls(cfg);
    const rawModel = modelOverride ?? cfg.get<string>('model') ?? 'llama3';
    const normalizedModel = rawModel.startsWith('copilot/') ? `copilot::${rawModel.slice('copilot/'.length)}` : rawModel;
    const { url: baseUrl, model } = normalizedModel.startsWith('copilot::')
      ? { url: urls[0], model: normalizedModel }
      : this._services.decodeOllamaModel(normalizedModel, urls);

    // 在任何 await 之前就鎖定「這一輪屬於哪個 session」：執行中使用者可能切換分頁，
    // 之後寫入歷史必須用這裡捕獲的引用，不能再讀 active session。
    const coordSessionId = this._callbacks.getActiveSessionId();
    const coordChatHistory = this._callbacks.getChatHistory();
    const coordLtm = this._callbacks.getLongTermMemory();
    const coordRules = this._callbacks.getProjectRules?.() ?? '';
    const coordPersona = (vscode.workspace.getConfiguration('amiAiClaw').get<string>('systemPrompt') ?? '').trim();

    await this._callbacks.ensureModelReady(baseUrl, model);

    // Coordinator 4 tools: task lifecycle + worker spawn
    const coordinatorTools = [
      {
        type: 'function',
        function: {
          name: 'create_task',
          description: 'Create a tracked task before spawning a worker. Builds a visible task plan. Returns the task_id to pass to spawn_worker.',
          parameters: {
            type: 'object',
            properties: {
              id:          { type: 'string',  description: 'Short stable identifier, e.g. "explore-auth", "implement-login" (auto-generated if omitted)' },
              description: { type: 'string',  description: 'What the worker should accomplish' },
              context:     { type: 'string',  description: 'Background info / constraints for the worker (optional)' },
            },
            required: ['description'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'list_tasks',
          description: 'Show all tasks and their current status (created/claimed/completed/failed/blocked). Call after spawning workers to review progress.',
          parameters: { type: 'object', properties: {} },
        },
      },
      {
        type: 'function',
        function: {
          name: 'spawn_worker',
          description: 'Spawn a Worker agent to execute a subtask. If you created a task with create_task, pass its id via task_id to link them.',
          parameters: {
            type: 'object',
            properties: {
              task:    { type: 'string', description: 'Clear description of the specific subtask for the worker' },
              context: { type: 'string', description: 'Optional background context or constraints for the worker' },
              task_id: { type: 'string', description: 'Optional: ID of a task created with create_task (transitions it created→claimed)' },
              role:    { type: 'string', enum: ['explorer','implementer'], description: 'Optional: explorer = read-only tools (analyse/inspect); implementer = full tool access (default)' },
            },
            required: ['task'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'coordinator_done',
          description: 'Signal that all subtasks are complete. Provide a summary of what was accomplished.',
          parameters: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: 'Summary of all completed work' },
            },
            required: ['summary'],
          },
        },
      },
    ];

    const systemPrompt = [
      '你是任務協調員（Coordinator）。你的職責是：',
      '1. 分析使用者的任務，先呼叫 create_task 建立計劃（可選，但建議）',
      '2. 使用 spawn_worker 將具體工作委派給 Worker agent（Worker 有完整工具存取）',
      '3. 收到 Worker 回傳結果後，可用 list_tasks 查看全局進度，再決定下一步',
      '4. 全部完成後呼叫 coordinator_done',
      '',
      '規則：',
      '- 你自己不執行任何工具操作，只做規劃和協調',
      '- 每個 spawn_worker 的 task 描述要清晰具體',
      '- 複雜任務可以拆成多個連續的 spawn_worker 呼叫',
      '- Worker 看不到本對話：與任務相關的先前結論、使用者偏好、長期記憶，請在 spawn_worker 的 context 欄位明確帶入',
      `- 工作區路徑：${vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd()}`,
      ...(coordPersona ? ['', '## 使用者自訂指示', coordPersona] : []),
      ...(coordLtm ? ['', '## 長期記憶', coordLtm.slice(0, 4000)] : []),
      ...(coordRules ? ['', '## Project Rules', coordRules.trim()] : []),
    ].join('\n');

    // 先前的對話（Ask / Agent 共用的 per-session 歷史）：Coordinator 過去每輪都從空白開始，等於沒有記憶。
    // 在推入本輪 user 訊息「之前」取樣，避免重複。
    const priorTurns: AgentExecutorChatMessage[] = coordChatHistory
      .slice(-12)
      .filter(m => (m.role === 'user' || m.role === 'assistant') && String(m.content ?? '').trim() !== '')
      .map(m => ({ role: m.role as 'user' | 'assistant', content: String(m.content).slice(0, 1500) }));

    const coordinatorMessages: AgentExecutorChatMessage[] = [
      { role: 'system', content: systemPrompt },
      ...priorTurns,
      { role: 'user',   content: userPrompt },
    ];
    // 本輪使用者訊息寫入共用歷史（與 handleAgent 一致），讓下一輪 / Ask 模式看得到
    coordChatHistory.push({ role: 'user', content: userPrompt });
    this._callbacks.postToWebview({ type: 'historyCount', count: coordChatHistory.length, sessionId: coordSessionId });
    let coordFinalSummary = '';

    let workerCount = 0;
    const taskStore = new TaskStore();
    const MAX_STEPS = 20;

    try {
      for (let step = 0; step < MAX_STEPS && !this._agentCancel; step++) {
        this._setExpectedProgress(`協調器執行中 (${step + 1}/${MAX_STEPS})…`, this._estimateAgentProgress(step, this._agentQueue.length));
        this._callbacks.postToWebview({ type: 'streamStart', thinking: true });
        this._postContextPercent(coordinatorMessages);

        let response: AgentExecutorChatMessage;
        try {
          if (model.startsWith('copilot::')) {
            response = await this._services.copilotChatCallWithCts(model.slice('copilot::'.length), coordinatorMessages, coordinatorTools, this._abortController.signal);
          } else if (model.startsWith('openai::')) {
            response = await this._services.openaiCompatChatCallStream(
              baseUrl, model.slice('openai::'.length), coordinatorMessages, coordinatorTools,
              (c) => this._callbacks.postToWebview({ type: 'assistantChunk', chunk: c }),
              undefined, undefined, this._abortController.signal,
            );
          } else {
            response = await this._services.ollamaChatCallStream(
              baseUrl, model, coordinatorMessages, coordinatorTools,
              undefined,
              (c) => this._callbacks.postToWebview({ type: 'assistantChunk', chunk: c }),
              undefined, this._abortController.signal,
            );
          }
        } catch (err) {
          this._callbacks.postToWebview({ type: 'streamAbort' });
          throw err;
        }

        this._callbacks.postToWebview({ type: 'streamEnd' });
        coordinatorMessages.push({ role: 'assistant', content: response.content ?? null, tool_calls: response.tool_calls });

        if (!response.tool_calls?.length) {
          // Coordinator finished without calling coordinator_done — still done
          if (!coordFinalSummary) { coordFinalSummary = String(response.content ?? ''); }
          break;
        }

        let allDone = false;
        for (const toolCall of response.tool_calls) {
          const fn = toolCall.function;
          const args = AgentExecutor._parseToolArgs(fn.arguments);
          if (args === null) {
            // 每個 tool_call 都必須有對應的 tool 訊息，否則歷史會留下孤兒 tool_calls，下一輪 API 直接拒絕
            coordinatorMessages.push({ role: 'tool', content: '錯誤：工具參數不是合法的 JSON 物件，請重新呼叫並提供正確參數。', tool_call_id: toolCall.id ?? fn.name });
            continue;
          }

          if (fn.name === 'coordinator_done') {
            const summary = String(args.summary ?? '');
            coordFinalSummary = summary;
            this._callbacks.postToWebview({ type: 'agentStep', icon: '✅', title: `協調完成：${summary.slice(0, 80)}`, fullPath: '' });
            this._callbacks.postToWebview({ type: 'taskUpdate', tasks: taskStore.getAll() });
            coordinatorMessages.push({ role: 'tool', content: 'done', tool_call_id: toolCall.id ?? fn.name });
            if (waTriggered && summary) {
              this._callbacks.notifyWaOwner?.(AgentExecutor._condenseForWa(summary));
            }
            allDone = true;
            break;
          }

          if (fn.name === 'create_task') {
            const t = taskStore.create(
              String(args.description ?? ''),
              String(args.context ?? '') || undefined,
              String(args.id ?? '') || undefined,
            );
            this._callbacks.postToWebview({ type: 'taskUpdate', tasks: taskStore.getAll() });
            coordinatorMessages.push({ role: 'tool', content: `任務 [${t.id}] 已建立：${t.description}`, tool_call_id: toolCall.id ?? fn.name });
            continue;
          }

          if (fn.name === 'list_tasks') {
            coordinatorMessages.push({ role: 'tool', content: taskStore.format(), tool_call_id: toolCall.id ?? fn.name });
            continue;
          }

          if (fn.name === 'spawn_worker') {
            workerCount++;
            const task    = String(args.task    ?? '');
            const context = String(args.context ?? '');
            const taskId  = String(args.task_id ?? '').trim();

            // Ensure task is tracked: link to existing or auto-create
            const trackId = taskId && taskStore.get(taskId)
              ? taskId
              : taskStore.create(task, context || undefined, taskId || undefined).id;
            taskStore.claim(trackId, workerCount);
            this._callbacks.postToWebview({ type: 'taskUpdate', tasks: taskStore.getAll() });
            this._callbacks.postToWebview({ type: 'agentStep', icon: '🔧', title: `Worker #${workerCount} [${trackId}]：${task.slice(0, 70)}`, fullPath: '' });

            const role = (String(args.role ?? 'implementer') === 'explorer') ? 'explorer' : 'implementer';
            const result = await this._runWorker(task, context, model, baseUrl, workerCount, role);

            const resolveStatus = result.status === 'error' ? 'failed' : result.status as 'completed' | 'failed' | 'blocked';
            taskStore.resolve(trackId, resolveStatus, result.text);
            this._callbacks.postToWebview({ type: 'taskUpdate', tasks: taskStore.getAll() });

            const preview = result.text.length > 300 ? result.text.slice(0, 300) + '…' : result.text;
            this._callbacks.postToWebview({ type: 'agentStepDone', result: preview, isError: result.status !== 'completed' });
            coordinatorMessages.push({ role: 'tool', content: result.text, tool_call_id: toolCall.id ?? fn.name });
            if (waTriggered) {
              this._callbacks.notifyWaOwner?.(AgentExecutor._condenseForWa(`[Worker #${workerCount}] ${result.text}`, 800));
            }
          }
        }

        if (allDone) break;
      }
    } catch (error) {
      this._callbacks.postToWebview({ type: 'error', text: 'Coordinator 錯誤：' + (error instanceof Error ? error.message : String(error)) });
    } finally {
      // 把本輪結論寫回共用歷史（用開始時捕獲的引用，不受執行中切換分頁影響）
      if (coordFinalSummary.trim()) {
        coordChatHistory.push({ role: 'assistant', content: coordFinalSummary.slice(0, 4000) });
        this._callbacks.postToWebview({ type: 'historyCount', count: coordChatHistory.length, sessionId: coordSessionId });
      }
      this._agentRunning = false;
      this._agentCancel = false;
      this._setExpectedProgress(this._agentQueue.length > 0 ? this._queueStatusText(this._agentQueue.length) : '任務完成', this._agentQueue.length > 0 ? 90 : 100);
      this._callbacks.setWaAgentMode(false);
      this._callbacks.postToWebview({ type: 'agentStatus', running: false });
      void this._processQueuedAgentTasks();
    }
  }

  /** Worker agent：以 CORE_TOOLS 啟動，model 可呼叫 search_tools 動態解鎖 EXTRA_TOOLS */
  private async _runWorker(
    task: string,
    context: string,
    model: string,
    baseUrl: string,
    workerIdx: number,
    role: 'explorer' | 'implementer' = 'implementer',
  ): Promise<{ text: string; status: 'completed' | 'failed' | 'blocked' | 'error' }> {
    const { LLM_TOOLS, READONLY_TOOLS, REPORT_RESULT_TOOL, SEARCH_TOOLS_TOOL, searchExtraTools } = await import('../tools/ToolRegistry');
    const { loadWorkflow, listWorkflows, buildWorkflowCoordinatorPrompt,
            createRun, loadRun, listRuns, saveRunStep, finalizeRun, cancelRun, isRunFinished } = await import('../services/WorkflowEngine');

    const projectRules = this._callbacks.getProjectRules?.() ?? '';
    const workerLtm = this._callbacks.getLongTermMemory();
    const workerPersona = (vscode.workspace.getConfiguration('amiAiClaw').get<string>('systemPrompt') ?? '').trim();
    const roleLabel = role === 'explorer' ? 'Explorer（唯讀）' : 'Implementer（可寫入執行）';
    const workerSystemPrompt = [
      `你是 Worker Agent #${workerIdx}（角色：${roleLabel}）。`,
      role === 'explorer'
        ? '你只有唯讀工具集（read/search/inspect），不能寫入、執行或 commit。'
        : '你有 CORE 工具集；如需其他工具，呼叫 search_tools(query) 找到後即可使用。',
      '你的職責：使用工具完成協調員委派的子任務，最後**必須**呼叫 report_result 回報。',
      '規則：',
      '1. 直接用工具完成任務，勿過多解說',
      '2. 完成後呼叫 report_result(status, summary, files_changed?)，summary 限 500 字',
      '3. 協調員只看 report_result 的摘要，不看工具輸出詳情',
      `工作區路徑：${vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd()}`,
      ...(workerPersona ? [`## 使用者自訂指示\n${workerPersona}`] : []),
      ...(workerLtm ? [`## 長期記憶\n${workerLtm.slice(0, 3000)}`] : []),
      ...(projectRules ? [`## Project Rules\n${projectRules.trim()}`] : []),
    ].join('\n');

    const workerMessages: AgentExecutorChatMessage[] = [
      { role: 'system', content: workerSystemPrompt },
      { role: 'user', content: context ? `任務：${task}\n\n背景：${context}` : `任務：${task}` },
    ];

    // Dynamically extended tool set — starts with LLM_TOOLS + report_result
    // explorer = read-only tools; implementer = full LLM_TOOLS
    let activeLlmTools: unknown[] = [
      ...(role === 'explorer' ? [...READONLY_TOOLS, SEARCH_TOOLS_TOOL] : LLM_TOOLS),
      REPORT_RESULT_TOOL,
    ];
    const MAX_WORKER_STEPS = 30;
    let finalText = '';
    let finalStatus: 'completed' | 'failed' | 'blocked' | 'error' = 'completed';
    let workerDone = false;

    for (let step = 0; step < MAX_WORKER_STEPS && !this._agentCancel && !workerDone; step++) {
      let response: AgentExecutorChatMessage;
      this._postContextPercent(workerMessages);
      // 單次模型呼叫 300s 上限：任何 provider 卡住時 Worker 以 error 結束，不會永遠停在 ⏳
      const WORKER_CALL_TIMEOUT_MS = 300_000;
      let _workerTimeoutHandle: ReturnType<typeof setTimeout> | undefined;
      // 每次呼叫自己的 AbortController：使用者按 Stop 或逾時時，都能真的中止底層 HTTP 請求（先前逾時只是放棄等待，請求仍在背後繼續跑）
      const callAbort = new AbortController();
      const onRunAbort = () => callAbort.abort();
      this._abortController.signal.addEventListener('abort', onRunAbort, { once: true });
      try {
        const callPromise: Promise<AgentExecutorChatMessage> = model.startsWith('copilot::')
          ? this._services.copilotChatCallWithCts(model.slice('copilot::'.length), workerMessages, activeLlmTools, callAbort.signal)
          : model.startsWith('openai::')
            ? this._services.openaiCompatChatCallStream(
                baseUrl, model.slice('openai::'.length), workerMessages, activeLlmTools,
                (c) => this._callbacks.postToWebview({ type: 'assistantChunk', chunk: c }),
                undefined, undefined, callAbort.signal,
              )
            : this._services.ollamaChatCallStream(
                baseUrl, model, workerMessages, activeLlmTools,
                undefined, (c) => this._callbacks.postToWebview({ type: 'assistantChunk', chunk: c }),
                undefined, callAbort.signal,
              );
        const timeoutPromise = new Promise<never>((_, reject) => {
          _workerTimeoutHandle = setTimeout(
            () => { callAbort.abort(); reject(new Error(`模型呼叫逾時 (>${WORKER_CALL_TIMEOUT_MS / 1000}s)`)); },
            WORKER_CALL_TIMEOUT_MS,
          );
        });
        callPromise.catch(() => { /* 逾時後的遲到 rejection 不處理 */ });
        response = await Promise.race([callPromise, timeoutPromise]);
      } catch (err) {
        return { text: `Worker 錯誤：${err instanceof Error ? err.message : String(err)}`, status: 'error' };
      } finally {
        clearTimeout(_workerTimeoutHandle);
        this._abortController.signal.removeEventListener('abort', onRunAbort);
      }

      workerMessages.push({ role: 'assistant', content: response.content ?? null, tool_calls: response.tool_calls });

      if (!response.tool_calls?.length) { finalText = response.content ?? ''; break; }

      for (const toolCall of response.tool_calls) {
        const fn = toolCall.function;
        const args = AgentExecutor._parseToolArgs(fn.arguments);
        if (args === null) {
          workerMessages.push({ role: 'tool', content: '錯誤：工具參數不是合法的 JSON 物件，請重新呼叫並提供正確參數。', tool_call_id: toolCall.id ?? fn.name });
          continue;
        }

        // ── report_result: Worker summary → Coordinator (only visible output) ──
        if (fn.name === 'report_result') {
          const status       = String(args.status ?? 'completed');
          const summary      = String(args.summary ?? '').slice(0, 500);
          const filesChanged = Array.isArray(args.files_changed) ? (args.files_changed as string[]) : [];
          const errors       = String(args.errors ?? '');
          const icon         = status === 'completed' ? '✅' : status === 'failed' ? '❌' : '⚠️';

          const parts = [`[Worker #${workerIdx} ${icon} ${status}]`, `摘要：${summary}`];
          if (filesChanged.length) parts.push(`修改檔案：${filesChanged.join(', ')}`);
          if (errors) parts.push(`錯誤：${errors}`);
          finalText = parts.join('\n');
          finalStatus = status as 'completed' | 'failed' | 'blocked';

          this._callbacks.postToWebview({ type: 'agentStepDone', result: summary.slice(0, 200), isError: status !== 'completed' });
          workerMessages.push({ role: 'tool', content: 'done', tool_call_id: toolCall.id ?? fn.name });
          workerDone = true;
          break; // exits inner for-loop; outer loop exits via !workerDone
        }

        // ── search_tools: TF-IDF deferred tool discovery ─────────────────────
        if (fn.name === 'search_tools') {
          const query = String(args.query ?? '');
          const topK = Number(args.top_k ?? 5);
          const found = searchExtraTools(query, topK);
          // Add found tools to activeLlmTools (dedup by name)
          const existing = new Set(activeLlmTools.map((t: any) => t.function?.name));
          for (const t of found) { if (!existing.has(t.function.name)) activeLlmTools.push(t); }
          const names = found.map((t: any) => t.function.name).join(', ');
          const msg = found.length > 0
            ? `找到 ${found.length} 個工具已解鎖：${names}`
            : `找不到與「${query}」相關的工具`;
          this._callbacks.postToWebview({ type: 'agentStep', icon: '🔭', title: `search_tools: ${query}`, fullPath: '' });
          this._callbacks.postToWebview({ type: 'agentStepDone', result: msg, isError: false });
          workerMessages.push({ role: 'tool', content: msg, tool_call_id: toolCall.id ?? fn.name });
          continue;
        }

        // ── workflow_list ─────────────────────────────────────────────────────
        if (fn.name === 'workflow_list') {
          const workflows = await listWorkflows();
          if (workflows.length === 0) {
            workerMessages.push({ role: 'tool', content: '（尚無已儲存的工作流程）', tool_call_id: toolCall.id ?? fn.name });
          } else {
            const lines = await Promise.all(workflows.map(async w => {
              const runs = (await listRuns(w.name)).slice(0, 3);
              const runsSummary = runs.length > 0
                ? '  最近執行: ' + runs.map(r => `${r.runId} [${r.status}] 步驟${r.currentStep}/${r.totalSteps} @${r.startedAt.slice(0,10)}`).join(', ')
                : '';
              return `• ${w.name}（${w.steps.length} 步）: ${w.description}${runsSummary}`;
            }));
            workerMessages.push({ role: 'tool', content: lines.join('\n'), tool_call_id: toolCall.id ?? fn.name });
          }
          continue;
        }

        // ── workflow_run: create/resume run, build coordinator prompt ────────
        if (fn.name === 'workflow_run') {
          const wfName        = String(args.name ?? '');
          const resumeRunId   = String(args.resume_run_id ?? '').trim();
          const wf = await loadWorkflow(wfName);
          if (!wf) {
            workerMessages.push({ role: 'tool', content: `找不到工作流程「${wfName}」，請先用 workflow_list 確認名稱`, tool_call_id: toolCall.id ?? fn.name });
          } else {
            let run = resumeRunId ? await loadRun(resumeRunId) : null;
            if (run && run.workflowName !== wfName) {
              workerMessages.push({ role: 'tool', content: `Run ID "${resumeRunId}" 屬於工作流程 "${run.workflowName}"，不是 "${wfName}"`, tool_call_id: toolCall.id ?? fn.name });
              continue;
            }
            if (run && (run.status === 'completed' || run.status === 'cancelled')) {
              workerMessages.push({ role: 'tool', content: `Run ${resumeRunId} 已 ${run.status}，無法繼續。請不傳 resume_run_id 開啟新執行`, tool_call_id: toolCall.id ?? fn.name });
              continue;
            }
            if (!run) { run = await createRun(wf); }
            // Worker 沒有 spawn_worker / coordinator_done：用 worker 版本的指示（先前回傳協調員版，Worker 照做會呼叫不存在的工具）
            const prompt = buildWorkflowCoordinatorPrompt(wf, run, true);
            workerMessages.push({ role: 'tool', content: `工作流程已載入（${wf.steps.length} 步，RunID: ${run.runId}）：\n${prompt}`, tool_call_id: toolCall.id ?? fn.name });
          }
          continue;
        }

        // ── workflow_status ──────────────────────────────────────────────
        if (fn.name === 'workflow_status') {
          const runId = String(args.run_id ?? '').trim();
          if (runId) {
            const run = await loadRun(runId);
            if (!run) { workerMessages.push({ role: 'tool', content: `找不到 Run "${runId}"`, tool_call_id: toolCall.id ?? fn.name }); continue; }
            const steps = Array.from({ length: run.totalSteps }, (_, i) => {
              const r = run.stepResults.find(s => s.stepIndex === i);
              const icon = r ? (r.status === 'completed' ? '✅' : r.status === 'failed' ? '❌' : '⏭️') : (i < run.currentStep ? '❌' : i === run.currentStep ? '⏳' : '◯');
              return `${icon} 步驟 ${i+1}${r?.summary ? ': ' + r.summary.slice(0,80) : ''}`;
            }).join('\n');
            workerMessages.push({ role: 'tool', content: `[${run.runId}] ${run.workflowName} [${run.status}] 第 ${run.currentStep}/${run.totalSteps} 步\n${steps}`, tool_call_id: toolCall.id ?? fn.name });
          } else {
            const runs = (await listRuns()).slice(0, 10);
            const lines = runs.map(r => `${r.runId} | ${r.workflowName} | [${r.status}] 步驟${r.currentStep}/${r.totalSteps} | ${r.startedAt.slice(0,16)}`).join('\n');
            workerMessages.push({ role: 'tool', content: runs.length ? lines : '無最近執行記錄', tool_call_id: toolCall.id ?? fn.name });
          }
          continue;
        }

        // ── workflow_cancel ──────────────────────────────────────────────
        if (fn.name === 'workflow_cancel') {
          const runId = String(args.run_id ?? '').trim();
          const run = await cancelRun(runId);
          const msg = run ? `✅ Run "${runId}" 已取消（完成 ${run.stepResults.length}/${run.totalSteps} 步）。可用 workflow_run(name="${run.workflowName}", resume_run_id="${runId}") 繼續。` : `找不到 Run "${runId}"`;
          workerMessages.push({ role: 'tool', content: msg, tool_call_id: toolCall.id ?? fn.name });
          continue;
        }

        // ── workflow_step_done ───────────────────────────────────────────
        if (fn.name === 'workflow_step_done') {
          const runId     = String(args.run_id    ?? '').trim();
          const stepIndex = Math.max(0, Number(args.step_index ?? 0));
          const status    = (String(args.status ?? 'completed')) as 'completed' | 'failed' | 'skipped';
          const summary   = String(args.summary ?? '').slice(0, 300);
          let run: Awaited<ReturnType<typeof saveRunStep>> = null;
          let stepError = '';
          try { run = await saveRunStep(runId, { stepIndex, status, summary, completedAt: new Date().toISOString() }); }
          catch (e) { stepError = e instanceof Error ? e.message : String(e); }
          if (stepError) {
            workerMessages.push({ role: 'tool', content: `錯誤：${stepError}`, tool_call_id: toolCall.id ?? fn.name });
          } else if (!run) {
            workerMessages.push({ role: 'tool', content: `找不到 Run "${runId}"`, tool_call_id: toolCall.id ?? fn.name });
          } else {
            // 全部步驟都有結果且沒有失敗才算完成（先前以 currentStep 判斷：最後一步失敗也會被當成完成並覆蓋 paused）
            const allDone = isRunFinished(run);
            if (allDone) { await finalizeRun(runId, 'completed'); }
            const msg = allDone
              ? `✅ Run "${runId}" 全部 ${run.totalSteps} 步已完成！請呼叫 coordinator_done 。`
              : `已記錄步驟 ${stepIndex+1} [${status}]。進度: ${run.currentStep}/${run.totalSteps} 步。`;
            workerMessages.push({ role: 'tool', content: msg, tool_call_id: toolCall.id ?? fn.name });
          }
          continue;
        }

        // ── Normal tool execution ─────────────────────────────────────────────
        this._callbacks.postToWebview({
          type: 'agentStep',
          icon: this._services.getToolIcon(fn.name),
          title: `  ↳ ${this._services.formatToolTitle(fn.name, args)}`,
          fullPath: (args.path as string) || '',
        });

        let result: string;
        try {
          result = fn.name === 'search_tools' ? await this._searchToolsMain(args) : await this._callbacks.executeTool(fn.name, args, this._abortController.signal);
        } catch (e) {
          result = '工具錯誤：' + (e instanceof Error ? e.message : String(e));
        }

        this._callbacks.postToWebview({ type: 'agentStepDone', result: result.slice(0, 300), isError: false });
        workerMessages.push({ role: 'tool', content: result, tool_call_id: toolCall.id ?? fn.name });

      }
      // 本輪所有 tool 結果都已回覆後，才加一則 user 提示（先前每個 tool 後都插一則，造成 assistant → tool → user → tool 的亂序，OpenAI / Copilot 會拒絕）
      if (workerMessages[workerMessages.length - 1]?.role === 'tool') {
        workerMessages.push({ role: 'user', content: '工具已完成，請繼續執行任務。' });
      }
    }

    return { text: finalText || '（Worker 完成但無文字輸出）', status: finalStatus };
  }

  public switchSession(sessionId: string): void {
    if (!this._agentMessagesBySession[sessionId]) {
      this._agentMessagesBySession[sessionId] = [];
    }
    this._activeMessages = this._agentMessagesBySession[sessionId];
    this._postContextPercent(this._activeMessages);
    // 先用目前已知的視窗立即顯示，再非同步重新偵測（重載後 _modelContextLength 為 0 會誤用 8000 預設門檻）
    void this.refreshContextLength().catch(() => { /* 非關鍵 */ });
  }

  public setAgentMessagesForSession(sessionId: string, messages: AgentExecutorChatMessage[]): void {
    this._agentMessagesBySession[sessionId] = messages;
    if (this._callbacks.getActiveSessionId() === sessionId) {
      this._activeMessages = messages;
    }
  }

  public clearSessionMessages(sessionId: string): void {
    const cleared: AgentExecutorChatMessage[] = [];
    this._agentMessagesBySession[sessionId] = cleared;
    if (this._callbacks.getActiveSessionId() === sessionId) {
      this._activeMessages = cleared;
    }
    // 清除會話時重置 Session Notes 狀態
    this._runtimes.delete(sessionId);
    delete this._notesCacheBySession[sessionId];
    void saveSessionNotes('', sessionId); // 該 session 的筆記一併清掉，避免之後被當成「上次進度」注入
    this._notesQueue = []; // 清除未執行的筆記更新，避免寫入已清除 session 的舊資料
    if (this._callbacks.getActiveSessionId() === sessionId) {
      this._postContextPercent();
    }
  }

  public initSessionMessages(sessionId: string): void {
    this._agentMessagesBySession[sessionId] = [];
  }

  public async handleAgent(
    userPrompt: string,
    modelOverride?: string,
    recordToShortTerm = true,
    waTriggered = false,
    shadowModelOverride?: string,
  ): Promise<void> {
    try {
      await this._handleAgentInner(userPrompt, modelOverride, recordToShortTerm, waTriggered, shadowModelOverride);
    } catch (e) {
      // 主迴圈內部已有 try/catch/finally；能走到這裡的只有迴圈之前的 await 拋出的例外
      if (this._agentRunning) { this._resetRunStateAfterFailure(e); } else { throw e; }
    }
  }

  private async _handleAgentInner(
    userPrompt: string,
    modelOverride?: string,
    recordToShortTerm = true,
    waTriggered = false,
    shadowModelOverride?: string,
  ): Promise<void> {
    if (this._queueAgentTask({
      kind: 'agent',
      prompt: userPrompt,
      modelOverride,
      recordToShortTerm,
      waTriggered,
      shadowModelOverride,
    })) {
      return;
    }

    this._agentRunning = true;
    this._runTools = undefined;
    try { getFileCheckpoints()?.beginRun(userPrompt); } catch { /* 還原點失敗不影響任務 */ }
    this._runSessionId = this._callbacks.getActiveSessionId(); // 鎖定本次執行所屬 session：執行中切換分頁不可影響寫入目標
    this._runChatHistory = this._callbacks.getChatHistory();
    if (!this._agentMessagesBySession[this._runSessionId]) { this._agentMessagesBySession[this._runSessionId] = []; }
    this._agentCancel = false;
    this._agentProgress = 0;
    this.cancelBackgroundLlm();
    this._abortController = new AbortController(); // 每次 Agent 執行取得新的 AbortController
    this._callbacks.setWaAgentMode(waTriggered);
    this._callbacks.postToWebview({ type: 'agentStatus', running: true });
    this._setExpectedProgress('Agent 開始執行…', 5);
    const agentStart = Date.now();
    HeartbeatService.getInstance().setAgentInfo({
      running: true, step: 0, model: '', shadowRunning: false,
      shadowCount: 0, lastActivity: '初始化', startedAt: agentStart,
    });

    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    const urls = this._services.getOllamaUrls(cfg);
    const rawModel = modelOverride || cfg.get<string>('model') || 'llama3';
    this._callbacks.log(`handleAgent: rawModel="${rawModel}"`);
    const normalizedModel = rawModel.startsWith('copilot/') ? `copilot::${rawModel.slice('copilot/'.length)}` : rawModel;
    let { url: baseUrl, model } = normalizedModel.startsWith('copilot::')
      ? { url: urls[0], model: normalizedModel }
      : this._services.decodeOllamaModel(normalizedModel, urls);
    let isOpenAICompat = model.startsWith('openai::');

    // 影子督促人格模型（未指定時沿用主人格）
    let shadowModel = model, shadowBaseUrl = baseUrl, shadowIsOpenAICompat = isOpenAICompat;
    if (shadowModelOverride) {
      const rawS = shadowModelOverride.startsWith('copilot/') ? `copilot::${shadowModelOverride.slice('copilot/'.length)}` : shadowModelOverride;
      const resolvedS = rawS.startsWith('copilot::') ? { url: urls[0], model: rawS } : this._services.decodeOllamaModel(rawS, urls);
      shadowModel = resolvedS.model;
      shadowBaseUrl = resolvedS.url;
      shadowIsOpenAICompat = shadowModel.startsWith('openai::');
      this._callbacks.log(`handleAgent: shadowModel="${shadowModel}" url="${shadowBaseUrl}"`);
    }

    if (!model) {
      this._callbacks.postToWebview({
        type: 'agentChunk',
        text: '\n**錯誤：Agent 模型未設定，請在 VS Code 設定中指定 amiAiClaw.model**\n',
      });
      this._agentRunning = false; this._runSessionId = null; this._runChatHistory = null;
      this._callbacks.postToWebview({ type: 'agentStatus', running: false });
      return;
    }

    // 主要模型是 openai:: 相容端點時，先探測/載入一次；失敗才嘗試 amiAiClaw.models 中的其他候選（可能是不同主機的 Ollama 模型）
    if (isOpenAICompat) {
      const preflight = await this._services.preloadOpenAiCompatModel(baseUrl, model.slice('openai::'.length));
      if (!preflight.ok) {
        this._callbacks.log(`handleAgent: 主要模型 preflight 失敗 (${baseUrl}): ${preflight.reason}`);
        const candidates = (cfg.get<string[]>('models') ?? []).filter((m) => m && m !== rawModel && m !== normalizedModel);
        let switched = false;
        for (const candidate of candidates) {
          const candNorm = candidate.startsWith('copilot/') ? `copilot::${candidate.slice('copilot/'.length)}` : candidate;
          const resolved = candNorm.startsWith('copilot::') ? { url: urls[0], model: candNorm } : this._services.decodeOllamaModel(candNorm, urls);
          if (resolved.model.startsWith('openai::')) {
            const r = await this._services.preloadOpenAiCompatModel(resolved.url, resolved.model.slice('openai::'.length));
            if (!r.ok) { this._callbacks.log(`handleAgent: 候選 ${candidate} 也失敗: ${r.reason}`); continue; }
          }
          baseUrl = resolved.url; model = resolved.model; isOpenAICompat = model.startsWith('openai::');
          switched = true;
          this._callbacks.log(`handleAgent: 已切換候選模型 model="${model}" url="${baseUrl}"`);
          this._callbacks.postToWebview({ type: 'agentStepProgress', text: `⚠️ 主要模型無法使用，改用 ${model.replace(/^openai::/, '')} 繼續…` });
          break;
        }
        if (!switched) {
          this._callbacks.postToWebview({ type: 'error', text: `Agent 錯誤：主要模型無法使用（${preflight.reason}），amiAiClaw.models 中沒有其他可用候選` });
          this._agentRunning = false; this._runSessionId = null; this._runChatHistory = null;
          this._callbacks.postToWebview({ type: 'agentStatus', running: false });
          return;
        }
      }
    }

    this._callbacks.log(`handleAgent: decoded model="${model}" url="${baseUrl}"`);
    await this._callbacks.ensureModelReady(baseUrl, model);

    // 查詢 context window（有 5 分鐘快取）；每次都重新取得，才能跟上「切換模型 / 修改 numCtx」，
    // 否則 _modelContextLength 會永遠停在第一次的值，壓縮門檻與 UI 百分比全部失準。
    await this._detectContextLength(baseUrl, model);
    // 小 context（≤16384）時跳過大型注入以避免 token 超限
    const _smallCtx = this._modelContextLength > 0 && this._modelContextLength <= 16384;

    // 空歷史、或還原後第一則不是 system（舊版持久化會把 system prompt 切掉）→ 都必須重建 system prompt
    if (this._agentMessages.length === 0 || this._agentMessages[0].role !== 'system') {
      const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
      const folderList = workspaceFolders.map((folder) => folder.uri.fsPath).join(', ') || process.cwd();
      const activeEditor = vscode.window.activeTextEditor;
      const activeFile = activeEditor?.document.uri.fsPath ?? '';
      const openFiles = vscode.workspace.textDocuments
        .filter((document) => !document.isUntitled && document.uri.scheme === 'file')
        .map((document) => document.uri.fsPath);

      // 自動附帶作用中檔案內容（可由設定關閉；小 context 時跳過）
      const cfgAuto = vscode.workspace.getConfiguration('amiAiClaw');
      const autoInclude = cfgAuto.get<boolean>('autoIncludeActiveFile', true);
      const maxBytes = Math.max(1024, Math.min(64 * 1024, (cfgAuto.get<number>('autoIncludeActiveMaxKb', 16) || 16) * 1024));
      let activeFileBlock = '';
      if (!_smallCtx && autoInclude && activeEditor && !activeEditor.document.isUntitled && activeEditor.document.uri.scheme === 'file') {
        const raw = activeEditor.document.getText();
        const lang = activeEditor.document.languageId || '';
        const text = raw.length > maxBytes
          ? raw.slice(0, maxBytes) + `\n…（內容已截斷至 ${Math.floor(maxBytes / 1024)}KB，原始 ${Math.round(raw.length / 1024)}KB；如需完整內容請呼叫 read_file）`
          : raw;
        activeFileBlock = `\n\n## 作用中檔案內容（自動附帶）\n\`\`\`${lang}\n${text}\n\`\`\``;
      } else if (_smallCtx && autoInclude) {
        this._callbacks.log(`handleAgent: smallCtx(${this._modelContextLength}), skip activeFileBlock`);
      }

      // 深度解析：當 contextDepth 為 outline / full 時（小 context 時強制跳過）
      let workspaceDigestBlock = '';
      try {
        const depth = getCurrentContextDepth();
        if (!_smallCtx && depth !== 'file') {
          const digest = await buildWorkspaceDigest({
            depth,
            // full 與 outline 用各自的容量上限（deepAnalysisMaxKb 先前完全沒被讀取，tooltip 宣稱它保護 full 模式是假的）
            maxTotalKb: Math.max(8, depth === 'full' ? cfgAuto.get<number>('deepAnalysisMaxKb', 64) : cfgAuto.get<number>('outlineMaxKb', 24)),
            modelContextLength: this._modelContextLength,
            onProgress: (msg) => this._callbacks.postToWebview({ type: 'agentStepProgress', text: msg }),
          });
          if (digest.text) {
            workspaceDigestBlock = `\n\n${digest.text}`;
            this._callbacks.postToWebview({
              type: 'agentStepProgress',
              text: `🔬 深度解析（${depth}）：注入 ${digest.fileCount} 檔 / ${fmtSize(digest.bytes)} / ${digest.durationMs}ms${digest.truncated ? '（已截斷）' : ''}`,
            });
          }
        }
      } catch (e: unknown) {
        this._callbacks.log(`buildWorkspaceDigest failed: ${(e as Error)?.message ?? e}`);
      }

      this._callbacks.clearAgentTodos();
      const ltm = this._callbacks.getLongTermMemory();
      const projectRules = this._callbacks.getProjectRules?.() ?? '';
      // Session Notes：載入上次筆記（若有），注入 system prompt 讓模型知道上次進度
      const sessionNotes = await this._callbacks.getSessionNotes(this._sessionKey());
      if (sessionNotes) {
        this._sessionNotesCache = sessionNotes;
        this._callbacks.log(`[SessionNotes] 注入上次筆記（${sessionNotes.length} bytes）`);
      }
      // 先前任務紀錄：讓新聊天知道此工作區最近做過哪些任務
      let recentTasks = '';
      try { recentTasks = formatTaskHistoryForPrompt(await loadTaskHistory()); } catch { /* 非致命 */ }
      const permissionMode: PermissionMode = cfg.get<boolean>('agentAutoApproveWrite', false)
        ? 'yolo'
        : isAutoPilotActive() ? 'autopilot' : 'manual';
      const systemPromptMessage: AgentExecutorChatMessage = {
        role: 'system',
        content: buildAgentSystemPrompt({
          folderList,
          activeFile,
          openFiles,
          activeFileBlock,
          workspaceDigestBlock,
          longTermMemory: ltm,
          projectRules: projectRules || undefined,
          persona: (cfg.get<string>('systemPrompt') ?? '').trim() || undefined,
          sessionNotes: sessionNotes || undefined,
          recentTasks: recentTasks || undefined,
          permissionMode,
        }),
      };
      // 還原的歷史（已有 user/assistant 但缺 system）必須把 system 插在最前面，而不是接在最後
      if (this._agentMessages.length === 0) { this._agentMessages.push(systemPromptMessage); }
      else { this._agentMessages.unshift(systemPromptMessage); }
    } else {
      // 後續回合：原始 system prompt 已被推入 context 很久，弱模型（如 Qwen3 小參數量）容易因注意力衰減
      // 誤以為自己切回 Ask / 唯讀模式。每個新回合補一句簡短提醒（recency bias），並先移除舊提醒避免逐回合累積。
      for (let i = this._agentMessages.length - 1; i >= 0; i--) {
        const m = this._agentMessages[i];
        if (typeof m.content === 'string' && m.content.startsWith(MODE_REMINDER_PREFIX)) { this._agentMessages.splice(i, 1); }
      }
      // 清除歷史中「自稱 Ask / 唯讀模式」的舊 assistant 回覆：模型會模仿自己先前的話，一次誤判就會一路延續
      this._scrubModeConfusion();
      // 每回合重新計算權限模式（使用者可能中途切換 auto-approve / AutoPilot；原本的 system prompt 只在第一回合建立，之後就過期了）。
      // 提醒改用 user 角色：部分 chat template（vLLM + Mistral / Gemma）不接受「非開頭的 system 訊息」。
      const reminderPermission: PermissionMode = cfg.get<boolean>('agentAutoApproveWrite', false) ? 'yolo' : isAutoPilotActive() ? 'autopilot' : 'manual';
      this._agentMessages.push({
        role: 'user',
        content: MODE_REMINDER_PREFIX + '你目前仍處於 AGENT 執行模式，不是 Ask / 唯讀模式，也沒有人要求你切換模式。請直接呼叫工具完成任務，不得以「模式限制」為由拒絕、詢問是否可以執行、或把步驟教給使用者自己做。若確實需要使用者決定，請呼叫 ask_user 工具，不要用純文字詢問。\n' + buildPermissionModeNote(reminderPermission),
      });
    }

    // 每個回合都更新任務描述 / 當前目標（筆記 Task、Current State 與壓縮快照用）；
    // 先前只在新聊天第一回合記錄，後續任務的筆記仍指向第一個任務，且 taskGoal 從未被設定。
    this._sessionTaskDescription = userPrompt.slice(0, 400);
    this._carryover.setTaskGoal(userPrompt.replace(/\s+/g, ' ').trim().slice(0, 200));
    // 本輪任務（供督促訊息引用）：不可從歷史「找最近的 user 訊息」——那會撈到上一則督促訊息，
    // 文字逐輪巢狀（「工具已完成，請繼續執行任務：工具已完成…」），十幾步後真正的任務文字就消失了。
    const currentTaskText = userPrompt.replace(/\s+/g, ' ').trim().slice(0, 200);

    const expandedPrompt = this._callbacks.expandFileMentions
      ? await this._callbacks.expandFileMentions(userPrompt)
      : userPrompt;
    // 注入與本次需求相關的主題記憶（Ask 模式早就有；Agent 模式過去只看得到 MEMORY.md 索引文字，看不到記憶本體）
    let relevantMemoryBlock = '';
    try {
      const relevant = await findRelevantMemories(userPrompt, 3);
      if (relevant.length > 0) {
        relevantMemoryBlock = '\n\n【相關長期記憶（依本次需求自動帶入，僅供參考）】\n'
          + relevant.map(m => `- ${m.path}\n${m.excerpt.slice(0, 800)}`).join('\n\n');
      }
    } catch { /* 非致命 */ }
    this._agentMessages.push({ role: 'user', content: expandedPrompt + relevantMemoryBlock });
    if (recordToShortTerm) {
      const chatHistory = this._runChatHistory ?? this._callbacks.getChatHistory();
      chatHistory.push({ role: 'user', content: userPrompt });
      this._callbacks.postToWebview({
        type: 'historyCount',
        count: chatHistory.length,
        sessionId: this._runSessionId ?? this._callbacks.getActiveSessionId(),
      });
    }

    let _waLastFinalText = ''; // tracks last agent answer for auto WA reply
    let _agentFailed = false;
    let _lastFinalAnswer = '';
    const _toolCallsAtStart = this._sessionToolCallCount;
    try {
      this._shadowInterventions = 0;
        this._shadowJustInjected = false;
      let _jsonToolErrRetries = 0; // retry counter for malformed tool-call JSON from Ollama
      let _forcedContinues = 0;    // 「有未完成 todo 就強制續跑」的次數；過期 / 無法完成的 todo 不能讓 agent 無限燒 token
      const MAX_TRANSIENT_RETRIES = 4;   // 連線中斷 / 逾時 / runner 重啟：指數退避，最多重試次數
      let _transientRetries = 0;
      let _ctxRetries = 0;               // context 超出後「壓縮再重試」次數
      let _emptyRetries = 0;             // 模型回覆完全空白的重試次數
      let _thinkOnlyRetries = 0;         // 只有思考沒有結論的督促次數
      let _truncContinues = 0;           // 截斷後自動續寫次數
      const _repeatStopAt = Math.max(0, Number(vscode.workspace.getConfiguration('amiAiClaw').get<number>('agentRepeatStopAt', 0)) || 0);
      const _repeat = new ToolRepeatDetector(4, _repeatStopAt, 12);
      let _repeatStop = false;
      let _finishedNormally = false;
      let _lastStep = 0;
      const _maxSteps = this._nextRunMaxSteps ?? Math.max(10, Number(vscode.workspace.getConfiguration('amiAiClaw').get<number>('agentMaxSteps', 500)) || 500);
      this._nextRunMaxSteps = null;
      for (let step = 0; step < _maxSteps && !this._agentCancel; step++) {
        _lastStep = step;
        this._setExpectedProgress(`Agent 執行中 (${step + 1} 輪)…`, this._estimateAgentProgress(step, this._agentQueue.length));
        let response: AgentExecutorChatMessage | undefined;
        const isOllama = !model.startsWith('copilot::') && !isOpenAICompat;
        this._callbacks.log(`[Agent step=${step}] model="${model}" isOpenAI=${isOpenAICompat} isOllama=${isOllama} msgs=${this._agentMessages.length}`);
        HeartbeatService.getInstance().setAgentInfo({ step, model, lastActivity: `step ${step} 請求中` });
        await this.autoSummarizeHistory(model, baseUrl);
        this._postContextPercent();

        if (isOllama || isOpenAICompat) {
          this._callbacks.postToWebview({ type: 'streamStart', thinking: true });
        }
        let _thinkStartTs = 0;
        let _thinkHasText = false;
        let _thinkTimerId: ReturnType<typeof setInterval> | undefined;
        const THINK_NUDGE_MS = 90_000;
        // 等待首個 token 的進度提示：模型載入或處理很長的 prompt 時，可能很久沒有任何輸出，
        // 先前只有「收到第一個思考片段之後」才有計時提示，這段靜默期畫面完全沒有變化。
        const _waitStartTs = Date.now();
        let _waitTimerId: ReturnType<typeof setInterval> | undefined;
        const _clearWait = () => { if (_waitTimerId) { clearInterval(_waitTimerId); _waitTimerId = undefined; } };

        const onThinkChunk = (isOllama || isOpenAICompat)
          ? (chunk: string) => {
              _clearWait();
              if (!_thinkStartTs) {
                _thinkStartTs = Date.now();
                this._callbacks.log(`[Agent onThinkChunk] first chunk len=${chunk.length} model=${model}`);
                _thinkTimerId = setInterval(() => {
                  if (!_thinkHasText) {
                    const sec = Math.round((Date.now() - _thinkStartTs) / 1000);
                    this._callbacks.postToWebview({ type: 'agentStepProgress', text: `\uD83E\uDD14 LLM 思考中\u2026 (${sec} 秒)` });
                  }
                }, 15_000);
              }
              this._callbacks.postToWebview({ type: 'thinkChunk', chunk, model });
            }
          : undefined;
        const onTextChunk = (isOllama || isOpenAICompat)
          ? (chunk: string) => {
              _clearWait();
              if (!_thinkHasText) {
                _thinkHasText = true;
                if (_thinkTimerId) { clearInterval(_thinkTimerId); _thinkTimerId = undefined; }
              }
              this._callbacks.postToWebview({ type: 'assistantChunk', chunk });
            }
          : undefined;
        const onStats = (isOllama || isOpenAICompat)
          ? (tokens: number, tps: number, usage?: { input: number; output: number }) => {
              this._callbacks.postToWebview({ type: 'streamStats', tokens, tps });
              this._callbacks.trackUsage(model, tokens, '', false, usage?.input, usage?.output);
            }
          : undefined;
        const openAiModel = isOpenAICompat ? model.slice('openai::'.length) : model;

        if (isOllama || isOpenAICompat) {
          _waitTimerId = setInterval(() => {
            const sec = Math.round((Date.now() - _waitStartTs) / 1000);
            this._callbacks.postToWebview({ type: 'agentStepProgress', text: `⏳ 等待模型回應… (${sec} 秒；載入模型或處理長上下文時可能較久)` });
          }, 15_000);
        }

        const requestTools = await this._toolsForRequest();
        try {
          this._callbacks.log(`[Agent step=${step}] calling ${isOpenAICompat ? 'openaiCompat' : isOllama ? 'ollama' : 'copilot'} url=${baseUrl}`);
          response = model.startsWith('copilot::')
            ? await this._services.copilotChatCallWithCts(model.slice('copilot::'.length), this._agentMessages, requestTools, this._abortController.signal)
            : isOpenAICompat
              ? await this._services.openaiCompatChatCallStream(baseUrl, openAiModel, this._agentMessages, requestTools, onTextChunk, onStats, onThinkChunk, this._abortController.signal)
              : await this._services.ollamaChatCallStream(baseUrl, model, this._agentMessages, requestTools, onThinkChunk, onTextChunk, onStats, this._abortController.signal);

          if (response && !isOllama && !isOpenAICompat) {
            this._callbacks.trackUsage(
              model,
              Math.ceil(this._services.estimateTokens(response.content ?? '')),
              this._services.getCopilotMultiplierById(model.slice('copilot::'.length))
            );
          }
        } catch (error) {
          // 任何離開這個 catch 的路徑（break / continue / throw）都要先清掉思考計時器，
          // 否則 setInterval 會永遠每 15 秒貼一次「LLM 思考中…」
          if (_thinkTimerId) { clearInterval(_thinkTimerId); _thinkTimerId = undefined; }
          _clearWait();
          if (isOllama || isOpenAICompat) {
            this._callbacks.postToWebview({ type: 'streamAbort' });
          }
          // 使用者按 Stop → 底層請求被中止而 reject：靜默結束，不當成錯誤
          if (this._agentCancel) { break; }
          _clearWait();
          const message = error instanceof Error ? error.message : String(error);
          const _restartStream = () => {
            if (isOllama || isOpenAICompat) { this._callbacks.postToWebview({ type: 'streamStart', thinking: true }); }
          };
          if (/does not support tools/i.test(message)) {
            this._callbacks.postToWebview({
              type: 'error',
              text: `模型 ${model} 不支援工具呼叫（tools API）。\nAgent 模式需要支援 tools 的模型，例如：qwen2.5:7b、llama3.1:8b、mistral-nemo。\n請在 AmiClaw 設定中更換模型。`,
            });
            break;
          }
          if (/invalid tool call|unexpected end of json|malformed.*tool|tool.*json|json.*parse/i.test(message) && _jsonToolErrRetries < 5) {
            // 模型自己產生了壞掉的 tool-call JSON：不是限流，不需要久等。短暫退避後重試（取樣有隨機性，通常下一次就正常）
            const wait = backoffMs(_jsonToolErrRetries, 2000, 15000);
            _jsonToolErrRetries++;
            this._callbacks.log(`[Agent] Ollama tool-call JSON 錯誤，第 ${_jsonToolErrRetries}/5 次重試，等待 ${Math.round(wait / 1000)}s… (${message.slice(0, 120)})`);
            this._callbacks.postToWebview({ type: 'agentStepProgress', text: `⚠️ 模型 tool-call JSON 格式錯誤，${Math.round(wait / 1000)}s 後重試 (${_jsonToolErrRetries}/5)…` });
            await this._sleepCancelable(wait);
            if (this._agentCancel) break;
            _restartStream();
            continue;
          }
          if (/no user query found/i.test(message)) {
            // Qwen3/Llama4 Jinja template requires a user message; inject one and retry
            this._callbacks.log(`[Agent] Jinja 模板缺少 user 訊息，注入繼續指令重試`);
            this._callbacks.postToWebview({ type: 'agentStepProgress', text: '⚠️ 模型要求 user 訊息，注入繼續指令重試…' });
            const lastUser = [...this._agentMessages].reverse().find(m => m.role === 'user');
            const task = typeof lastUser?.content === 'string' ? lastUser.content.slice(0, 200) : '';
            this._agentMessages.push({ role: 'user', content: `請根據工具結果繼續執行任務：${task || '根據上下文繼續'}` });
            _restartStream();
            continue;
          }
          if (isContextOverflowError(message) && this._agentMessages.length > 4 && _ctxRetries < 2) {
            // 強制壓縮（先前不帶 force：歷史低於門檻時什麼都不做，重試必然再失敗），之後回到迴圈頂端用正常的 try/catch 重新呼叫
            _ctxRetries++;
            this._callbacks.postToWebview({ type: 'agentStepProgress', text: `⚠️ context 超出上限，壓縮歷史後重試 (${_ctxRetries}/2)…` });
            await this.autoSummarizeHistory(model, baseUrl, true);
            _restartStream();
            continue;
          }
          if (isTransientLlmError(message) && _transientRetries < MAX_TRANSIENT_RETRIES) {
            // 連線中斷 / 逾時 / runner 重啟：先前這類錯誤會直接 throw 結束整個任務
            const wait = backoffMs(_transientRetries);
            _transientRetries++;
            this._callbacks.log(`[Agent] 暫時性錯誤，第 ${_transientRetries}/${MAX_TRANSIENT_RETRIES} 次重試，等待 ${Math.round(wait / 1000)}s：${message.slice(0, 160)}`);
            this._callbacks.postToWebview({ type: 'agentStepProgress', text: `⚠️ 模型連線問題（${message.slice(0, 60)}），${Math.round(wait / 1000)}s 後重試 (${_transientRetries}/${MAX_TRANSIENT_RETRIES})…` });
            await this._sleepCancelable(wait);
            if (this._agentCancel) break;
            _restartStream();
            continue;
          }
          throw error;
        }

        // 清除思考計時器（正常輸出或錯誤均清除）
        if (_thinkTimerId) { clearInterval(_thinkTimerId); _thinkTimerId = undefined; }
        _clearWait();
        if (response) { _transientRetries = 0; _ctxRetries = 0; }

        if (!response) {
          if (isOllama || isOpenAICompat) {
            this._callbacks.postToWebview({ type: 'streamAbort' });
          }
          break;
        }

        if (response.tool_calls && response.tool_calls.length > 0) {
          _emptyRetries = 0; _thinkOnlyRetries = 0;
          if (isOllama || isOpenAICompat) {
            this._callbacks.postToWebview({ type: 'streamAbort' });
          }
          this._agentMessages.push({ role: 'assistant', content: response.content ?? null, tool_calls: response.tool_calls });

          // 督促用的 user 訊息先暫存，等「所有 tool 結果」都回覆完才一起加入：
          // 先前夾在 tool 結果之間（assistant → tool → user → tool），OpenAI / Copilot 會以訊息順序錯誤拒絕
          const pendingNudges: string[] = [];
          for (const toolCall of response.tool_calls) {
            const fn = toolCall.function;
            // 使用者已按 Stop：本輪剩餘的 tool call 不再執行（但仍要回覆 tool 訊息以維持歷史配對完整）
            if (this._agentCancel) {
              this._agentMessages.push({ role: 'tool', content: '（使用者已取消，未執行）', tool_call_id: toolCall.id ?? fn.name });
              continue;
            }
            const args = AgentExecutor._parseToolArgs(fn.arguments);
            if (args === null) {
              this._agentMessages.push({ role: 'tool', content: '錯誤：工具參數不是合法的 JSON 物件（可能被截斷），請重新呼叫並提供正確參數。', tool_call_id: toolCall.id ?? fn.name });
              continue;
            }
            // 重複呼叫偵測：同一工具＋同樣參數在近 12 次內出現 4 次起每次都提醒改變做法（預設只提醒；設定 agentRepeatStopAt > 0 才會中止）
            const _rep = _repeat.record(fn.name, args);
            if (_rep.verdict === 'stop') {
              this._agentMessages.push({ role: 'tool', content: `錯誤：你已重複呼叫 ${fn.name}（相同參數）${_rep.count} 次，任務已中止以避免無限迴圈。`, tool_call_id: toolCall.id ?? fn.name });
              _repeatStop = true;
              continue;
            }
            if (_rep.verdict === 'warn') {
              // 只提醒、不中止：次數越多語氣越強，並讓使用者在畫面上看到模型被提醒了
              const strong = _rep.count >= 8;
              pendingNudges.push(`你已用相同參數重複呼叫 ${fn.name} ${_rep.count} 次，結果不會改變。` + (strong
                ? '你很可能陷入迴圈：請立刻停止這個動作，重新檢視目標與先前的工具結果，換一個完全不同的做法；若確實無法完成，請直接說明卡在哪裡並結束。'
                : '請改用不同的方法或參數；若確認無法完成，請直接說明原因並結束。'));
              this._callbacks.postToWebview({ type: 'agentStepProgress', text: `⚠️ 偵測到 ${fn.name} 重複呼叫 ${_rep.count} 次，已提醒模型換個做法` });
            }
            this._callbacks.postToWebview({
              type: 'agentStep',
              icon: this._services.getToolIcon(fn.name),
              title: this._services.formatToolTitle(fn.name, args),
              fullPath: (args.path as string) || (args.command as string) || '',
            });

            const _toolStartTs = Date.now();
            let _stallTimerId: ReturnType<typeof setTimeout> | undefined;
            if (AgentExecutor.STALL_MONITORED_TOOLS.has(fn.name)) {
              _stallTimerId = setTimeout(() => {
                const sec = Math.round((Date.now() - _toolStartTs) / 1000);
                this._callbacks.postToWebview({ type: 'agentStepProgress', text: `⏳ ${fn.name} 執行中 (${sec}s)…` });
              }, AgentExecutor.TOOL_STALL_MS);
            }
            let result: string;
            let isError = false;
            try {
              result = fn.name === 'search_tools' ? await this._searchToolsMain(args) : await this._callbacks.executeTool(fn.name, args, this._abortController.signal);
            } catch (error) {
              result = '錯誤：' + (error instanceof Error ? error.message : String(error));
              isError = true;
            } finally {
              if (_stallTimerId !== undefined) { clearTimeout(_stallTimerId); _stallTimerId = undefined; }
            }
            const _toolElapsedMs = Date.now() - _toolStartTs;

            if (vscode.workspace.getConfiguration('amiAiClaw').get<boolean>('filterSensitiveInfo', true)) {
              result = this._services.filterSensitiveInfo(result);
            }

            this._callbacks.trackUsage(model, 0, '', true);

            // ── Carry-over 追蹤（仿 OpenHarness _record_tool_carryover）──
            this._carryover.track(fn.name, args, result, isError);

            // ── Session Notes：記錄錯誤 + 每 N 次工具呼叫自動儲存筆記 ──
            this._sessionToolCallCount++;
            if (isError) {
              this._sessionRecentErrors.push(`[${fn.name}] ${result.slice(0, 160)}`);
              if (this._sessionRecentErrors.length > 10) this._sessionRecentErrors.shift();
            }
            if (shouldUpdateNotes(this._sessionToolCallCount)) {
              const notesKey = this._sessionKey();
              const notes = buildSessionNotes(
                {
                  carryover: this._carryover.getState(),
                  taskDescription: this._sessionTaskDescription,
                  toolCallCount: this._sessionToolCallCount,
                  recentErrors: this._sessionRecentErrors,
                },
                this._sessionNotesCache,
              );
              this._sessionNotesCache = notes;
              this._enqueueNotes(() => this._callbacks.onSessionNotesUpdate(notes, notesKey));
            }

            const preview = result.length > 400 ? `${result.slice(0, 400)}\n…（已截斷）` : result;
            this._callbacks.postToWebview({ type: 'agentStepDone', result: preview, isError });
            this._agentMessages.push({ role: 'tool', content: result, tool_call_id: toolCall.id ?? fn.name });

            // 大型檔案讀取後注入分析指令，避免 LLM 拿到大量資料後放棄不分析
            const isReadTool = ['read_file', 'read_file_smart', 'read_files', 'read_workspace'].includes(fn.name);
            if (isReadTool && result.length > 2000) {
              pendingNudges.push(`以上是工具回傳的檔案內容。請立即根據內容完成任務：${currentTaskText}\n\n**不要描述你能做什麼，直接分析並給出結論。**`);
            }
            // 工具停頓督促：完成後耗時超過門檻，注入催促訊息防止 agent 停滯
            if (AgentExecutor.STALL_MONITORED_TOOLS.has(fn.name) && _toolElapsedMs > AgentExecutor.TOOL_STALL_MS && !isError) {
              const stallSec = Math.round(_toolElapsedMs / 1000);
              this._callbacks.log(`[StallMonitor] ${fn.name} 耗時 ${stallSec}s，注入催促`);
              pendingNudges.push(`上一個工具 ${fn.name} 花了 ${stallSec} 秒才完成。結果已就緒，請立即繼續執行任務，禁止重複呼叫相同工具讀取已取得的資料。`);
            }

            if (recordToShortTerm) {
              const chatHistory = this._runChatHistory ?? this._callbacks.getChatHistory();
              chatHistory.push({ role: 'assistant', content: preview });
              this._callbacks.postToWebview({
                type: 'historyCount',
                count: chatHistory.length,
                sessionId: this._runSessionId ?? this._callbacks.getActiveSessionId(),
              });
            }
          }
          if (_repeatStop) {
            this._callbacks.postToWebview({ type: 'error', text: 'Agent 已中止：偵測到重複呼叫相同工具與參數（疑似陷入迴圈）。請調整任務描述，或換一個模型再試。' });
            break;
          }
          for (const nudge of pendingNudges) { this._agentMessages.push({ role: 'user', content: nudge }); }
          // Qwen3/Llama4 Jinja templates require a user message; inject one if last is 'tool'
          if (this._agentMessages[this._agentMessages.length - 1]?.role === 'tool') {
            this._agentMessages.push({ role: 'user', content: `工具已完成，請繼續執行任務：${currentTaskText || '根據上下文繼續'}` });
          }
          continue;
        }

        const rawText = response.content ?? '';
        const thinkContent = response.thinking ?? (() => {
          const match = rawText.match(/^<think>([\s\S]*?)<\/think>\s*/);
          return match ? match[1].trim() : '';
        })();
        const text = thinkContent ? rawText.replace(/^<think>[\s\S]*?<\/think>\s*/, '') : rawText;

        // 完全空白（沒有文字、沒有思考、沒有 tool call）：先前沒有任何分支處理，會直接 break 讓任務靜默結束
        if (isEmptyModelResponse(text, thinkContent, 0)) {
          this._callbacks.postToWebview({ type: 'streamEnd' });
          if (_emptyRetries < 3) {
            const wait = backoffMs(_emptyRetries, 2000, 10000);
            _emptyRetries++;
            this._callbacks.log(`[Agent step=${step}] 模型回覆空白，第 ${_emptyRetries}/3 次重試（等待 ${Math.round(wait / 1000)}s）`);
            this._callbacks.postToWebview({ type: 'agentStepProgress', text: `⚠️ 模型回覆空白，${Math.round(wait / 1000)}s 後重試 (${_emptyRetries}/3)…` });
            await this._sleepCancelable(wait);
            if (this._agentCancel) break;
            // 不把空的 assistant 訊息放進歷史；補一則 user 提示改變輸入，避免再得到同樣的空輸出
            this._agentMessages.push({ role: 'user', content: '你上一輪沒有輸出任何內容。請根據目前的工具結果與任務繼續：需要資訊就呼叫工具，否則直接給出結論。' });
            continue;
          }
          this._callbacks.postToWebview({ type: 'error', text: '模型連續 3 次回覆空白，Agent 已停止。常見原因：對話超出 context 視窗（可調低 amiAiClaw.numCtx 以外的內容或開新對話）、VRAM 不足、或模型不支援 tools。請換一個模型或開新對話後再試。' });
          break;
        }
        _emptyRetries = 0;

        // 思考完成但無文字輸出：督促 LLM 根據思考結果直接給出結論
        if (isOllama && !text.trim() && thinkContent.trim() && _thinkOnlyRetries++ < 3) {
          this._callbacks.postToWebview({ type: 'streamEnd' });
          this._callbacks.postToWebview({ type: 'agentStepProgress', text: '\uD83E\uDD14 思考完成但無文字輸出，督促 LLM 給出結論…' });
          this._agentMessages.push({
            role: 'user',
            content: `你的推理過程（${thinkContent.length} 字）尚未產生任何回答。請根據你的推理立即給出完整結論，不要重新思考。`,
          });
          continue;
        }
        // 思考時間過長（有文字但思考超連 THINK_NUDGE_MS）：下一輪加速指示
        if (isOllama && _thinkStartTs && !_thinkHasText && Date.now() - _thinkStartTs > THINK_NUDGE_MS) {
          const thinkSec = Math.round((Date.now() - _thinkStartTs) / 1000);
          this._callbacks.log(`[ThinkMonitor] 思考耗時 ${thinkSec} 秒，下輪注入決斷提示`);
          this._agentMessages.push({
            role: 'user',
            content: `上一輪你思考了 ${thinkSec} 秒才給出回答。請更快作出決斷，總筐引用了足夠資訊即可立即輸出結論。`,
          });
        }

        // ── 截斷偵測：finish_reason/done_reason=length，自動續寫 ──
        if (response.truncated && text.trim() && _truncContinues++ < 5) {
          this._callbacks.log(`AgentExecutor: 偵測到截斷回覆（step=${step}），注入續寫指令`);
          this._callbacks.postToWebview({ type: 'agentStepProgress', text: '✂️ 回覆被截斷，自動續寫…' });
          // 先保留被截斷的 assistant 內容，續寫指令才有可接續的上下文
          this._agentMessages.push({ role: 'assistant', content: rawText });
          this._agentMessages.push({ role: 'user', content: '你的回覆被 token 上限截斷了，請從剛才的中斷處繼續輸出，不要重複已說過的內容。' });
          continue;
        }

        // ── 拒絕/謙遜偵測：模型說「無法執行」但應直接呼叫工具時，自動注入強制指令重試 ──
        if (isRefusalResponse(text) && (step < 3 || /ask\s*(mode|模式)|唯讀模式|read-?only\s*mode|切換(到|至)\s*agent/i.test(text))) {
          this._callbacks.log(`AgentExecutor: 偵測到拒絕回覆（step=${step}），注入強制工具指令`);
          // 注意：此處 assistant 訊息尚未 push（見下方 tokenEstimate 之後），不可 pop()，
          // 否則會刪掉使用者任務或上一筆 tool result。
          const toolReminder = step === 0
            ? '你剛才的回答像是在 Ask（問答）模式：給使用者建議、列出步驟，或說「你可以執行…」。這是錯誤的。'
              + '\n\n你現在在 **Agent 模式**，必須自己呼叫工具執行任務，不得指示使用者去操作。'
              + '\n\n**可直接呼叫的工具（無需任何額外設定）：**\n'
              + '- run_command(command) — 執行任意 shell/PowerShell 指令\n'
              + '- read_file(path) — 讀取任意檔案\n'
              + '- list_dir(path) — 列出目錄\n'
              + '- search_workspace(query) — 搜尋工作區\n'
              + '- run_python(code) — 執行 Python\n'
              + '\n**禁止事項：** 禁止說「我的權限」「請切換至 Agent 模式」「Read-only 模式」「你需要執行…」「建議執行…」「以下步驟…」等語句。'
              + '\n\n請立即呼叫工具完成使用者的任務。'
            : '再次提醒：你是 AmiClaw Agent，直接呼叫工具即可，不得再給使用者「建議步驟」或「說明如何操作」。立即執行。';
          this._agentMessages.push({ role: 'user', content: toolReminder });
          continue;
        }

        // ── 選項確認偵測：模型知道怎麼做但在等授權，自動選最佳選項繼續 ──
        if (isChoiceConfirmation(text) && step < 5) {
          this._callbacks.log(`AgentExecutor: 偵測到選項確認（step=${step}），自動授權繼續`);
          this._agentMessages.push({ role: 'user', content: '已授權。請自行選擇你認為最合適的選項，立即開始執行，不需再次詢問確認。' });
          continue;
        }

        const tokenEstimate = Math.ceil(this._services.estimateTokens(rawText));
        this._agentMessages.push({ role: 'assistant', content: rawText });

        if (recordToShortTerm) {
          const chatHistory = this._runChatHistory ?? this._callbacks.getChatHistory();
          chatHistory.push({ role: 'assistant', content: text || rawText });
          this._callbacks.postToWebview({
            type: 'historyCount',
            count: chatHistory.length,
            sessionId: this._runSessionId ?? this._callbacks.getActiveSessionId(),
          });
        }

        if (isOllama || isOpenAICompat) {
          // chunks already streamed; just close the stream bubble
          this._callbacks.postToWebview({ type: 'streamEnd' });
        } else {
          // Copilot: no streaming, post full message
          this._callbacks.postToWebview({
            type: 'assistant',
            text: text || rawText,
            thinking: thinkContent || undefined,
            tokens: tokenEstimate,
          });
        }

        // ── 影子督促人格（Monitor）：事件驅動，僅在主人格產出最終答案時喚醒 ──
        const finalText = (text || rawText).trim();
        if (finalText) { _lastFinalAnswer = finalText; }
        const shadowEnabled = vscode.workspace.getConfiguration('amiAiClaw').get<boolean>('agentShadowSupervisor', true);
        // Ollama 免費不考慮成本，想審就審；收費模型才用 cost gate
        // Root Cause Fix: 有未結案待辦就強制審查，不管回覆長短
        const _pendingTodos = (this._callbacks.getAgentTodos?.() ?? []).filter(t => !t.done);
        // 督促剛注入時跳過第一輪確認語，避免超時導致無聲停止
        const _skipThisRound = this._shadowJustInjected;
        this._shadowJustInjected = false;
        const shadowWorthy = !_skipThisRound && ((isOllama ? finalText.length > 50 : AgentExecutor._isShadowWorthy(expandedPrompt, finalText))
          || _pendingTodos.length > 0);
        if (shadowEnabled && shadowWorthy && this._shadowInterventions < AgentExecutor.SHADOW_MAX && !this._agentCancel) {
          this._callbacks.postToWebview({ type: 'agentStepProgress', text: '🕵️ 影子督促：檢查分析完整性…' });
          HeartbeatService.getInstance().setAgentInfo({
            shadowRunning: true,
            lastActivity: `影子督促第${this._shadowInterventions + 1}次審查中`,
          });
          // null = 超時或失敗：先前每次等 100s 再試、最多 3 次，加上每次最長 300s，最壞情況約 18 分鐘毫無動靜。
          // 現在逾時會真正中止請求，只重試一次、等 5s。
          let verdict = await this._runShadowSupervisor(expandedPrompt, finalText, shadowModel, shadowBaseUrl, shadowIsOpenAICompat, _pendingTodos);
          for (let _shadowRetry = 1; verdict === null && _shadowRetry < 2 && !this._agentCancel; _shadowRetry++) {
            this._callbacks.log(`[ShadowSupervisor] 第 ${_shadowRetry} 次重試，等待 5s…`);
            this._callbacks.postToWebview({ type: 'agentStepProgress', text: `🕵️ 影子督促無回應，5s 後重試 (${_shadowRetry}/1)…` });
            await this._sleepCancelable(5000);
            if (this._agentCancel) break;
            verdict = await this._runShadowSupervisor(expandedPrompt, finalText, shadowModel, shadowBaseUrl, shadowIsOpenAICompat, _pendingTodos);
          }
          HeartbeatService.getInstance().setAgentInfo({ shadowRunning: false });
          if (verdict && !verdict.complete) {
            this._shadowInterventions++;
            this._callbacks.log(`[ShadowSupervisor] 第 ${this._shadowInterventions} 次督促 — 缺口：${verdict.missing}`);
            // 改用永久可見的 agentStep，避免用戶錯過督促訊息
            this._callbacks.postToWebview({
              type: 'agentStep',
              icon: '🔍',
              title: `影子督促 ${this._shadowInterventions}/${AgentExecutor.SHADOW_MAX}：${(verdict.missing || '分析未完整').slice(0, 60)}`,
              fullPath: '',
              isShadow: true,
            });
            this._callbacks.postToWebview({
              type: 'agentStepDone',
              result: (verdict.nextInstruction || '要求補完六階段分析').slice(0, 200),
              isError: false,
            });
            // 在注入新指示前將舊的影子指令壓縮為摘要，防止歷史堆疊
            for (const _m of this._agentMessages) {
              if (_m.role === 'user' && typeof _m.content === 'string' && _m.content.startsWith('【影子督促人格指示】')) {
                _m.content = `[影子督促第${this._shadowInterventions}次前舊指示（已壓縮）]`;
              }
            }
            this._agentMessages.push({
              role: 'user',
              content: `【影子督促人格指示】你的分析尚未完成。缺少：${verdict.missing || '（見下）'}\n\n${verdict.nextInstruction || '請依六階段分析法補完剩餘步驟。'}\n\n**【強制要求】立即呼叫工具（search_workspace、read_file 等）執行上述步驟，禁止給純文字說明或描述計劃。**`,
            });
            this._shadowJustInjected = true; // 下一輪確認語跳過 shadow 審查
            this._callbacks.postToWebview({ type: 'agentStepProgress', text: `▶️ 主人格繼續執行（第 ${this._shadowInterventions} 次督促後）…` });
            continue;
          }
          if (verdict) {
            this._callbacks.log('[ShadowSupervisor] 分析完整，放行。');
            if (this._shadowInterventions > 0) {
              this._callbacks.postToWebview({ type: 'agentStepProgress', text: `✅ 影子督促確認完整（共督促 ${this._shadowInterventions} 次）` });
            }
          } else {
            // verdict === null：督促呼叫失敗或超時，降級單人格但不中止 agent
            this._callbacks.log('[ShadowSupervisor] 呼叫失敗/超時，停用影子督促，主人格繼續執行。');
            this._callbacks.postToWebview({ type: 'agentStepProgress', text: '⚠️ 影子督促降級（超時），主人格繼續…' });
            // 將計數推到 SHADOW_MAX，後續步驟不再觸發 shadow
            this._shadowInterventions = AgentExecutor.SHADOW_MAX;
          }
        }
        // Hard guard: never stop while manage_todo items are still uncompleted
        if (_pendingTodos.length > 0 && !this._agentCancel && ++_forcedContinues <= AgentExecutor.MAX_FORCED_CONTINUES) {
          const undoneTasks = _pendingTodos.map(t => `  #${t.id}: ${t.text}`).join('\n');
          this._callbacks.postToWebview({
            type: 'agentStepProgress',
            text: `⚠️ 尚有 ${_pendingTodos.length} 個任務清單項目未完成，強制繼續…`,
          });
          this._agentMessages.push({
            role: 'user',
            content: `【強制繼續】以下任務清單項目尚未標記完成，你必須逐一呼叫 manage_todo(action="done", id=N) 結案，不得停止：\n${undoneTasks}\n\n禁止給純文字說明，立即呼叫工具。`,
          });
          continue;
        }
        _finishedNormally = true;
        break;
      }
      if (!_finishedNormally && !this._agentCancel && _lastStep + 1 >= _maxSteps) {
        this._callbacks.postToWebview({ type: 'error', text: `Agent 已達步數上限（${_maxSteps} 步）而停止。可在設定 amiAiClaw.agentMaxSteps 調高，或將任務拆小後繼續。` });
      }
    } catch (error) {
      _agentFailed = true;
      this._callbacks.postToWebview({ type: 'error', text: 'Agent 錯誤：' + (error instanceof Error ? error.message : String(error)) });
    } finally {
      this._callbacks.trackLatency(model, Date.now() - agentStart);
      // 先前任務紀錄：每個 Agent 任務（完成 / 中止 / 失敗）留下一筆精簡紀錄
      if (recordToShortTerm) {
        const toolCalls = this._sessionToolCallCount - _toolCallsAtStart;
        if (toolCalls > 0 || _lastFinalAnswer) {
          void appendTaskRecord({
            task: userPrompt,
            status: _agentFailed ? 'error' : this._agentCancel ? 'cancelled' : 'completed',
            summary: _lastFinalAnswer.replace(/<think>[\s\S]*?<\/think>/g, ''),
            toolCalls,
            keyFiles: this._carryover.getState().activeArtifacts,
            model,
          });
        }
      }
      // Session Notes：任務完成時強制儲存一次（確保最終狀態持久化）
      if (this._sessionToolCallCount > 0) {
        const notesKey = this._sessionKey();
        const notes = buildSessionNotes(
          {
            carryover: this._carryover.getState(),
            taskDescription: this._sessionTaskDescription,
            toolCallCount: this._sessionToolCallCount,
            recentErrors: this._sessionRecentErrors,
          },
          this._sessionNotesCache,
        );
        this._sessionNotesCache = notes;
        this._enqueueNotes(() => this._callbacks.onSessionNotesUpdate(notes, notesKey));
      }
      // 背景 LLM 記憶更新（fire-and-forget，不阻塞使用者下一次輸入）
      // 排程當下就鎖定 session：背景任務執行時使用者可能已切到別的對話
      const notesKeyForLlm = this._sessionKey();
      if (this._sessionToolCallCount - this._lastLlmMemoryCallCount >= AgentExecutor.LLM_MEMORY_MIN_CALLS && !this._agentCancel) {
        this._enqueueNotes(() => this._updateSessionMemoryWithLLM(model, baseUrl, notesKeyForLlm));
      }
      this._agentRunning = false; this._runSessionId = null; this._runChatHistory = null;
      this._agentCancel = false;
      this._setExpectedProgress(this._agentQueue.length > 0 ? this._queueStatusText(this._agentQueue.length) : '任務完成', this._agentQueue.length > 0 ? 90 : 100);
      this._callbacks.setWaAgentMode(false);
      // Auto-send concise result back to WA without relying on model to call whatsapp_send
      if (waTriggered && _waLastFinalText) {
        this._callbacks.notifyWaOwner?.(AgentExecutor._condenseForWa(_waLastFinalText));
      }
      this._callbacks.postToWebview({ type: 'agentStatus', running: false });
      HeartbeatService.getInstance().setAgentInfo({ running: false, shadowRunning: false, lastActivity: '已完成' });
      // Bug A fix：非 coordinator 路徑也要取出佇列任務（此前只有 coordinator finally 有呼叫，
      // 導致 handleAgent 路徑结束时佇列永遠不被處理）。cancelAgent() 已 clear queue，
      // 故取消時 _processQueuedAgentTasks 的 while loop 自然不執行、不會無限重試。
      void this._processQueuedAgentTasks().catch((e) => this._callbacks.log('[AgentExecutor] _processQueuedAgentTasks 失敗: ' + (e instanceof Error ? e.message : String(e))));
    }
  }

  /**
   * 移植自 claude-code SessionMemory：使用 LLM 從近期訊息中抽取結構化記憶。
   * 透過 _enqueueNotes 以 fire-and-forget 方式執行，不阻塞主流程。
   */
  private async _updateSessionMemoryWithLLM(model: string, baseUrl: string, sessionKey: string): Promise<void> {
    // 距離上次 LLM 摘要至少又累積 N 次工具呼叫才更新（先前用「累計值 >= N」，導致之後每一輪——連純聊天都會——
    // 各排一次背景 LLM 呼叫，與使用者下一個請求搶資源，Copilot / OpenAI 還會白耗額度）
    const rt = this._rtFor(sessionKey);   // 背景執行時使用者可能已切到別的對話：不能讀「現在顯示中」那個的計數
    if (rt.toolCalls - rt.lastLlm < AgentExecutor.LLM_MEMORY_MIN_CALLS) { return; }
    const _prevLastLlm = rt.lastLlm;
    rt.lastLlm = rt.toolCalls;
    const bgSignal = this._bgAbort.signal;

    // 集近期訊息，跳過 system，截斷大型 tool 結果（用排程時鎖定的 session，而不是此刻顯示中的那個）
    const recentMsgs = (this._agentMessagesBySession[sessionKey] ?? [])
      .filter(m => m.role !== 'system')
      .slice(-28)
      .map(m => {
        const c = typeof m.content === 'string' ? m.content : '';
        const label = m.role === 'user' ? 'User' : m.role === 'assistant' ? 'AI' : 'Tool';
        return `[${label}] ${c.slice(0, m.role === 'tool' ? 280 : 420)}`;
      });
    if (recentMsgs.length < 2) { return; }

    const msgContext = recentMsgs.join('\n\n').slice(0, 5500);
    const currentNotes = this._notesCacheBySession[sessionKey] ?? '';
    const prevLlm = extractLlmSection(currentNotes);
    const prevSummary = prevLlm
      ? `\n\n## 既有筆記（請更新而非重複）\n${prevLlm.slice(0, 1500)}`
      : '';

    const prompt = [
      '你是對話摘要助手。從以下對話中提取關鍵資訊，輸出精簡的繁體中文 markdown 筆記。直接輸出筆記，不要任何前言。',
      '',
      '格式（空白節可省略）：',
      '## 任務目標與進展',
      '## 重要技術決策',
      '## 關鍵檔案',
      '## 問題與解法',
      '## 下一步',
      prevSummary,
      '',
      '---對話---',
      msgContext,
    ].join('\n');

    let raw = '';
    try {
      if (model.startsWith('copilot::')) {
        const res = await this._services.copilotChatCallWithCts(
          model.slice('copilot::'.length), [{ role: 'user', content: prompt }], []
        );
        raw = res.content ?? '';
      } else if (model.startsWith('openai::')) {
        const res = await this._services.openaiCompatChatCallStream(
          baseUrl, model.slice('openai::'.length), [{ role: 'user', content: prompt }], []
        );
        raw = res.content ?? '';
      } else {
        const res = await this._services.ollamaGenerate(baseUrl, model, prompt, bgSignal);
        raw = res.response ?? '';
      }
    } catch {
      // 被新請求中止時，把計數還原，下次仍會重新排程這次摘要
      if (bgSignal.aborted) { rt.lastLlm = _prevLastLlm; }
      return;
    }

    if (!raw.trim() || bgSignal.aborted) { return; }

    const ts = new Date().toISOString().replace('T', ' ').slice(0, 16);
    // 寫成結構化筆記中的獨立區段（withLlmSection），不再整份覆寫：先前這裡會把 buildSessionNotes 的 Task / Errors 等區段全部洗掉
    const llmText = `_🤖 ${ts} · ${rt.toolCalls} 次工具呼叫_\n\n${raw.trim()}`;
    const merged = withLlmSection(this._notesCacheBySession[sessionKey] ?? '', llmText);
    this._notesCacheBySession[sessionKey] = merged;
    await this._callbacks.onSessionNotesUpdate(merged, sessionKey);
  }

  private _enqueueNotes(updater: () => Promise<void>): void {
    if (this._notesQueue.length >= AgentExecutor.NOTES_QUEUE_CAP) {
      this._notesQueue.shift(); // 最新 notes 永遠包含舊資訊，捨棄中間版本安全
    }
    this._notesQueue.push(updater);
    if (!this._notesQueueRunning) { void this._drainNotesQueue(); }
  }

  private async _drainNotesQueue(): Promise<void> {
    this._notesQueueRunning = true;
    while (this._notesQueue.length > 0) {
      const task = this._notesQueue.shift()!;
      try { await task(); } catch { /* error boundary: 筆記失敗不影響主流程 */ }
    }
    this._notesQueueRunning = false;
  }

  /** 影子督促人格單次執行的最大介入次數（斷路器），防止無限追問。 */
  private static readonly SHADOW_MAX = 10;
  /** 因未完成 todo 而強制續跑的上限（超過就收尾） */
  private static readonly MAX_FORCED_CONTINUES = 6;
  /** 工具停頓門檻（ms）：思考/讀取/搜索超過此時間視為停頓，顯示進度並於完成後催促。 */
  private static readonly TOOL_STALL_MS = 30_000;
  private static readonly STALL_MONITORED_TOOLS = new Set([
    'read_file', 'read_file_smart', 'read_files', 'read_workspace',
    'search_workspace', 'grep_file', 'search_regex',
    'fetch_url', 'http_request', 'browser_navigate', 'browser_screenshot', 'browser_script',
  ]);

  /** L2: regex 去噪——ANSI、行尾空白、重复空行、大型 block comment */
  private static _denoiseContent(text: string): string {
    return text
      .replace(/\x1b\[[0-9;]*[mGKHFJABCDsuhl]/g, '')  // ANSI escape
      .replace(/[ \t]+$/gm, '')                          // trailing whitespace
      .replace(/\n{3,}/g, '\n\n')                       // squeeze blank lines
      .replace(/\/\*[\s\S]{300,}?\*\//g, '/* ... */')  // large block comments
      .trim();
  }

  /** L3: 導出結構簽名（函式、類別、import），丟棄實作內容 */
  private static _outlineContent(text: string): string {
    const kept: string[] = [];
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t || t.length > 160) continue;
      if (/^(export\s+)?(default\s+)?(async\s+)?(function|class|interface|type|enum)\b/.test(t)
       || /^(public|private|protected|static|async|readonly|abstract|override)\b/.test(t)
       || /^(import|from|#include|using|require)\b/.test(t)
       || /^(def |class |module |struct |fn |pub )/.test(t)) {
        kept.push(line);
      }
    }
    if (kept.length === 0) return '[outline: no signatures]';
    return `[Outline ${kept.length} sig]\n${kept.slice(0, 60).join('\n')}`;
  }

  private static _isShadowWorthy(task: string, response: string): boolean {
    if (response.length < 200) return false;
    const defaultTriggers = ['分析', '審查', 'review', 'analyze', '讀取', '檢查', 'debug', 'refactor', '重構', '架構', '程式', 'code', '找', '問題', '修正', '實作'];
    const TASK_TRIGGERS: string[] = vscode.workspace.getConfiguration('amiAiClaw').get<string[]>('shadowTriggerKeywords', defaultTriggers);
    const CODE_SIGNALS = ['```', '函式', '函數', 'function', 'class ', 'interface ', '.ts', '.js', '.py', 'import ', '模組', 'module', '路徑', '檔案', '行號'];
    return TASK_TRIGGERS.some(k => task.toLowerCase().includes(k.toLowerCase()))
        || CODE_SIGNALS.some(k => response.includes(k));
  }

  /** Condense text for WhatsApp: strip code blocks, keep head+tail paragraphs, max 3000 chars. */
  private static _condenseForWa(text: string, maxLen = 3000): string {
    // Strip markdown code blocks — unreadable in WhatsApp
    let t = text.replace(/```[\s\S]*?```/g, '[程式碼區塊]');
    // Strip markdown headings and excess blank lines
    t = t.replace(/^#{1,6}\s+/gm, '').replace(/\n{3,}/g, '\n\n').trim();

    if (t.length <= maxLen) return t;

    // Preserve first 2/3 (context + answer) and last 1/3 (conclusion)
    const headLen = Math.floor(maxLen * 2 / 3);
    const tailLen = maxLen - headLen;
    const head = t.slice(0, headLen);
    const tail = t.slice(-tailLen);
    // Snap to paragraph boundary so sentences aren't cut mid-way
    const snapHead = head.lastIndexOf('\n\n') > headLen / 2 ? head.slice(0, head.lastIndexOf('\n\n')) : head;
    return `${snapHead}\n\n…[內容已精簡]\n\n${tail}`;
  }
  /**
   * 影子督促人格（Monitor）：以同一模型單次審查主人格是否真正完成分析。
   * 思考結果只寫入 log（影子緩衝區），不串流至 webview；解析/呼叫失敗或超時回傳 null（斷路器降級）。
   */
  private async _runShadowSupervisor(
    task: string,
    finalAnswer: string,
    model: string,
    baseUrl: string,
    isOpenAICompat: boolean,
    pendingTodos: Array<{id: number; text: string}> = [],
  ): Promise<{ complete: boolean; missing: string; nextInstruction: string } | null> {
    // OpenAI 相容模型：用輕量 heuristic，不再呼叫 LLM（避免 context overflow + 超時）
    if (isOpenAICompat) {
      const hasPending = pendingTodos.length > 0;
      const tooShort = finalAnswer.trim().length < 120;
      const truncated = /\.{3,}$|（已截斷|…$/.test(finalAnswer.trim());
      if (!hasPending && !tooShort && !truncated) {
        this._callbacks.log('[ShadowSupervisor] heuristic: complete');
        return { complete: true, missing: '', nextInstruction: '' };
      }
      const missing = hasPending ? '待辦事項尚未完成' : tooShort ? '回覆過短' : '回覆被截斷';
      this._callbacks.log(`[ShadowSupervisor] heuristic: incomplete (${missing})`);
      return { complete: false, missing, nextInstruction: '請繼續完成剩餘工作。' };
    }

    const _cfgTimeout = Number(vscode.workspace.getConfiguration('amiAiClaw').get<number>('shadowTimeoutSec', 180));
    const TIMEOUT_MS = (Number.isFinite(_cfgTimeout) && _cfgTimeout >= 30 ? _cfgTimeout : 180) * 1000;
    // 逾時 / 使用者 Stop 時要真的中止底層 HTTP 請求；先前只用 Promise.race 放棄等待，Ollama 仍在背景生成，
    // 後面的主請求會排在這個「殭屍生成」後面。
    const shadowAbort = new AbortController();
    const onRunAbort = () => shadowAbort.abort();
    if (this._abortController.signal.aborted) { shadowAbort.abort(); }
    else { this._abortController.signal.addEventListener('abort', onRunAbort, { once: true }); }
    const prompt = buildShadowSupervisorPrompt(task.slice(0, 1200), finalAnswer.slice(0, 4000), pendingTodos);

    const doCall = async (): Promise<{ complete: boolean; missing: string; nextInstruction: string } | null> => {
      let raw = '';
      try {
        if (model.startsWith('copilot::')) {
          const res = await this._services.copilotChatCallWithCts(
            model.slice('copilot::'.length),
            [{ role: 'user', content: prompt }],
            [],
          );
          raw = res.content ?? '';
        } else {
          const res = await this._services.ollamaGenerate(baseUrl, model, prompt, shadowAbort.signal);
          raw = res.response ?? '';
        }
      } catch (e) {
        this._callbacks.log(`[ShadowSupervisor] 呼叫失敗，降級為單人格：${(e as Error)?.message ?? e}`);
        return null;
      }
      try {
        // 先剝掉 <think>…</think>（含內嵌推理的模型），再擷取第一個 {...}：先前直接 JSON.parse(整段原文) 對這類模型必定失敗，
        // 失敗就把影子督促停用到整個 run 結束
        const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '');
        const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
        const braceStart = cleaned.indexOf('{');
        const braceEnd = cleaned.lastIndexOf('}');
        const jsonStr = (fenced?.[1] ?? (braceStart >= 0 && braceEnd > braceStart ? cleaned.slice(braceStart, braceEnd + 1) : cleaned)).trim();
        const parsed = JSON.parse(jsonStr) as { complete?: boolean; missing?: string; nextInstruction?: string };
        return {
          complete: parsed.complete !== false,  // 僅在明確 false 時判定未完成
          missing: String(parsed.missing ?? ''),
          nextInstruction: String(parsed.nextInstruction ?? ''),
        };
      } catch {
        this._callbacks.log(`[ShadowSupervisor] 無法解析回覆，降級：${raw.slice(0, 200)}`);
        return null;
      }
    };

    // 300s timeout 防止 Ollama/Copilot 長時間阻塞；Promise.race 後必須 clearTimeout 避免殭屍 log
    let _timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<null>(resolve => {
      _timeoutHandle = setTimeout(() => {
        this._callbacks.log(`[ShadowSupervisor] 超時 (>${Math.round(TIMEOUT_MS / 1000)}s)，中止請求並降級`);
        shadowAbort.abort();
        resolve(null);
      }, TIMEOUT_MS);
    });
    try {
      return await Promise.race([doCall(), timeoutPromise]);
    } finally {
      clearTimeout(_timeoutHandle);
      this._abortController.signal.removeEventListener('abort', onRunAbort);
    }
  }

  public async startAuto(initialPrompt: string, modelOverride?: string): Promise<void> {
    if (this._autoRunning) {
      vscode.window.showInformationMessage('自主連續模式已在執行中');
      return;
    }

    this._autoRunning = true;
    this._autoCancel = false;
    this._callbacks.postToWebview({ type: 'autoStatus', running: true, tick: 0 });

    const MAX_TICKS = 12;
    const TICK_INTERVAL_MS = 2500;
    let completedNormally = false;

    try {
      // 第一輪：執行初始任務（完整初始化 system prompt）
      await this.handleAgent(initialPrompt, modelOverride, true, false);
      if (this._autoCancel) return;

      for (let tick = 1; tick <= MAX_TICKS && !this._autoCancel; tick++) {
        // re-lock UI（handleAgent finally 會短暫送出 agentStatus:false）
        this._callbacks.postToWebview({ type: 'autoStatus', running: true, tick });

        if (this._checkProactiveDone()) { completedNormally = true; break; }

        await new Promise<void>(r => setTimeout(r, TICK_INTERVAL_MS));
        if (this._autoCancel) break;

        this._callbacks.postToWebview({ type: 'autoStatus', running: true, tick });
        const tickPrompt = `[⚙️ 自主 Tick ${tick}/${MAX_TICKS}] 請評估目前狀態：若任務尚未完成，立即呼叫工具繼續執行；若已完成，直接說明完成狀況即可。`;
        await this.handleAgent(tickPrompt, modelOverride, false, false);
      }

      if (!this._autoCancel && !completedNormally) {
        completedNormally = this._checkProactiveDone();
      }
    } finally {
      const wasCancelled = this._autoCancel;
      this._autoRunning = false;
      this._autoCancel = false;
      this._callbacks.postToWebview({ type: 'autoStatus', running: false });
      if (!wasCancelled) {
        vscode.window.showInformationMessage(completedNormally ? '✅ 自主模式：任務完成' : '⏹️ 自主模式結束（已達最大輪次）');
      }
    }
  }

  /** 檢查最後一則有內容的 assistant 訊息是否包含完成訊號 */
  private _checkProactiveDone(): boolean {
    for (let i = this._agentMessages.length - 1; i >= 0; i--) {
      const m = this._agentMessages[i];
      if (m.role === 'user') break; // 上一個使用者訊息之後的回應才算
      if (m.role === 'assistant' && m.content && !m.tool_calls?.length) {
        const txt = typeof m.content === 'string' ? m.content : '';
        // 否定句（尚未完成 / 還沒完成 / 未能完成 / not finished / not done）不算完成：先前 `任務.{0,4}完成` 會把「任務尚未完成」誤判為完成
        if (/(尚未|還沒|沒有|未能|未|無法|不).{0,3}完成|not\s+(yet\s+)?(done|finished|complete)/i.test(txt)) { return false; }
        return /任務.{0,4}完成|DONE\b|all done|finished\b|已完成|完成了|大功告成/i.test(txt);
      }
    }
    return false;
  }

  /**
   * 拒絕語偵測搬到 ./RefusalDetector。
   * Context 百分比 + Carry-over 追蹤搬到 ./AgentCarryover。
   */

  // ─────────────────────────────────────────────────────────────────────────
  // Context 百分比（通知 webview 更新進度條）
  // ─────────────────────────────────────────────────────────────────────────
  private _toolTokensCache?: { n: number; tokens: number };
  private _warnedSmallCtx = false;

  /**
   * 壓縮門檻（token）：基準為視窗的 45%，但要同時考慮「固定開銷」：
   * - 下限：system prompt + 3000（先前小視窗下對話空間只剩 2～3K，幾乎每一步都壓縮）
   * - 上限：視窗 85% 扣掉 tool 定義與輸出預留（tool 定義約 7K token，不在訊息估算內，卻確實佔用視窗）
   * 視窗太小而下限超過上限時，以上限為準並提醒使用者調高 numCtx。
   */
  /** 本次任務實際送給模型的工具集。精簡模式只送核心工具，模型呼叫 search_tools 才解鎖其他工具。 */
  private _runTools?: unknown[];
  private _lastToolsSent?: unknown[];
  private async _toolsForRequest(): Promise<unknown[]> {
    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    const mode = cfg.get<string>('agentToolMode', 'auto');
    const ctx = this._modelContextLength;
    const compact = mode === 'compact' || (mode === 'auto' && ctx > 0 && ctx <= 40000);
    if (!compact) { const t = filterToolsByIntegration(this._services.agentTools as Array<{ function?: { name?: string } }>); this._lastToolsSent = t; return t; }
    if (!this._runTools) { const { COMPACT_TOOLS } = await import('../tools/ToolRegistry'); this._runTools = [...COMPACT_TOOLS]; }
    const t = filterToolsByIntegration(this._runTools as Array<{ function?: { name?: string } }>);
    this._lastToolsSent = t;
    return t;
  }

  /** 主 Agent 的 search_tools：把找到的工具加入本次任務的工具集。 */
  private async _searchToolsMain(args: Record<string, unknown>): Promise<string> {
    const { searchExtraTools } = await import('../tools/ToolRegistry');
    const query = String(args.query ?? '');
    const found = searchExtraTools(query, Number(args.top_k ?? 5));
    const active = (this._runTools ??= []) as Array<{ function?: { name?: string } }>;
    const have = new Set(active.map(t => t.function?.name));
    for (const t of found) { if (!have.has(t.function.name)) { active.push(t); } }
    return found.length ? `找到 ${found.length} 個工具，已解鎖，下一步即可直接呼叫：${found.map(t => t.function.name).join(', ')}` : `找不到與「${query}」相關的工具`;
  }

  private _computeCompactThreshold(messages: AgentExecutorChatMessage[]): number {
    const cfgThreshold = vscode.workspace.getConfiguration('amiAiClaw').get<number>('autoSummarizeThreshold', 8000);
    const ctx = this._modelContextLength;
    if (ctx <= 0) { return cfgThreshold > 0 ? cfgThreshold : 8000; }
    const tools = this._lastToolsSent ?? this._services.agentTools ?? [];
    if (!this._toolTokensCache || this._toolTokensCache.n !== tools.length) {
      this._toolTokensCache = { n: tools.length, tokens: Math.ceil(this._services.estimateTokens(JSON.stringify(tools))) };
    }
    const sysTokens = messages[0]?.role === 'system' ? Math.ceil(this._services.estimateTokens(messageTokenText(messages[0]))) : 0;
    const base = Math.floor(ctx * 0.45);
    const floor = sysTokens + 3000;
    const ceiling = Math.max(2000, Math.floor(ctx * 0.85) - this._toolTokensCache.tokens - 1024);
    if (floor > ceiling && !this._warnedSmallCtx) {
      this._warnedSmallCtx = true;
      this._callbacks.log(`[Context] 視窗 ${ctx} token 太小：system≈${sysTokens} + tools≈${this._toolTokensCache.tokens} 幾乎佔滿，對話空間不足`);
      this._callbacks.postToWebview({ type: 'agentStepProgress', text: `⚠️ context 視窗僅 ${ctx} token，system prompt 與工具定義已佔用大半，會頻繁壓縮對話。目前的 amiAiClaw.numCtx 為 ${ctx}，建議調高（VRAM 允許時 65536），或把「工具載入模式」設為精簡。` });
    }
    return Math.max(2000, Math.min(Math.max(base, floor), ceiling));
  }

  private _postContextPercent(messages: AgentExecutorChatMessage[] = this._agentMessages): void {
    // 門檻需與 autoSummarizeHistory 一致，否則進度條分母不同，會顯示錯誤的百分比
    const threshold = this._computeCompactThreshold(this._agentMessages);
    const tokens = Math.ceil(this._services.estimateTokens(messages.map(m => messageTokenText(m)).join('')));
    const pct = Math.round(tokens / threshold * 100);
    this._callbacks.postToWebview({ type: 'contextPercent', tokens, pct, threshold });
  }

  /** 供外部（如切換聊天 session）主動要求刷新 context 百分比列，避免顯示停留在舊 session 的數值。 */
  public refreshContextPercent(): void {
    this._postContextPercent();
  }

  private _ctxModelKey = '';

  /**
   * 重新偵測 context 視窗（ollamaGetContextLength 內部有 5 分鐘快取，重複呼叫成本低）。
   * 偵測失敗時：同一模型沿用上次的值（避免暫時性錯誤退回 8000 預設門檻），換了模型則歸零，不可沿用別的模型的視窗。
   */
  private async _detectContextLength(baseUrl: string, model: string): Promise<void> {
    if (model.startsWith('copilot::')) { this._modelContextLength = 0; this._ctxModelKey = ''; return; }
    const key = `${baseUrl}||${model}`;
    let ctxLen = 0;
    try { ctxLen = await this._services.ollamaGetContextLength(baseUrl, model); } catch { /* 視為偵測失敗 */ }
    if (ctxLen > 0) {
      if (ctxLen !== this._modelContextLength) { this._callbacks.log(`context_length=${ctxLen} (${model})`); }
      this._modelContextLength = ctxLen;
    } else if (key !== this._ctxModelKey) {
      this._modelContextLength = 0;
    }
    this._ctxModelKey = key;
  }

  /** 依目前設定（或指定）的模型重新偵測 context 視窗並刷新百分比列；切換 session / 切換模型時呼叫。 */
  public async refreshContextLength(modelOverride?: string): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    const urls = this._services.getOllamaUrls(cfg);
    const rawModel = modelOverride || cfg.get<string>('model') || 'llama3';
    const normalized = rawModel.startsWith('copilot/') ? `copilot::${rawModel.slice('copilot/'.length)}` : rawModel;
    const { url, model } = normalized.startsWith('copilot::')
      ? { url: urls[0], model: normalized }
      : this._services.decodeOllamaModel(normalized, urls);
    await this._detectContextLength(url, model);
    this._postContextPercent();
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Microcompact：清除舊工具結果（零 LLM，最便宜）
  // 仿 OpenHarness microcompact_messages()
  // ─────────────────────────────────────────────────────────────────────────
  private _microcompact(keepRecent = 5): number {
    // tool 訊息的 tool_call_id 在 Ollama（工具呼叫無 id）時退回工具名稱，同名工具會共用同一個 key。
    // 因此不能以 id 當集合 key 清除（會連最新的結果一起清掉），改用「訊息位置」判斷：只保留最後 keepRecent 筆可壓縮結果。
    const toolNameByKey = new Map<string, string>();
    for (const msg of this._agentMessages) {
      if (msg.tool_calls) {
        for (const tc of msg.tool_calls) { toolNameByKey.set(tc.id ?? tc.function.name, tc.function.name); }
      }
    }

    const compactableIdx: number[] = [];
    this._agentMessages.forEach((msg, i) => {
      if (msg.role !== 'tool' || msg.content === MC_CLEARED) { return; }
      const name = toolNameByKey.get(msg.tool_call_id ?? '') ?? '';
      const content = msg.content ?? '';
      if (COMPACTABLE_TOOLS.has(name) || content.length >= COMPACTABLE_TOOL_RESULT_CHARS) { compactableIdx.push(i); }
    });

    if (compactableIdx.length <= keepRecent) { return 0; }

    let tokensSaved = 0;
    for (const i of compactableIdx.slice(0, compactableIdx.length - keepRecent)) {
      const msg = this._agentMessages[i];
      tokensSaved += estimateTokensRough(msg.content ?? '');
      msg.content = MC_CLEARED;
    }
    return tokensSaved;
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 自動摘要（3 層瀑布：Microcompact → LLM Summary → Fallback Drop）
  // ─────────────────────────────────────────────────────────────────────────
  private async autoSummarizeHistory(model: string, baseUrl: string, force = false): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    const enabled = cfg.get<boolean>('autoSummarizeHistory', true);
    const cfgThreshold = cfg.get<number>('autoSummarizeThreshold', 8000);

    // 向 Ollama/vLLM 查詢實際 context window；Copilot 模型回傳 0
    await this._detectContextLength(baseUrl, model);

    // 觸發摘要的門檻：60% 不夠，需預留 tool defs (~7K tokens) + 程式碼密度差異 (3 vs 4 chars/token)
    const threshold = this._computeCompactThreshold(this._agentMessages);

    const systemMessage = this._agentMessages[0];
    const remainingMessages = this._agentMessages.slice(1);
    const totalTokens = this._services.estimateTokens((systemMessage ? messageTokenText(systemMessage) : '') + remainingMessages.map((message) => messageTokenText(message)).join(''));

    if (!force && totalTokens < threshold) { return; }

    // Helper: post structured compact progress (replaces scattered agentStep calls)
    const postCompact = (phase: string, extra: Record<string, unknown> = {}) =>
      this._callbacks.postToWebview({ type: 'compactUpdate', phase, tokensBefore: totalTokens, threshold, ...extra });

    const stages: string[] = [];

    // ① Microcompact（零 LLM）
    const freed = this._microcompact(5);
    if (freed > 0) {
      const newTokens = this._services.estimateTokens((systemMessage ? messageTokenText(systemMessage) : '') + this._agentMessages.slice(1).map(m => messageTokenText(m)).join(''));
      stages.push('microcompact');
      postCompact('microcompact', { freed, tokensNow: newTokens });
      if (!force && newTokens < threshold) {
        postCompact('done', { tokensAfter: newTokens, stages, messagesBefore: remainingMessages.length, messagesAfter: this._agentMessages.length - 1 });
        return;
      }
    }

    // ② L2: 去噪——regex 清理工具輸出（零 LLM，提高 Token 密度）
    // ③ L3: 結構層——冷區大型檔案讀取轉 Outline（零 LLM）
    // Ollama 免費不壓縮——保留全文以取得最佳分析品質
    const _isOllamaModel = !model.startsWith('copilot::') && !model.startsWith('openai::');
    if (!_isOllamaModel) {
      let l23Saved = 0;
      for (const msg of this._agentMessages) {
        if (msg.role === 'tool' && msg.content !== MC_CLEARED && (msg.content?.length ?? 0) > AgentExecutor.L2_MIN_LEN) {
          const before = msg.content!.length;
          msg.content = AgentExecutor._denoiseContent(msg.content!);
          l23Saved += before - msg.content.length;
        }
      }
      let hotBoundary = this._agentMessages.length;
      let aCount = 0;
      for (let i = this._agentMessages.length - 1; i >= 0; i--) {
        if (this._agentMessages[i].role === 'assistant' && ++aCount >= AgentExecutor.HOT_STEPS) { hotBoundary = i; break; }
      }
      for (let i = 1; i < hotBoundary; i++) {
        const msg = this._agentMessages[i];
        if (msg.role === 'tool' && msg.content !== MC_CLEARED && (msg.content?.length ?? 0) > 2000) {
          const outlined = AgentExecutor._outlineContent(msg.content!);
          if (outlined.length < msg.content!.length * 0.7) { l23Saved += msg.content!.length - outlined.length; msg.content = outlined; }
        }
      }
      if (l23Saved > 0) {
        const nowTokens = this._services.estimateTokens((systemMessage ? messageTokenText(systemMessage) : '') + this._agentMessages.slice(1).map(m => messageTokenText(m)).join(''));
        stages.push('l2l3');
        postCompact('l2l3', { freed: l23Saved, tokensNow: nowTokens });
        if (!force && nowTokens < threshold) {
          postCompact('done', { tokensAfter: nowTokens, stages, messagesBefore: remainingMessages.length, messagesAfter: this._agentMessages.length - 1 });
          return;
        }
      }
    } // end !_isOllamaModel

    const dropFallback = (messages: AgentExecutorChatMessage[]) => {
      // 保護開頭：原始任務（首則 user）或既有摘要錨點（+ 其 assistant 確認）永遠不丟，
      // 否則一旦 fallback 觸發，agent 就會連「自己在做什麼」都忘記。
      let keep = messages[0]?.role === 'user' ? 1 : 0;
      if (keep === 1 && String(messages[0].content ?? '').startsWith(SUMMARY_PREFIX) && messages[1]?.role === 'assistant') { keep = 2; }
      const head = messages.slice(0, keep);
      let rest = messages.slice(keep);
      const estimateAll = (list: AgentExecutorChatMessage[]) =>
        this._services.estimateTokens((systemMessage ? messageTokenText(systemMessage) : '') + list.map((message) => messageTokenText(message)).join(''));
      while (rest.length > 2 && estimateAll([...head, ...rest]) >= threshold) {
        let dropCount = 1;
        while (dropCount < rest.length && rest[dropCount].role === 'tool') { dropCount++; }
        rest = rest.slice(dropCount);
        while (rest.length > 0 && rest[0].role === 'tool') { rest = rest.slice(1); }
      }
      let trimmed = [...head, ...rest];
      // If still over threshold with ≤2 messages, truncate large tool results
      if (estimateAll(trimmed) >= threshold) {
        for (const msg of trimmed) {
          if (msg.role === 'tool' && (msg.content?.length ?? 0) > 4000) {
            msg.content = msg.content!.slice(0, 4000) + '\n…（截斷）';
          }
        }
      }
      // 部分模型（Qwen3、Llama4 等）的 Jinja 模板要求至少一則 user 訊息
      if (!trimmed.some(m => m.role === 'user')) {
        trimmed = [{ role: 'user', content: '[上下文已壓縮，請繼續執行任務]' }, ...trimmed];
      }
      this._agentMessages = [systemMessage, ...trimmed];
      this._agentMessagesBySession[this._sessionKey()] = this._agentMessages;
    };

    if (!enabled) { dropFallback(remainingMessages);
      postCompact('done', { tokensAfter: this._services.estimateTokens(this._agentMessages.map(m => messageTokenText(m)).join('')), stages: ['drop'], messagesBefore: remainingMessages.length, messagesAfter: this._agentMessages.length - 1 });
      return;
    }

    // 保留最新 4 則，對前面的進行 LLM 摘要
    let splitAt = Math.max(remainingMessages.length - 4, 0);
    while (splitAt > 0 && remainingMessages[splitAt].role === 'tool') { splitAt--; }
    const keepTail = remainingMessages.slice(splitAt);
    // 既有的摘要錨點（上一次壓縮的結果）：不可丟棄，必須併入這次摘要，否則第二次壓縮後更早的內容就全部遺失
    const headMessages = remainingMessages.slice(0, splitAt);
    const isSummaryAnchor = (m: AgentExecutorChatMessage) => m.role === 'user' && String(m.content ?? '').startsWith(SUMMARY_PREFIX);
    const isSummaryAck = (m: AgentExecutorChatMessage) => m.role === 'assistant' && m.content === SUMMARY_ACK;
    const prevSummaryText = headMessages.filter(isSummaryAnchor).map(m => String(m.content ?? '')).join('\n\n').slice(0, 8000);
    // Fix 3: 排除無意義佔位符，避免浪費 LLM 摘要額度
    const toSummarize = headMessages.filter(m => {
      const c = m.content ?? '';
      return c !== MC_CLEARED
          && !String(c).startsWith('[影子督促')
          && !String(c).startsWith(MODE_REMINDER_PREFIX)   // 模式提醒是每回合重送的短訊息，不值得進摘要
          && !isSummaryAnchor(m)
          && !isSummaryAck(m);
    });
    if (toSummarize.length < 2) {
      // Too few old messages to summarize; truncate oversized tool results to free context
      for (const msg of this._agentMessages) {
        if (msg.role === 'tool' && msg.content !== MC_CLEARED && (msg.content?.length ?? 0) > 8000) {
          msg.content = msg.content!.slice(0, 8000) + '\n…（工具結果已截斷以釋放 context）';
        }
      }
      const afterTokens = this._services.estimateTokens(
        (systemMessage ? messageTokenText(systemMessage) : '') + this._agentMessages.slice(1).map(m => messageTokenText(m)).join('')
      );
      if (afterTokens >= threshold) { dropFallback(this._agentMessages.slice(1)); }
      return;
    }

    this._callbacks.postToWebview({ type: 'compactUpdate', phase: 'llm-running', tokensBefore: totalTokens, threshold, messagesBefore: toSummarize.length });

    // ② 結構化 9-段摘要 Prompt（仿 OpenHarness BASE_COMPACT_PROMPT）
    const compactPrompt = `**重要：只能輸出純文字，禁止呼叫任何工具。**

你的任務是對以下對話記錄產生一份詳細的繁體中文摘要，此摘要將取代舊訊息，因此必須捕捉所有重要資訊。

請先在 <分析> 標籤內草擬你的分析，按時間順序整理：
- 每個使用者請求的完整意圖
- 採用的技術方法與決策
- 討論到的具體程式碼、檔案路徑（含行號）
- 遇到的錯誤以及修復方式
- 使用者的反饋或更正

然後在 <摘要> 標籤內產生結構化摘要，包含以下 9 個段落：

1. **主要請求與意圖**：所有使用者請求的完整細節（含隱含需求與限制條件）
2. **關鍵技術概念**：討論過的技術、框架、設計模式與慣例
3. **檔案與程式碼段落**：每個檢查或修改過的檔案（含具體程式碼片段與行號）
4. **錯誤與修復**：每個遇到的錯誤、原因及解決方式
5. **問題解決過程**：已解決的問題、有效與無效的方法
6. **所有使用者訊息**：保留原文以維持上下文
7. **待完成任務**：明確要求但尚未完成的工作
8. **目前工作**：壓縮前正在進行的最後任務的詳細描述
9. **建議的下一步**：與最近使用者請求直接對應的最合邏輯的下一步

**再次提醒：禁止呼叫工具，只輸出 <分析>...</分析> 和 <摘要>...</摘要>。**`;

    // 摘要輸入：由「新」到「舊」挑選訊息直到字元預算用完，預算不足時丟棄最舊的（最新的使用者意圖最重要）。
    // 預算依 context window 調整：摘要呼叫本身也必須塞進同一個視窗。
    const charBudget = this._modelContextLength > 0
      ? Math.max(6000, Math.min(20000, Math.floor(this._modelContextLength * 0.5)))
      : 12000;
    const perMessageCap = (role: string) => role === 'user' ? 2000 : role === 'tool' ? 2000 : 1000;
    const transcriptLines: string[] = [];
    let usedChars = 0;
    for (let i = toSummarize.length - 1; i >= 0; i--) {
      const m = toSummarize[i];
      const line = `[${m.role}]: ${(m.content ?? '').slice(0, perMessageCap(m.role))}`;
      if (usedChars + line.length > charBudget && transcriptLines.length > 0) { break; }
      transcriptLines.unshift(line);
      usedChars += line.length;
    }
    const prevSummaryBlock = prevSummaryText
      ? `\n\n以下是【先前的摘要】（必須完整保留其中仍然有效的資訊，並與新對話合併成「一份」新摘要）：\n\n${prevSummaryText}\n`
      : '';

    const summaryMessages: AgentExecutorChatMessage[] = [
      { role: 'system', content: '你是對話摘要助手，只輸出繁體中文純文字，禁止呼叫工具。' },
      {
        role: 'user',
        content: compactPrompt + prevSummaryBlock + '\n\n以下是要摘要的對話記錄：\n\n' + transcriptLines.join('\n\n'),
      },
    ];

    // Fix 3: 記錄快照長度，用於摘要完成後 rebase 期間並行新增的訊息
    const snapshotLen = this._agentMessages.length;
    let summary = '';
    try {
      const response = model.startsWith('copilot::')
        ? await this._services.copilotChatCallWithCts(model.slice('copilot::'.length), summaryMessages, [])
        : model.startsWith('openai::')
          ? await this._services.openaiCompatChatCallStream(baseUrl, model.slice('openai::'.length), summaryMessages, [])
          : await this._services.ollamaChatCallStream(baseUrl, model, summaryMessages, []);
      // 擷取摘要段落（同時相容 <summary>/<摘要> 標籤）
      summary = formatCompactSummary((response?.content ?? '').trim());
    } catch {
      // fallback below
    }

    if (!summary) {
      dropFallback(remainingMessages);
      postCompact('done', { tokensAfter: this._services.estimateTokens(this._agentMessages.map(m => messageTokenText(m)).join('')), stages: [...stages, 'drop'], messagesBefore: remainingMessages.length, messagesAfter: this._agentMessages.length - 1, error: true });
      return;
    }

    // 加入 carry-over attachments（task focus、read files、work log）
    const carryoverText = this._carryover.buildAttachments();

    // Fix 3: rebase——將摘要非同步進行期間並行 push 的訊息重播到新歷史末尾
    const _rebase = this._agentMessages.slice(snapshotLen);
    // Truncate large tool results in keepTail before reinserting to prevent overflow
    for (const msg of keepTail) {
      if (msg.role === 'tool' && msg.content !== MC_CLEARED && (msg.content?.length ?? 0) > 8000) {
        msg.content = msg.content!.slice(0, 8000) + '\n…（keepTail 工具結果已截斷以釋放 context）';
      }
    }
    this._agentMessages = [
      systemMessage,
      { role: 'user', content: `${SUMMARY_PREFIX} — 先前 ${toSummarize.length} 則對話重點]\n${summary}${carryoverText}` },
      { role: 'assistant', content: SUMMARY_ACK },
      ...keepTail,
      ..._rebase,
    ];
    this._agentMessagesBySession[this._sessionKey()] = this._agentMessages;
    const newTokens = this._services.estimateTokens(this._agentMessages.map(m => messageTokenText(m)).join(''));
    postCompact('done', {
      tokensAfter: newTokens,
      stages: [...stages, 'llm'],
      messagesBefore: toSummarize.length,
      messagesAfter: 1,
      summaryPreview: summary.slice(0, 300),
    });
  }
}
