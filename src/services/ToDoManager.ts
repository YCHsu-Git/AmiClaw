/**
 * ToDoManager — 重構後的任務管理系統
 * 
 * 解決原有問題：
 * 1. ✅ 持久化任務隊列（JSON 檔案） — 斷線後可恢復
 * 2. ✅ 完整的生命週期管理（pending/running/completed/failed）
 * 3. ✅ 自動重試與超時檢測
 * 4. ✅ 更可靠的文件監聽器管理
 * 5. ✅ 錯誤恢復與進度保存機制
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export enum ToDoTaskStatus {
  PENDING = 'pending',      // 等待執行
  RUNNING = 'running',      // 執行中
  COMPLETED = 'completed',  // 完成
  FAILED = 'failed',        // 失敗
  CANCELLED = 'cancelled',  // 已取消
}

export interface ToDoTask {
  id: string;
  filePath: string;
  prompt: string;
  status: ToDoTaskStatus;
  response?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  errorMessage?: string;
  retryCount: number;
  maxRetries: number;
  timeoutMs: number;
  lastHeartbeat?: number;  // 用於檢測是否卡住
}

export interface ToDoQueueData {
  version: string;
  tasks: ToDoTask[];
  lastProcessedId?: string;
  lastModified: string;
}

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;  // 5 分鐘
const DEFAULT_MAX_RETRIES = 3;
const QUEUE_FILE_NAME = '.amiclaw/todo-queue.json';
const HEARTBEAT_CHECK_INTERVAL = 30 * 1000;  // 30 秒檢查一次

export class ToDoManager {
  private _workspaceFolderUri?: vscode.Uri;
  private _queueFilePath?: string;
  private _queue: ToDoQueueData = { version: '1.0', tasks: [], lastModified: new Date().toISOString() };
  private _watchers: Map<string, vscode.FileSystemWatcher> = new Map();
  private _taskTimeouts: Map<string, NodeJS.Timeout> = new Map();
  private _heartbeatCheckInterval?: NodeJS.Timeout;
  private _outputChannel: vscode.OutputChannel;
  /**
   * 狀態監聽器清單。先前只有單一 slot：waitForTaskCompletion 每次都會把它覆蓋掉，
   * extension.ts 註冊的 AmiClawTodoLog.md 寫入回呼在第一個任務開始執行後就永遠失效。
   */
  private _statusListeners: Array<(task: ToDoTask) => void> = [];
  /** 實際執行任務的 Agent 入口（由 extension 注入）。未注入時退回「等待外部 updateTaskProgress」的舊行為。 */
  private _taskRunner?: (task: ToDoTask) => Promise<{ ok: boolean; response?: string; error?: string }>;
  /** 每個檔案最近一次處理過的內容：檔案被儲存（包含擴充自己清空檔案）時不會重複建立相同任務 */
  private _handledPrompts = new Map<string, string>();
  private _isProcessing = false;

  constructor(
    private context: vscode.ExtensionContext,
    outputChannel?: vscode.OutputChannel
  ) {
    this._outputChannel = outputChannel || vscode.window.createOutputChannel('AmiClaw-ToDoManager');
  }

  /**
   * 初始化 Manager —— 掃描 workspace folder 並載入已保存的隊列
   */
  async initialize(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
      this.log('無 workspace folder，跳過 ToDoManager 初始化');
      return;
    }

    this._workspaceFolderUri = folders[0].uri;
    const queueDir = vscode.Uri.joinPath(this._workspaceFolderUri, '.amiclaw');
    
    // 建立 .amiclaw 目錄（如果不存在）
    try {
      await vscode.workspace.fs.stat(queueDir);
    } catch {
      await vscode.workspace.fs.createDirectory(queueDir);
      this.log('已建立 .amiclaw 目錄');
    }

    this._queueFilePath = vscode.Uri.joinPath(this._workspaceFolderUri, QUEUE_FILE_NAME).fsPath;

    // 載入已保存的隊列
    await this.loadQueue();

    // 註冊監聽器
    this.registerWatchers();

    // 啟動心跳檢查（檢測卡住的任務）
    this.startHeartbeatCheck();

    this.log('ToDoManager 初始化完成，已載入 ' + this._queue.tasks.length + ' 個任務');
  }

  /**
   * 從 .amiclaw/todo-queue.json 載入隊列
   */
  private async loadQueue(): Promise<void> {
    if (!this._queueFilePath) return;

    try {
      const stat = fs.statSync(this._queueFilePath);
      if (stat.isFile()) {
        const content = fs.readFileSync(this._queueFilePath, 'utf-8');
        const parsed = JSON.parse(content) as ToDoQueueData;
        // 檔案可能被手動編輯 / 損毀成非預期的形狀：沒有 tasks 陣列就退回空隊列，否則後續每個 .tasks.find / .push 都會丟例外
        if (!parsed || !Array.isArray(parsed.tasks)) { throw new Error('invalid queue shape'); }
        this._queue = parsed;
        this.log(`已載入隊列：${this._queue.tasks.length} 個任務`);
      }
    } catch (e) {
      // 隊列檔案不存在或損毀，使用空隊列
      this._queue = { version: '1.0', tasks: [], lastModified: new Date().toISOString() };
      this.log('隊列檔案不存在，使用新隊列');
    }
  }

  /**
   * 保存隊列到磁碟
   */
  private async saveQueue(): Promise<void> {
    if (!this._queueFilePath) return;

    try {
      this._queue.lastModified = new Date().toISOString();
      const content = JSON.stringify(this._queue, null, 2);
      // clearWorkspaceData 會刪掉整個 .amiclaw/ 目錄：沒有 mkdir 的話之後每次寫入都靜默 ENOENT，直到重新載入
      fs.mkdirSync(path.dirname(this._queueFilePath), { recursive: true });
      fs.writeFileSync(this._queueFilePath, content, 'utf-8');
    } catch (e) {
      this.log('保存隊列失敗：' + (e instanceof Error ? e.message : String(e)));
    }
  }

  /**
   * 註冊 AmiClawToClaudeToDo.md 監聽器
   */
  private registerWatchers(): void {
    if (!this._workspaceFolderUri) return;

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const pattern = new vscode.RelativePattern(folder, 'AmiClawToClaudeToDo.md');
      const watcher = vscode.workspace.createFileSystemWatcher(pattern, false, false, true);

      watcher.onDidCreate(async (uri) => {
        this.log(`監聽：檔案建立 ${uri.fsPath}`);
        await this.processTodoFile(uri);
      });

      watcher.onDidChange(async (uri) => {
        this.log(`監聽：檔案變更 ${uri.fsPath}`);
        await this.processTodoFile(uri);
      });

      this._watchers.set(folder.uri.fsPath, watcher);
      this.context.subscriptions.push(watcher);
    }

    // 動態 workspace 變更時重新註冊
    this.context.subscriptions.push(
      vscode.workspace.onDidChangeWorkspaceFolders((e) => {
        for (const folder of e.added) {
          const pattern = new vscode.RelativePattern(folder, 'AmiClawToClaudeToDo.md');
          const watcher = vscode.workspace.createFileSystemWatcher(pattern, false, false, true);
          watcher.onDidCreate((uri) => this.processTodoFile(uri));
          watcher.onDidChange((uri) => this.processTodoFile(uri));
          this._watchers.set(folder.uri.fsPath, watcher);
          this.context.subscriptions.push(watcher);
          this.log(`新增 workspace folder 監聽器：${folder.uri.fsPath}`);
        }
      })
    );

    this.log(`已註冊 ${this._watchers.size} 個監聽器`);
  }

  /**
   * 處理 ToDo 檔案（防止重複，去抖 500ms）
   */
  private _processDebounce: ReturnType<typeof setTimeout> | undefined;
  private async processTodoFile(uri: vscode.Uri, delayMs = 500): Promise<void> {
    clearTimeout(this._processDebounce);
    this._processDebounce = setTimeout(async () => {
      try {
        const bytes = await vscode.workspace.fs.readFile(uri);
        const prompt = Buffer.from(bytes).toString('utf-8').trim();

        if (!prompt) {
          this.log('檔案為空，跳過');
          return;
        }

        // 去重：同一檔案內容與上次相同、或已有相同內容的任務在排隊 / 執行中，就不再建立
        if (this._handledPrompts.get(uri.fsPath) === prompt
            || this._queue.tasks.some(t => t.prompt === prompt && (t.status === ToDoTaskStatus.PENDING || t.status === ToDoTaskStatus.RUNNING))) {
          this.log('內容與先前任務相同，跳過');
          return;
        }
        this._handledPrompts.set(uri.fsPath, prompt);

        // 建立新任務
        const taskId = `todo-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        const task: ToDoTask = {
          id: taskId,
          filePath: uri.fsPath,
          prompt,
          status: ToDoTaskStatus.PENDING,
          createdAt: new Date().toISOString(),
          retryCount: 0,
          maxRetries: DEFAULT_MAX_RETRIES,
          timeoutMs: DEFAULT_TIMEOUT_MS,
        };

        this._queue.tasks.push(task);
        await this.saveQueue();

        this.log(`已建立任務 ${taskId}：${prompt.length} 字`);
        this.notifyStatusChanged(task);

        // 立即嘗試處理
        await this.processNextTask();
      } catch (e) {
        this.log('processTodoFile 錯誤：' + (e instanceof Error ? e.message : String(e)));
      }
    }, delayMs);
  }

  /**
   * 處理隊列中的下一個任務
   */
  async processNextTask(): Promise<void> {
    if (this._isProcessing) {
      this.log('已有任務在處理中，跳過');
      return;
    }

    // 查找下一個待執行的任務
    const nextTask = this._queue.tasks.find(t => t.status === ToDoTaskStatus.PENDING);
    if (!nextTask) {
      this.log('隊列為空，無任務可處理');
      return;
    }

    this._isProcessing = true;
    try {
      await this.executeTask(nextTask);
    } finally {
      this._isProcessing = false;
      // 遞歸處理下一個任務
      await this.processNextTask();
    }
  }

  /**
   * 執行單個任務
   */
  private async executeTask(task: ToDoTask): Promise<void> {
    try {
      task.status = ToDoTaskStatus.RUNNING;
      task.startedAt = new Date().toISOString();
      task.lastHeartbeat = Date.now();
      await this.saveQueue();
      this.notifyStatusChanged(task);

      this.log(`開始執行任務 ${task.id}`);

      // 設置超時保護
      const timeout = new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('任務執行超時')), task.timeoutMs)
      );

      if (this._taskRunner) {
        // 實際把 prompt 交給 Agent 執行（先前整個流程沒有任何程式會這麼做，任務只會空等到逾時、重試 3 次後失敗）
        const runner = this._taskRunner;
        const res: { ok: boolean; response?: string; error?: string } = await Promise.race([runner(task), timeout.then(() => ({ ok: false, error: '任務執行超時' }))]);
        if (!res.ok) { throw new Error(res.error || '任務執行失敗'); }
        await this.updateTaskProgress(task.id, res.response ?? '', true);
      } else {
        // 等待任務完成或超時
        await Promise.race([this.waitForTaskCompletion(task), timeout]);
      }

      // 若執行成功，狀態應已被 updateTaskProgress 設置為 COMPLETED
    } catch (e) {
      const errorMsg = e instanceof Error ? e.message : String(e);

      if (task.retryCount < task.maxRetries) {
        task.status = ToDoTaskStatus.PENDING;
        task.retryCount++;
        task.errorMessage = errorMsg;
        this.log(`任務 ${task.id} 失敗，準備重試（${task.retryCount}/${task.maxRetries}）：${errorMsg}`);
      } else {
        task.status = ToDoTaskStatus.FAILED;
        task.errorMessage = errorMsg;
        task.completedAt = new Date().toISOString();
        this.log(`任務 ${task.id} 最終失敗：${errorMsg}`);
      }

      await this.saveQueue();
      this.notifyStatusChanged(task);
    }
  }

  /**
   * 等待任務完成（由外部通過 updateTaskProgress 觸發）
   */
  private async waitForTaskCompletion(task: ToDoTask): Promise<void> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('等待任務完成超時'));
      }, task.timeoutMs);

      const listener = (completedTask: ToDoTask) => {
        if (completedTask.id === task.id && 
            (completedTask.status === ToDoTaskStatus.COMPLETED || 
             completedTask.status === ToDoTaskStatus.FAILED)) {
          clearTimeout(timeout);
          resolve();
        }
      };

      // 以獨立 listener 註冊（完成後移除），不再覆蓋其他監聽器
      const wrapped = (t: ToDoTask) => {
        listener(t);
        if (t.id === task.id && (t.status === ToDoTaskStatus.COMPLETED || t.status === ToDoTaskStatus.FAILED)) {
          this._statusListeners = this._statusListeners.filter(l => l !== wrapped);
        }
      };
      this._statusListeners.push(wrapped);
    });
  }

  /**
   * 外部 API：更新任務進度（由 ollama-chat.ts 呼叫）
   * 
   * @param taskId 任務 ID
   * @param partial 部分內容（append 到 response）
   * @param completed 是否完成
   */
  private _progressSaveTimer?: NodeJS.Timeout;

  async updateTaskProgress(taskId: string, partial?: string, completed = false): Promise<void> {
    const task = this._queue.tasks.find(t => t.id === taskId);
    if (!task) {
      this.log(`找不到任務 ${taskId}`);
      return;
    }

    if (partial) {
      task.response = (task.response || '') + partial;
    }

    if (completed) {
      task.status = ToDoTaskStatus.COMPLETED;
      task.completedAt = new Date().toISOString();
      this.log(`任務 ${taskId} 已完成（${(task.response || '').length} 字）`);
    }

    task.lastHeartbeat = Date.now();
    if (completed) {
      if (this._progressSaveTimer) { clearTimeout(this._progressSaveTimer); this._progressSaveTimer = undefined; }
      await this.saveQueue();
    } else {
      // 串流中的每個 chunk 都同步重寫整個 JSON 檔太浪費：合併為 1 秒一次
      if (!this._progressSaveTimer) {
        this._progressSaveTimer = setTimeout(() => { this._progressSaveTimer = undefined; void this.saveQueue(); }, 1000);
      }
    }
    this.notifyStatusChanged(task);
  }

  /**
   * 心跳檢查 —— 檢測卡住的任務並重試
   */
  private startHeartbeatCheck(): void {
    if (this._heartbeatCheckInterval) clearInterval(this._heartbeatCheckInterval);

    this._heartbeatCheckInterval = setInterval(() => {
      const now = Date.now();
      for (const task of this._queue.tasks) {
        if (task.status === ToDoTaskStatus.RUNNING) {
          const elapsed = now - (task.lastHeartbeat || 0);
          // 如果超過超時時間 + 1 分鐘還沒更新，認定為卡住
          if (elapsed > task.timeoutMs + 60 * 1000) {
            this.log(`檢測到卡住的任務 ${task.id}（${(elapsed / 1000).toFixed(0)}s 未更新），標記為失敗`);
            task.status = ToDoTaskStatus.FAILED;
            task.errorMessage = '檢測到卡住，未按時完成';
            task.completedAt = new Date().toISOString();
          }
        }
      }
      this.saveQueue();
    }, HEARTBEAT_CHECK_INTERVAL);
  }

  /**
   * 獲取所有任務
   */
  getTasks(filter?: ToDoTaskStatus): ToDoTask[] {
    if (filter) {
      return this._queue.tasks.filter(t => t.status === filter);
    }
    return this._queue.tasks;
  }

  /**
   * 清理已完成的任務（保留失敗任務用於偵錯）
   */
  async cleanupCompletedTasks(): Promise<void> {
    const before = this._queue.tasks.length;
    this._queue.tasks = this._queue.tasks.filter(t => t.status !== ToDoTaskStatus.COMPLETED);
    const after = this._queue.tasks.length;
    await this.saveQueue();
    this.log(`清理已完成任務：${before} → ${after}`);
  }

  /**
   * 取消任務
   */
  async cancelTask(taskId: string): Promise<void> {
    const task = this._queue.tasks.find(t => t.id === taskId);
    if (task) {
      task.status = ToDoTaskStatus.CANCELLED;
      task.completedAt = new Date().toISOString();
      await this.saveQueue();
      this.notifyStatusChanged(task);
      this.log(`已取消任務 ${taskId}`);
    }
  }

  /**
   * 狀態變更通知
   */
  private notifyStatusChanged(task: ToDoTask): void {
    for (const l of [...this._statusListeners]) {
      try { l(task); } catch (e) { this.log('狀態監聽器錯誤：' + (e instanceof Error ? e.message : String(e))); }
    }
  }

  /**
   * 註冊狀態變更監聽器
   */
  onTaskStatusChanged(callback: (task: ToDoTask) => void): void {
    this._statusListeners.push(callback);
  }

  /** 注入實際執行任務的 Agent 入口 */
  setTaskRunner(runner: (task: ToDoTask) => Promise<{ ok: boolean; response?: string; error?: string }>): void {
    this._taskRunner = runner;
  }

  /**
   * 日誌記錄
   */
  private log(msg: string): void {
    const timestamp = new Date().toISOString();
    this._outputChannel.appendLine(`[${timestamp}] ${msg}`);
  }

  /**
   * 重置記憶體中的隊列（在外部刪除 .amiclaw 資料夾後呼叫，避免之後又寫回舊資料）
   */
  resetQueue(): void {
    this._queue = { version: '1.0', tasks: [], lastModified: new Date().toISOString() };
    this.log('隊列已重置（.amiclaw 資料夾已被清除）');
  }

  /**
   * 清理資源
   */
  dispose(): void {
    for (const watcher of this._watchers.values()) {
      watcher.dispose();
    }
    this._watchers.clear();

    for (const timeout of this._taskTimeouts.values()) {
      clearTimeout(timeout);
    }
    this._taskTimeouts.clear();

    if (this._heartbeatCheckInterval) {
      clearInterval(this._heartbeatCheckInterval);
    }

    if (this._processDebounce) {
      clearTimeout(this._processDebounce);
    }
  }
}
