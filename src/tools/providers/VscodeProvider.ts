// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.

import * as vscode from 'vscode';
import * as path from 'path';
import type { IToolProvider, ToolExecutionContext } from './IToolProvider';

const TOOLS = new Set(['vscode_action', 'manage_todo', 'ask_user']);

export type AgentTodo = { id: number; text: string; done: boolean; parentId?: number };

export class VscodeProvider implements IToolProvider {
  readonly tools: ReadonlySet<string> = TOOLS;
  private _todos: AgentTodo[] = [];
  // 非 null 時，新增的 todo 若未指定 parent_id，會自動歸入此父任務（供 Compare 等模式為每個 LLM 建立第二層子任務）
  private _defaultParentId: number | null = null;
  // ask_user：等待使用者於 webview 點選選項/輸入答案的 pending promise，key 為請求 id
  private _pendingAskUser = new Map<string, (answer: string) => void>();

  /** 由 ollama-chat.ts 收到 webview 的 askUserResponse 訊息時呼叫，解開對應的 pending promise */
  resolveAskUser(id: string, answer: string): boolean {
    const resolve = this._pendingAskUser.get(id);
    if (!resolve) return false;
    this._pendingAskUser.delete(id);
    resolve(answer);
    return true;
  }

  /** Called by ToolExecutor.clearAgentTodos() */
  clearTodos(): void {
    this._todos = [];
  }

  /** Called by ToolExecutor.getAgentTodos() */
  getTodos(): AgentTodo[] {
    return this._todos;
  }

  /** 以現有最大 id + 1 配號：範圍性 clear 會移除中間項目，不能用 length + 1 否則 id 會重複 */
  private _nextTodoId(): number {
    return this._todos.reduce((max, t) => Math.max(max, t.id), 0) + 1;
  }

  /** 設定無 parent_id 時自動歸屬的父任務 id，傳 null 解除 */
  setDefaultParent(id: number | null): void {
    this._defaultParentId = id;
  }

  /** 使用者按停止或清除對話時，放行所有等待中的 ask_user，避免 Agent 永遠卡住 */
  cancelPendingAskUser(): void {
    for (const resolve of this._pendingAskUser.values()) { resolve('（使用者已取消，未回答）'); }
    this._pendingAskUser.clear();
  }

  /** 非經由 LLM 工具呼叫，直接從後端新增一筆 todo（例如 Compare 每個 LLM 的頂層節點） */
  addSystemTodo(text: string, parentId?: number): AgentTodo {
    const todo: AgentTodo = { id: this._nextTodoId(), text, done: false };
    if (parentId !== undefined) { todo.parentId = parentId; }
    this._todos.push(todo);
    return todo;
  }

  /** 非經由 LLM 工具呼叫，直接標記指定 todo 完成 */
  markDone(id: number): void {
    const item = this._todos.find(t => t.id === id);
    if (item) { item.done = true; }
  }

  execute(name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<string> {
    switch (name) {
      case 'vscode_action': return this._vscodeAction(args, ctx);
      case 'manage_todo':   return Promise.resolve(this._manageTodo(args, ctx));
      case 'ask_user':      return this._askUser(args, ctx);
      default: return Promise.resolve(`VscodeProvider: unknown tool "${name}"`);
    }
  }

  private async _vscodeAction(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<string> {
    const wsRoot = (vscode.workspace.workspaceFolders ?? [])[0]?.uri.fsPath ?? '';
    const resolvePath = (p: string) => path.isAbsolute(p) ? p : path.join(wsRoot, p);
    const action = (args.action as string) || '';
    if (action === 'open_file') {
      const fpath = resolvePath(args.path as string || '');
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fpath));
      const editor = await vscode.window.showTextDocument(doc, { preview: true });
      if (args.line) {
        const pos = new vscode.Position(Math.max(0, Number(args.line) - 1), 0);
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
      }
      return `已開啟 ${fpath}${args.line ? ` 第 ${args.line} 行` : ''}`;
    }
    if (action === 'get_workspace_info') {
      const wsFolders = vscode.workspace.workspaceFolders ?? [];
      const openDocs  = vscode.workspace.textDocuments.filter(d => !d.isUntitled && d.uri.scheme === 'file');
      return `工作區: ${wsFolders.map(f => f.uri.fsPath).join(', ') || '(none)'}\n開啟中檔案:\n${openDocs.map(d => d.uri.fsPath).join('\n') || '(none)'}`;
    }
    if (action === 'show_notification') {
      vscode.window.showInformationMessage(String(args.message ?? ''));
      return '已顯示通知';
    }
    if (action === 'run_command') {
      const cmdId = String(args.command ?? '').trim();
      if (!cmdId) return 'run_command 需要 command 參數';
      // 這些指令等同「在終端機執行任意文字 / 任務」，繞過 run_command 的核准流程，一律禁止
      if (/^workbench\.action\.terminal\.(send|run)/i.test(cmdId) || /^workbench\.action\.tasks\.(runTask|reRunTask)/i.test(cmdId)) {
        return `❌ 禁止透過 vscode_action 執行 ${cmdId}（等同執行 shell 指令），請改用 run_command 工具`;
      }
      const cmdArgs = Array.isArray(args.args) ? args.args : [];
      const argPreview = cmdArgs.length ? ` ${JSON.stringify(cmdArgs).slice(0, 200)}` : '';
      const allowed = await ctx.requestPermission('run', `VS Code 指令: ${cmdId}${argPreview}`, 'vscode_action');
      if (!allowed) return '使用者已拒絕執行 VS Code 指令';
      await vscode.commands.executeCommand(cmdId, ...cmdArgs);
      return `已執行 VS Code 指令: ${cmdId}`;
    }
    return `未知 vscode_action: ${action}`;
  }

