// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
import * as vscode from 'vscode';
import * as path from 'path';
import { ToolCache } from './ToolCache';
import { AuditEntry, ToolAuditLog, summarizeToolArgsForAudit } from './ToolAuditLog';
import { ToolPermissionDiff, ToolPermissionExtra, ToolPolicies } from './ToolPolicies';
import type { ToolExecutorCallbacks } from './ToolTypes';
import type { IToolProvider, ToolExecutionContext } from './providers/IToolProvider';
import { GitProvider } from './providers/GitProvider';
import { JenkinsProvider } from './providers/JenkinsProvider';
import { SearchProvider } from './providers/SearchProvider';
import { ProcessProvider } from './providers/ProcessProvider';
import { VscodeProvider } from './providers/VscodeProvider';
import { FileSystemProvider } from './providers/FileSystemProvider';
import { AtlassianProvider } from './providers/AtlassianProvider';
import { NetworkProvider } from './providers/NetworkProvider';
import { BrowserBridgeProvider } from './providers/BrowserBridgeProvider';
import { IntegrationProvider } from './providers/IntegrationProvider';
import { DevToolsProvider } from './providers/DevToolsProvider';
import { LspProvider } from './providers/LspProvider';
import { BackgroundProvider } from './providers/BackgroundProvider';
import { ComputerUseProvider } from './providers/ComputerUseProvider';
import { initializeCoreHandlers, type ToolHandlerRegistry } from './handlers';
import { SandboxManager, SHADOW_WRITE_TOOLS } from './SandboxManager';
import { createAuditHook, createTelemetryHook, createSlowToolWarningHook } from './ToolHooks';
import type { ToolHook, ToolCallStats } from './ToolHooks';
export type { ToolHook, ToolCallStats } from './ToolHooks';

// 對外保留型別重新匯出，避免改動 consumer
export type { AuditEntry } from './ToolAuditLog';
export type { ToolPermissionDiff } from './ToolPolicies';
export type { ToolExecutorCallbacks } from './ToolTypes';

export class ToolExecutor {
  private _cache = new ToolCache(30_000);
  private _audit: ToolAuditLog;
  private _policy: ToolPolicies;
  // Tracks mtime at last read — used to detect external modifications before write
  private _fileReadTimes = new Map<string, number>();

  // Provider registry: 各 domain 工具逐步遷入， dispatch map 由工具名對映 provider
  private _providerMap = new Map<string, IToolProvider>();
  private _handlerRegistry: ToolHandlerRegistry;
  private _vscodeProvider = new VscodeProvider();
  private _sandbox: SandboxManager;
  // Lifecycle hooks: beforeTool / afterTool / onToolFailure
  private _hooks: ToolHook[] = [];
  private _telemetryHook: ReturnType<typeof createTelemetryHook> | undefined;
  // Compare 模式公平性限制：非 null 時，僅允許存取 compare-results/<ownDir>，禁止讀取其他模型的產出
  private _compareGuard: { ownDir: string } | null = null;
  // Compare 等模式在多次 handleAgent 呼叫間需保留任務樹，true 時 clearAgentTodos() 不動作
  private _suppressAutoClearTodos = false;

  public constructor(private readonly _callbacks: ToolExecutorCallbacks) {
    this._audit = new ToolAuditLog(this._callbacks.getExtensionContext());
    this._sandbox = new SandboxManager(this._callbacks.postToWebview, this._callbacks.log);
    this._policy = new ToolPolicies({
      postToWebview: this._callbacks.postToWebview,
      isWaAgentMode: this._callbacks.isWaAgentMode,
      log: this._callbacks.log,
      getAutoPilotServices: this._callbacks.getAutoPilotServices,
      getRecentTranscript: this._callbacks.getRecentTranscript,
    });
    // 將已提取的 Provider 註冊到 dispatch map
    for (const provider of [
      new GitProvider(),
      new JenkinsProvider(),
      new SearchProvider(),
      new ProcessProvider(),
      this._vscodeProvider,
      new FileSystemProvider(),
      new AtlassianProvider(),
      new NetworkProvider(),
      new BrowserBridgeProvider(),
      new IntegrationProvider(),
      new DevToolsProvider(),
      new LspProvider(),
      new BackgroundProvider(),
      new ComputerUseProvider(),
    ] as IToolProvider[]) {
      for (const tool of provider.tools) {
        this._providerMap.set(tool, provider);
      }
    }
    this._handlerRegistry = initializeCoreHandlers();
    // Wire built-in lifecycle hooks
    this._hooks.push(createAuditHook(this._audit, () => this._callbacks.getActiveSessionId()));
    this._telemetryHook = createTelemetryHook(this._callbacks.postToWebview);
    this._hooks.push(this._telemetryHook);
    this._hooks.push(createSlowToolWarningHook(this._callbacks.log));
  }

  public requestPermission(category: string, description: string, toolName = '', diff?: ToolPermissionDiff, extra?: ToolPermissionExtra): Promise<boolean> {
    return this._policy.requestPermission(category, description, toolName, diff, extra);
  }

  public hasPendingPermission(): boolean {
    return this._policy.hasPending();
  }

  public resolvePendingPermission(allow: boolean): boolean {
    return this._policy.resolvePending(allow);
  }

  /** 供 ollama-chat.ts 收到 webview 的 askUserResponse 訊息時呼叫，解開 ask_user 工具的 pending promise */
  public resolveAskUser(id: string, answer: string): boolean {
    return this._vscodeProvider.resolveAskUser(id, answer);
  }

  /** 放行所有等待中的 ask_user（停止 / 清除對話時呼叫），並通知 webview 收起提問列 */
  public cancelPendingAskUser(): void {
    this._vscodeProvider.cancelPendingAskUser();
    this._callbacks.postToWebview({ type: 'askUserCancel' });
  }

  public getAlwaysAllow(): ReadonlySet<string> {
    return this._policy.getAlwaysAllow();
  }

  public addAlwaysAllow(category: string): void {
    this._policy.addAlwaysAllow(category);
  }

  public clearAgentTodos(): void {
    if (this._suppressAutoClearTodos) { return; }
    this._vscodeProvider.clearTodos();
  }

  /** Compare 等模式需在多次 handleAgent 呼叫之間保留任務樹，設為 true 時 clearAgentTodos() 不動作 */
  public suppressAutoClearTodos(suppress: boolean): void {
    this._suppressAutoClearTodos = suppress;
  }

  /** 非經由 LLM 工具呼叫，直接新增一筆系統層級 todo（例如 Compare 模式為每個 LLM 建立的第一層節點） */
  public addSystemTodo(text: string, parentId?: number): number {
    const todo = this._vscodeProvider.addSystemTodo(text, parentId);
    this._callbacks.postToWebview({ type: 'agentTodoUpdate', todos: this._vscodeProvider.getTodos() });
    return todo.id;
  }

  /** 非經由 LLM 工具呼叫，直接標記指定 todo 為完成 */
  public markTodoDone(id: number): void {
    this._vscodeProvider.markDone(id);
    this._callbacks.postToWebview({ type: 'agentTodoUpdate', todos: this._vscodeProvider.getTodos() });
  }

  /** 之後 manage_todo(add) 若未指定 parent_id，自動掛為此 id 的子任務；傳 null 解除 */
  public setDefaultTodoParent(parentId: number | null): void {
    this._vscodeProvider.setDefaultParent(parentId);
  }

  /** 供影子督促人格取得未結案待辦項目 */
  public getAgentTodos(): { id: number; text: string; done: boolean }[] {
    return this._vscodeProvider.getTodos();
  }

  /** 影子工作區管理器（永遠只有一個實例，由 ToolExecutor 持有） */
  public getSandboxManager(): SandboxManager {
    return this._sandbox;
  }

  public getAuditLog(): AuditEntry[] {
    return this._audit.getAll();
  }

  public recordAuditEntry(tool: string, args: Record<string, unknown>, error: boolean): void {
    this._audit.push({
      ts: Date.now(),
      session: this._callbacks.getActiveSessionId(),
      tool,
      argsSnippet: summarizeToolArgsForAudit(args),
      error,
    });
  }