  /**
   * 讓 Agent 主動丟出一個帶選項按鈕的問題，等待使用者於 webview 點選（或輸入自由文字）後才 resolve。
   * 用於取代純文字提問——結構化的 tool call + tool result 會完整留在對話紀錄裡，
   * 不會像純文字提問一樣在後續回合被模型自己忘記問過什麼。
   */
  private _askUser(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<string> {
    const question = String(args.question ?? '').trim();
    if (!question) return Promise.resolve('ask_user 錯誤：question 為必填參數');
    const options = (Array.isArray(args.options) ? args.options : [])
      .map((o) => String(o).trim())
      .filter(Boolean)
      .slice(0, 8);
    const allowFreeform = args.allow_freeform !== false;
    const id = `ask_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise<string>((resolve) => {
      this._pendingAskUser.set(id, resolve);
      ctx.callbacks.postToWebview({ type: 'askUserRequest', id, question, options, allowFreeform });
    }).then((answer) => `使用者回答：${answer}`);
  }

  private _manageTodo(args: Record<string, unknown>, ctx: ToolExecutionContext): string {
    const action = (args.action as string) || 'list';
    if (action === 'add') {
      const text = args.text as string;
      if (!text) return '請提供 todo 內容 (text 參數)';
      const explicitParent = args.parent_id !== undefined ? Number(args.parent_id) : undefined;
      const parentId = explicitParent !== undefined ? explicitParent : (this._defaultParentId ?? undefined);
      if (parentId !== undefined && !this._todos.some(t => t.id === parentId)) return `找不到父任務 #${parentId}`;
      const todo: AgentTodo = { id: this._nextTodoId(), text, done: false };
      if (parentId !== undefined) { todo.parentId = parentId; }
      this._todos.push(todo);
      ctx.callbacks.postToWebview({ type: 'agentTodoUpdate', todos: [...this._todos] });
      return `已新增 Todo #${todo.id}${parentId !== undefined ? `（父任務 #${parentId} 的子任務）` : ''}: ${text}`;
    }
    if (action === 'done') {
      const id   = Number(args.id);
      const item = this._todos.find(t => t.id === id);
      if (!item) return `找不到 Todo #${id}`;
      item.done = true;
      ctx.callbacks.postToWebview({ type: 'agentTodoUpdate', todos: [...this._todos] });
      return `✅ Todo #${id} 已完成: ${item.text}`;
    }
    if (action === 'clear') {
      if (this._defaultParentId !== undefined && this._defaultParentId !== null) {
        // 有預設父任務範圍時（如 Compare 模式），僅清除此範圍內的子任務，避免波及其他 LLM 的清單
        const scopeId = this._defaultParentId;
        this._todos = this._todos.filter(t => t.id === scopeId || t.parentId !== scopeId);
      } else {
        this._todos = [];
      }
      ctx.callbacks.postToWebview({ type: 'agentTodoUpdate', todos: [...this._todos] });
      return 'Todo 清單已清空';
    }
    if (this._todos.length === 0) return 'Todo 清單是空的，請先用 add 新增任務';
    const scopeId = this._defaultParentId;
    const visible = (scopeId !== undefined && scopeId !== null)
      ? this._todos.filter(t => t.id === scopeId || t.parentId === scopeId)
      : this._todos;
    return visible.map(t => `${t.parentId !== undefined ? '  ↳ ' : ''}${t.done ? '✅' : '⏳'} #${t.id}: ${t.text}`).join('\n');
  }
}