  /** Compare 模式期間限制工具只能存取 `compare-results/<ownDir>`，避免各模型互相偷看對方產出。傳 null 解除限制。 */
  public setCompareGuard(ownDir: string | null): void {
    this._compareGuard = ownDir ? { ownDir } : null;
    this._policy.setCompareAllowDir(ownDir);
  }

  private static readonly COMPARE_GUARD_PATH_KEYS = ['path', 'src', 'dest', 'new_path', 'a', 'b', 'path_a', 'path_b', 'root', 'file', 'cwd', 'include', 'output', 'output_dir', 'db_path'];

  private _normalizeForCompareGuard(raw: string, wsRoot: string): string {
    let p = raw.replace(/\\/g, '/');
    if (path.isAbsolute(raw)) {
      const rootPosix = wsRoot.replace(/\\/g, '/').replace(/\/+$/, '');
      const lower = p.toLowerCase();
      // 必須是路徑邊界：`/ws/proj-evil` 不是 `/ws/proj` 的子路徑
      if (lower === rootPosix.toLowerCase() || lower.startsWith(rootPosix.toLowerCase() + '/')) { p = p.slice(rootPosix.length); }
    }
    // 正規化 `..` / `.`：先前 `compare-results/own/../other/x` 能繞過前綴檢查而讀到其他模型的結果
    p = path.posix.normalize(p);
    return p.replace(/^\.\//, '').replace(/^\/+/, '');
  }

  /** 傳回禁止存取的訊息字串，或 null（允許存取）。 */
  private _checkCompareGuard(args: Record<string, unknown>, wsRoot: string): string | null {
    if (!this._compareGuard) { return null; }
    const { ownDir } = this._compareGuard;
    const ownPrefix = `compare-results/${ownDir}`;
    const candidates: string[] = [];
    for (const key of ToolExecutor.COMPARE_GUARD_PATH_KEYS) {
      const v = args[key];
      if (typeof v === 'string' && v) { candidates.push(v); }
    }
    if (Array.isArray(args.paths)) {
      for (const v of args.paths as unknown[]) { if (typeof v === 'string' && v) { candidates.push(v); } }
    }
    // shell 指令裡直接寫 compare-results/<其他模型>/… 也要擋（cat / type / Get-Content / cp …）
    const cmdText = [args.command, args.code].filter((v): v is string => typeof v === 'string').join('\n');
    if (cmdText) {
      for (const m of cmdText.matchAll(/compare-results[\\/]+([^\\/\s"'`;|&)]*)/g)) {
        if (m[1] !== ownDir) {
          return `\u{1F6AB} Compare \u6a21\u5f0f\u9650\u5236\uff1a\u6307\u4ee4\u4e2d\u5b58\u53d6\u4e86\u5176\u4ed6\u6a21\u578b\u7684\u6bd4\u8f03\u7d50\u679c\u76ee\u9304\u300ccompare-results/${m[1]}\u300d\uff0c\u8acb\u53ea\u5b58\u53d6\u4f60\u81ea\u5df1\u7684\u76ee\u9304\u300c${ownPrefix}\u300d\u3002`;
        }
      }
    }
    for (const raw of candidates) {
      const norm = this._normalizeForCompareGuard(raw, wsRoot);
      if (norm === 'compare-results') {
        return `\u{1F6AB} Compare \u6a21\u5f0f\u9650\u5236\uff1a\u7981\u6b62\u5217\u51fa compare-results \u6839\u76ee\u9304\uff08\u6703\u6d29\u6f0f\u5176\u4ed6\u6a21\u578b\u7684\u6bd4\u8f03\u7d50\u679c\uff09\u3002\u8acb\u76f4\u63a5\u5b58\u53d6\u4f60\u81ea\u5df1\u7684\u76ee\u9304\u300c${ownPrefix}\u300d\u3002`;
      }
      if (norm.startsWith('compare-results/') && norm !== ownPrefix && !norm.startsWith(`${ownPrefix}/`)) {
        return `\u{1F6AB} Compare \u6a21\u5f0f\u9650\u5236\uff1a\u7981\u6b62\u8b80\u53d6\u5176\u4ed6\u6a21\u578b\u7684\u6bd4\u8f03\u7d50\u679c\u300c${norm}\u300d\uff0c\u4ee5\u514d\u5f71\u97ff\u516c\u5e73\u6027\u3002\u8acb\u53ea\u5b58\u53d6\u4f60\u81ea\u5df1\u7684\u76ee\u9304\u300c${ownPrefix}\u300d\u3002`;
      }
    }
    return null;
  }

  /**
   * Register an external lifecycle hook. Returns an unsubscribe function.
   * Built-in hooks (audit, telemetry, slow-warning) are always active.
   */
  public registerHook(hook: ToolHook): () => void {
    this._hooks.push(hook);
    return () => { const i = this._hooks.indexOf(hook); if (i >= 0) this._hooks.splice(i, 1); };
  }

  /** Per-tool call telemetry snapshot for the current session. */
  public getToolTelemetry(): Readonly<Map<string, ToolCallStats>> | undefined {
    return this._telemetryHook?.getStats();
  }

  /** Wraps provider dispatch with beforeTool / afterTool / onToolFailure hooks. */
  private async _dispatchWithHooks(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
    execute: (effectiveArgs: Record<string, unknown>) => Promise<string>,
  ): Promise<string> {
    // beforeTool — each hook may modify args; null = block execution
    let effectiveArgs = args;
    for (const hook of this._hooks) {
      if (!hook.beforeTool) { continue; }
      let modified: Record<string, unknown> | null;
      try {
        modified = await hook.beforeTool(name, effectiveArgs, ctx);
      } catch (error) {
        this._callbacks.log(`[ToolHook:${hook.hookName ?? 'unnamed'}] beforeTool failed: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      if (modified === null) { return `\u26d4 \u5de5\u5177\u300c${name}\u300d\u88ab hook \u963b\u6b62\u57f7\u884c`; }
      effectiveArgs = modified;
    }

    const startMs = Date.now();
    let result: string;
    let thrownError: Error | undefined;

    try {
      result = await execute(effectiveArgs);
    } catch (e) {
      thrownError = e instanceof Error ? e : new Error(String(e));
      // onToolFailure — first hook that returns a string swallows the error
      for (const hook of this._hooks) {
        if (!hook.onToolFailure) { continue; }
        let fallback: string | undefined;
        try {
          fallback = await hook.onToolFailure(name, effectiveArgs, thrownError, ctx);
        } catch (hookError) {
          this._callbacks.log(`[ToolHook:${hook.hookName ?? 'unnamed'}] onToolFailure failed: ${hookError instanceof Error ? hookError.message : String(hookError)}`);
          continue;
        }
        if (fallback !== undefined) { return fallback; }
      }
      throw thrownError;
    }

    const durationMs = Date.now() - startMs;

    // afterTool — each hook may modify the result
    let finalResult = result;
    for (const hook of this._hooks) {
      if (!hook.afterTool) { continue; }
      let modified: string | undefined;
      try {
        modified = await hook.afterTool(name, effectiveArgs, finalResult, durationMs, ctx);
      } catch (error) {
        this._callbacks.log(`[ToolHook:${hook.hookName ?? 'unnamed'}] afterTool failed: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      if (modified !== undefined) { finalResult = modified; }
    }
    return finalResult;
  }

  /**
   * Transitional dispatcher: handlers own validation, classification, summaries,
   * and execution telemetry while providers continue to own their mature I/O code.
   */
  /** 會改變檔案系統內容的工具：執行後必須清掉 list_dir 的目錄列表快取（先前只有 delete_file 會清，且 key 格式還對不上，寫入 / 改名後 30 秒內列表是舊的） */
  private static readonly DIR_MUTATING_TOOLS = new Set([
    'write_file', 'replace_in_file', 'insert_in_file', 'replace_all_in_file', 'batch_replace',
    'rename_file', 'copy_file', 'delete_file', 'create_dir', 'todo_write', 'memory_write',
    'run_command', 'run_terminal', 'run_python', 'run_in_background', 'git_commit', 'lint_fix', 'generate_docs', 'organize_photos',
  ]);

  private async _dispatchProviderViaHandler(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
    provider: IToolProvider,
  ): Promise<string> {
    try {
      return await this._dispatchProviderViaHandlerInner(name, args, ctx, provider);
    } finally {
      if (ToolExecutor.DIR_MUTATING_TOOLS.has(name)) { this._cache.deletePrefix('ld:'); }
    }
  }

  private async _dispatchProviderViaHandlerInner(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
    provider: IToolProvider,
  ): Promise<string> {
    const handler = this._handlerRegistry.getHandler(name);
    if (!handler) {
      return this._dispatchWithHooks(name, args, ctx, (effectiveArgs) => provider.execute(name, effectiveArgs, ctx));
    }

    return this._dispatchWithHooks(name, args, ctx, async (effectiveArgs) => {
      const validation = handler.validate(name, effectiveArgs);
      if (!validation.valid) {
        return `❌ 工具「${name}」參數無效：${validation.error ?? '未知驗證錯誤'}`;
      }

      const normalizedArgs = validation.normalized ?? effectiveArgs;
      const classification = handler.classify(name, normalizedArgs);
      if (classification) {
        this._callbacks.log(
          `[ToolHandler:${handler.metadata.name}] ${name}: ${classification.category}; confirmation=${classification.requiresConfirmation}`,
        );
      }

      // The bridged executeTool intentionally invokes the selected provider directly.
      // Calling ToolExecutor.executeTool here would recurse into this handler.
      const result = await handler.execute(name, normalizedArgs, {
        ...ctx,
        executeTool: (_delegatedName, delegatedArgs) => provider.execute(name, delegatedArgs, ctx),
      });
      this._callbacks.log(`[ToolHandler] ${handler.audit(name, normalizedArgs, result)}`);
      return result.output;
    });
  }

  private static readonly TOOL_ALIASES: Record<string, string> = {
    // shell / 終端
    'run_shell_command':  'run_command',
    'shell':              'run_command',
    'execute_command':    'run_command',
    'bash':               'run_command',
    'terminal':           'run_terminal',
    'run_bash':           'run_command',
    'exec':               'run_command',
    // Python
    'python_interpreter': 'run_python',
    'python':             'run_python',
    'execute_python':     'run_python',
    'run_code':           'run_python',
    // 瀏覽器
    'browser':            'browser_navigate',
    'navigate':           'browser_navigate',
    'open_url':           'open_browser',
    'visit_url':          'browser_navigate',
    'web_browse':         'browser_navigate',
    // 檔案讀取
    'read_file_content':  'read_file',
    'get_file':           'read_file',
    'file_read':          'read_file',
    // 網路請求
    'http_get':           'http_request',
    'http_post':          'http_request',
    'request':            'http_request',
    'curl':               'fetch_url',
    'wget':               'fetch_url',
    // 搜尋
    'search':             'search_workspace',
    'grep':               'search_regex',
    'find':               'search_workspace',
    // meta 派發器別名
    'agent:run_tool':     'agent_run_tool',
    'run_tool':           'agent_run_tool',   // LLM 常誤用 run_tool 作為 meta-dispatcher
    'tool_call':          'agent_run_tool',
    'call_tool':          'agent_run_tool',
    'invoke_tool':        'agent_run_tool',
    // 檔案讀取備用名
    'view_file':          'read_file',
    'cat':                'read_file',
    'open_file':          'read_file',
    'show_file':          'read_file',
    // 分區讀取別名
    'grep_file':          'grep_file',   // 直接指向新工具
    'grep_log':           'grep_file',
    'read_log':           'grep_file',
    'tail_file':          'read_file_smart',
    'head_file':          'read_file_smart',
    'search_file':        'read_file_smart',
    'filter_file':        'read_file_smart',
  };

  public async executeTool(name: string, args: Record<string, unknown>): Promise<string> {
    // 工具名稱正規化：將常見替代名稱映射至正式名稱
    const resolved = ToolExecutor.TOOL_ALIASES[name] ?? name;
    if (resolved !== name) {
      this._callbacks.log(`executeTool: alias "${name}" → "${resolved}"`);
      return this.executeTool(resolved, args);
    }
    const folders = vscode.workspace.workspaceFolders ?? [];
    const wsRoot = folders[0]?.uri.fsPath ?? '';
    if (this._compareGuard) {
      const guardBlock = this._checkCompareGuard(args, wsRoot);
      if (guardBlock) { return guardBlock; }
    }
    const resolvePath = (p: string) => {
      if (!p) { return wsRoot; }
      if (path.isAbsolute(p)) { return p; }
      // Check if the relative path exists under any workspace folder
      for (const f of folders) {
        const candidate = path.join(f.uri.fsPath, p);
        // Return first folder that contains the relative prefix
        const rel = p.split(/[\\/]/)[0];
        if (rel) {
          try { require('fs').accessSync(path.join(f.uri.fsPath, rel)); return candidate; } catch { /* try next */ }
        }
      }
      return path.join(wsRoot, p);
    };

    /**
     * 三層優先順序路徑解析：
     *  1. 絕對路徑 / 相對路徑（存在於磁碟）→ 直接使用
     *  2. 找不到 → 查 VS Code 已開啟的 openTextDocuments（basename 或 相對路徑 suffix 比對）
     *  3. 還找不到 → workspace.findFiles 在整個工作區搜尋
     */
    const resolvePathWithPriority = async (raw: string): Promise<string> => {
      if (!raw) { return wsRoot; }
      // ① 絕對路徑直接用
      if (path.isAbsolute(raw)) {
        try { require('fs').accessSync(raw); return raw; } catch { /* fall through */ }
      }
      // ① 相對路徑：先嘗試 workspace folder 解析
      const candidate = resolvePath(raw);
      try { require('fs').accessSync(candidate); return candidate; } catch { /* not on disk */ }

      // ② 已開啟的 editor documents（不須在磁碟，可能是 untitled 或虛擬 FS）
      const rawBase = path.basename(raw).toLowerCase();
      const rawNorm = raw.replace(/\\/g, '/').toLowerCase();
      for (const doc of vscode.workspace.textDocuments) {
        const docPath = doc.uri.fsPath;
        const docNorm = docPath.replace(/\\/g, '/').toLowerCase();
        if (docNorm.endsWith(rawNorm) || path.basename(docPath).toLowerCase() === rawBase) {
          return docPath;
        }
      }

      // ③ workspace.findFiles 搜全工作區
      try {
        // 先嘗試精確 glob（保留原始路徑結構）
        const exactGlob = `**/${raw.replace(/\\/g, '/')}`;
        const found = await vscode.workspace.findFiles(exactGlob, '**/node_modules/**', 5);
        if (found.length > 0) {
          // 若多個結果，優先選最短路徑（最靠近根目錄）
          found.sort((a, b) => a.fsPath.length - b.fsPath.length);
          return found[0].fsPath;
        }
        // basename glob fallback
        const baseGlob = `**/${rawBase}`;
        const found2 = await vscode.workspace.findFiles(baseGlob, '**/node_modules/**', 5);
        if (found2.length > 0) {
          found2.sort((a, b) => a.fsPath.length - b.fsPath.length);
          return found2[0].fsPath;
        }
      } catch { /* ignore findFiles error */ }

      // fallback：回傳原始 resolvePath 結果（讓呼叫端的 stat 報「找不到」）
      return candidate;
    };

    // Shadow 路由分流：若 args.mode==='shadow' 或影子模式已啟動，將寫入類工具導入暗存區
    const _isShadowCall = (args as Record<string,unknown>)['mode'] === 'shadow';
    const _isSandboxActive = this._sandbox.isActive();
    if ((_isShadowCall || _isSandboxActive) && SHADOW_WRITE_TOOLS.has(name)) {
      if (!this._sandbox.isActive()) {
        this._sandbox.initShadow(Date.now().toString(36));
      }
      let shadowArgs: Record<string, unknown>;
      try {
        shadowArgs = this._sandbox.remapArgs(name, args);
      } catch (e) {
        // 例如路徑位於工作區之外：拒絕，不可退回「直接寫真實檔案」
        return `❌ 影子模式拒絕此操作：${e instanceof Error ? e.message : String(e)}`;
      }
      const provider = this._providerMap.get(name);
      if (provider) {
        const ctx: ToolExecutionContext = {
          callbacks: this._callbacks,
          cache: this._cache,
          audit: this._audit,
          wsRoot,
          folders,
          requestPermission: (cat, desc, tool, diff, extra) => this.requestPermission(cat, desc, tool ?? '', diff, extra),
          resolvePath,
          resolvePathSmart: resolvePathWithPriority,
          executeTool: (n, a) => this.executeTool(n, a),
          handleWhatsApp: (n, a) => this._callbacks.handleWhatsAppTool(n, a),
        };
        return this._dispatchProviderViaHandler(name, shadowArgs, ctx, provider);
      }
    }
    // Sandbox commands participate in the same lifecycle as registered providers.
    const sandboxContext: ToolExecutionContext = {
      callbacks: this._callbacks,
      cache: this._cache,
      audit: this._audit,
      wsRoot,
      folders,
      requestPermission: (cat, desc, tool, diff, extra) => this.requestPermission(cat, desc, tool ?? '', diff, extra),
      resolvePath,
      resolvePathSmart: resolvePathWithPriority,
      executeTool: (n, a) => this.executeTool(n, a),
      handleWhatsApp: (n, a) => this._callbacks.handleWhatsAppTool(n, a),
    };
    if (name === 'sandbox_init') return this._dispatchWithHooks(name, args, sandboxContext, async (eff) => {
      this._sandbox.initShadow(eff.session_id as string || Date.now().toString(36));
      return '✅ 影子工作區已初始化，後續寫入類操作將進入暫存區等待審核';
    });
    if (name === 'sandbox_verify') return this._dispatchWithHooks(name, args, sandboxContext, async () => {
      const result = await this._sandbox.verify();
      return result.output || (result.passed ? '✅ 驗證通過' : '❌ 驗證失敗');
    });
    if (name === 'sandbox_commit') return this._dispatchWithHooks(name, args, sandboxContext, async () => {
      const files = await this._sandbox.commit();
      return `✅ 已提交 ${files.length} 個檔案至實際工作區\n${files.join('\n')}`;
    });
    if (name === 'sandbox_rollback') return this._dispatchWithHooks(name, args, sandboxContext, async () => {
      this._sandbox.rollback();
      return '🗑️ 已回滚影子工作區，真實工作區未改動。';
    });
    if (name === 'sandbox_status') return this._dispatchWithHooks(name, args, sandboxContext, async () => {
      const state = this._sandbox.getState();
      return JSON.stringify({ status: state.status, files: state.files.length, shadowDir: state.shadowDir, verifyPassed: state.verifyPassed }, null, 2);
    });

    // Provider dispatch with lifecycle hooks (beforeTool / afterTool / onToolFailure)
    const _provider = this._providerMap.get(name);
    if (_provider) {
      const _ctx: ToolExecutionContext = {
        callbacks: this._callbacks,
        cache: this._cache,
        audit: this._audit,
        wsRoot,
        folders,
        requestPermission: (cat, desc, tool, diff, extra) => this.requestPermission(cat, desc, tool ?? '', diff, extra),
        resolvePath,
        resolvePathSmart: resolvePathWithPriority,
        executeTool: (n, a) => this.executeTool(n, a),
        handleWhatsApp: (n, a) => this._callbacks.handleWhatsAppTool(n, a),
      };
      return this._dispatchProviderViaHandler(name, args, _ctx, _provider);
    }


    // All tools dispatch via _providerMap; this path means no provider registered for the tool.
    return `\u274c \u672a\u77e5\u5de5\u5177\u300c${name}\u300d\uff0c\u8acb\u8a8d\u8b49\u5de5\u5177\u540d\u7a31\u6216\u5148\u547c\u53eb search_tools \u67e5\u8a62\u53ef\u7528\u5de5\u5177\u3002`;
  }
}
