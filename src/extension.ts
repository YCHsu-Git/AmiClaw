import { BrowserBridge, newBridgeToken, setBrowserBridge } from './browser-bridge';
import { refreshIntegrationFlags } from './context/IntegrationFlags';
import { getRemoteConsole } from './remote-console';
import { getBrowserBridge } from './browser-bridge';
import * as osMod from 'os';
import { ButlerService } from './butler/ButlerService';
import { FileCheckpointStore, setFileCheckpoints, getFileCheckpoints } from './tools/FileCheckpoints';
import * as nodePath from 'path';
import * as nodeCrypto from 'crypto';
import { cleanupScreenshotTemp } from './tools/providers/BrowserBridgeProvider';
import { sanitizeMessages, runPhoneChat } from './phone-chat';
import { showSettingsPanel } from './settings-panel';
import * as vscode from 'vscode';
import { exec as nodeExec } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
const exec = promisify(nodeExec);
import { OllamaChatPanel } from './ollama-chat';
import * as fs from 'fs';
import { ensureTailscaleCert } from './tailscale';
import { showPairingQr } from './pairing-qr';
import { PairingServer, findTailscaleIp, isTailscaleAddress, TlsOptions } from './pairing';
import { setAutoPilotActive, setAutoPilotEnabledBySetting } from './autopilot';
import { ToDoManager } from './services/ToDoManager';
import { HeartbeatService } from './services/HeartbeatService';
import * as memdir from './memdir/memdir';
import paths from './memdir/paths';

interface ChatSessionInfo { id: string; title: string; }

let pairing: PairingServer;

class ChatSessionsProvider implements vscode.TreeDataProvider<ChatSessionInfo> {
  private _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private context: vscode.ExtensionContext) {}

  refresh(): void { this._onDidChangeTreeData.fire(); }

  getTreeItem(session: ChatSessionInfo): vscode.TreeItem {
    const activeId = this.context.workspaceState.get<string>('amiAiClaw.activeSessionId', 'default');
    const isActive = session.id === activeId;
    const item = new vscode.TreeItem(session.title, vscode.TreeItemCollapsibleState.None);
    item.command = { command: 'amiAiClaw.switchChatSession', title: '切換到此聊天', arguments: [session.id] };
    item.iconPath = new vscode.ThemeIcon(isActive ? 'comment-discussion' : 'comment');
    item.contextValue = 'chatSession';
    item.tooltip = session.title;
    if (isActive) { item.description = '▶ 活躍'; }
    return item;
  }

  getChildren(): vscode.ProviderResult<ChatSessionInfo[]> {
    const sessions = this.context.workspaceState.get<ChatSessionInfo[]>('amiAiClaw.sessions', []);
    return sessions.length > 0 ? sessions : [{ id: 'default', title: '聊天 1' }];
  }
}

function openAndSend(context: vscode.ExtensionContext, msg: object) {
  // createOrShow 為 async（內部會 await sidebar.focus），需先等它完成再 post
  void (async () => {
    try {
      await OllamaChatPanel.createOrShow(context);
      const panel = OllamaChatPanel.currentPanel;
      if (panel) {
        await panel.waitForWebviewReady();
        panel.postMessageToWebview(msg);
      }
    } catch (e) {
      OllamaChatPanel.reportDiagnostic('openAndSend failed', e);
      OllamaChatPanel.revealDiagnostics();
      void vscode.window.showErrorMessage('AmiClaw 無法開啟，請查看輸出視窗「AmiClaw Diagnostics」。');
    }
  })();
}

export function activate(context: vscode.ExtensionContext) {
  pairing = new PairingServer(5 * 60_000, {
    load: () => context.globalState.get<string[]>('amiAiClaw.pairedTokens', []),
    save: (hashes) => { void context.globalState.update('amiAiClaw.pairedTokens', hashes); }
  }, (addr) =>
    !vscode.workspace.getConfiguration('amiAiClaw').get<boolean>('pairing.tailscaleOnly', true)
    || isTailscaleAddress(addr),
  async (body, emit, signal) => {
    if (!vscode.workspace.getConfiguration('amiAiClaw').get<boolean>('pairing.chatEnabled', true)) {
      emit({ t: 'error', message: '電腦端已停用手機聊天。' }); return;
    }
    const messages = sanitizeMessages((body as { messages?: unknown } | null)?.messages);
    if (!messages) { emit({ t: 'error', message: '訊息格式錯誤。' }); return; }
    await runPhoneChat(messages, ev => emit(ev), signal);
  }, {
    enabled: () => vscode.workspace.getConfiguration('amiAiClaw').get<boolean>('pairing.agentEnabled', false),
    status: async () => {
      const hub = getRemoteConsole();
      const cfg = vscode.workspace.getConfiguration('amiAiClaw');
      return {
        enabled: cfg.get<boolean>('pairing.agentEnabled', false),
        panelOpen: !!OllamaChatPanel.currentPanel,
        workspace: (vscode.workspace.workspaceFolders?.[0]?.name ?? '').slice(0, 40),
        ...hub.state, seq: hub.lastSeq,
        model: cfg.get<string>('model', ''),
        host: { memUsedPct: Math.round((1 - osMod.freemem() / osMod.totalmem()) * 100), uptimeMin: Math.round(osMod.uptime() / 60) },
        bridgeConnected: !!getBrowserBridge()?.connected,
        now: Date.now(),
      };
    },
    subscribe: (since, emit) => getRemoteConsole().subscribe(since, e => emit(e)),
    run: async prompt => {
      if (!vscode.workspace.getConfiguration('amiAiClaw').get<boolean>('pairing.agentEnabled', false)) { return { ok: false, error: '電腦端未啟用手機 Agent 控制。' }; }
      if (!OllamaChatPanel.currentPanel) { await OllamaChatPanel.createOrShow(context); await new Promise(r => setTimeout(r, 1500)); }
      const p = OllamaChatPanel.currentPanel;
      return p ? p.remoteRun(prompt) : { ok: false, error: '無法開啟 AmiClaw 面板。' };
    },
    stop: () => { OllamaChatPanel.currentPanel?.remoteStop(); return { ok: true }; },
    permission: allow => OllamaChatPanel.currentPanel?.remotePermission(allow) ?? { ok: false, error: '面板未開啟。' },
    models: async () => {
      if (!OllamaChatPanel.currentPanel) { await OllamaChatPanel.createOrShow(context); await new Promise(r => setTimeout(r, 1500)); }
      const p = OllamaChatPanel.currentPanel;
      return p ? p.remoteModels() : { models: [], current: '' };
    },
    setModel: async id => {
      const p = OllamaChatPanel.currentPanel;
      return p ? p.remoteSetModel(id) : { ok: false, error: '面板未開啟。' };
    },
  });
  // ── 瀏覽器橋接（OpenHoloTab）：預設關閉；啟用後只監聽 127.0.0.1 ──
  let bridge: BrowserBridge | undefined;
  const syncBridge = async () => {
    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    const want = cfg.get<boolean>('browserBridge.enabled', false);
    if (!want) { bridge?.stop(); bridge = undefined; setBrowserBridge(undefined); return; }
    if (bridge?.running) { return; }
    let token = await context.secrets.get('amiAiClaw.browserBridgeToken');
    if (!token) { token = newBridgeToken(); await context.secrets.store('amiAiClaw.browserBridgeToken', token); }
    bridge = new BrowserBridge(token);
    try { await bridge.start(cfg.get<number>('browserBridge.port', 8766)); setBrowserBridge(bridge); }
    catch (e) { bridge = undefined; void vscode.window.showErrorMessage('瀏覽器橋接啟動失敗：' + (e instanceof Error ? e.message : String(e))); }
  };
  cleanupScreenshotTemp();
  try {
    const wsKey = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? 'no-workspace';
    const h = nodeCrypto.createHash('sha1').update(wsKey).digest('hex').slice(0, 12);
    setFileCheckpoints(new FileCheckpointStore(nodePath.join(context.globalStorageUri.fsPath, 'checkpoints', h)));
  } catch { /* 無法建立還原點儲存區時停用此功能 */ }
  void syncBridge();
  void refreshIntegrationFlags();
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(ev => { if (ev.affectsConfiguration('amiAiClaw')) { void refreshIntegrationFlags(); } }));
  const butlerSvc = new ButlerService(context);
  butlerSvc.sync();
  context.subscriptions.push(butlerSvc, vscode.workspace.onDidChangeConfiguration(ev => { if (ev.affectsConfiguration('amiAiClaw.butler')) { butlerSvc.sync(); } }));
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(ev => { if (ev.affectsConfiguration('amiAiClaw.browserBridge')) { void syncBridge(); } }),
    { dispose: () => { bridge?.stop(); setBrowserBridge(undefined); } },
  );
  // ── Initialize AutoPilot State (Critical fix: was missing) ──────────────
  const autoPilotCfg = vscode.workspace.getConfiguration('amiAiClaw');
  const apEnabled = autoPilotCfg.get<boolean>('autoPilotEnabled', false);
  setAutoPilotEnabledBySetting(apEnabled);
  if (apEnabled) {
    setAutoPilotActive(true);
  } else {
    setAutoPilotActive(false);
  }

  OllamaChatPanel.reportDiagnostic('activate:start');
  const sessionsProvider = new ChatSessionsProvider(context);

  // ── 固定側邊欄 WebviewView Provider ──────────────────────────────────────
  const viewProvider: vscode.WebviewViewProvider = {
    resolveWebviewView(view: vscode.WebviewView) {
      try {
        OllamaChatPanel.createFromView(view, context);
      } catch (e) {
        OllamaChatPanel.reportDiagnostic('resolveWebviewView failed', e);
        OllamaChatPanel.revealDiagnostics();
        void vscode.window.showErrorMessage('AmiClaw 側邊欄初始化失敗，請查看輸出視窗「AmiClaw Diagnostics」。');
      }
    }
  };
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('amiAiClaw.chatView', viewProvider, {
      webviewOptions: { retainContextWhenHidden: true }
    })
  );

  // VS Code 開啟時自動在背景初始化（不顯示 panel）以接受 WhatsApp 指令
  try {
    OllamaChatPanel.createSilent(context);
  } catch (e) {
    OllamaChatPanel.reportDiagnostic('createSilent failed', e);
  }

  // ── 新 ToDoManager 系統：持久化、重試、斷線恢復 ──────────────────────────────
  const toDoManager = new ToDoManager(context);
  void toDoManager.initialize().catch(e => {
    OllamaChatPanel.reportDiagnostic('ToDoManager 初始化失敗', e);
  });

  // 連接 ToDoManager 與 Agent 執行流程
  toDoManager.onTaskStatusChanged((task) => {
    // 當任務完成時，記錄到 AmiClawTodoLog.md
    if (task.status === 'completed' && task.response) {
      const folders = vscode.workspace.workspaceFolders ?? [];
      void (async () => {
        let logFolder = folders[0]?.uri;
        for (const folder of folders) {
          try {
            await vscode.workspace.fs.stat(vscode.Uri.joinPath(folder.uri, 'AmiClawToClaudeToDo.md'));
            logFolder = folder.uri;
            break;
          } catch { /* 不在這個 folder */ }
        }
        if (!logFolder) return;

        const logUri = vscode.Uri.joinPath(logFolder, 'AmiClawTodoLog.md');
        const ts = new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
        const entry = `\n---\n## 📋 ${ts} 任務 (ID: ${task.id})\n${task.prompt}\n\n## 🤖 ${ts} Agent 回應\n${task.response}\n`;
        try {
          let existing = '';
          try {
            const b = await vscode.workspace.fs.readFile(logUri);
            existing = Buffer.from(b).toString('utf8');
          } catch { /* 第一次建立 */ }
          const newContent = Buffer.from(existing + entry, 'utf8');
          await vscode.workspace.fs.writeFile(logUri, newContent);
          vscode.window.setStatusBarMessage(`📝 AmiClaw：任務 ${task.id} 已完成並記錄`, 5000);
        } catch (e) {
          OllamaChatPanel.reportDiagnostic('ToDoLog 寫入失敗', e);
        }
      })();
    }
  });

  // 把任務交給 Agent 執行：先前 ToDoManager 只會「等待外部通知」，而全專案沒有任何程式會通知它，
  // 每個任務都會空等 5 分鐘 → 重試 3 次 → 失敗。
  toDoManager.setTaskRunner(async (task) => {
    const panel = OllamaChatPanel.currentPanel;
    if (!panel) { return { ok: false, error: 'AmiClaw 聊天面板尚未開啟，無法執行 ToDo 任務' }; }
    return panel.runTodoTask(task.prompt);
  });
  context.subscriptions.push({ dispose: () => toDoManager.dispose() });

  // 暴露 ToDoManager 給 ollama-chat.ts
  (OllamaChatPanel as any)._toDoManager = toDoManager;

  // ── 手動命令備用：Command Palette → "AmiClaw: 執行 AmiClawToClaudeToDo.md" ──
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.runTodoFile', async () => {
      const folders = vscode.workspace.workspaceFolders ?? [];
      for (const folder of folders) {
        const uri = vscode.Uri.joinPath(folder.uri, 'AmiClawToClaudeToDo.md');
        try {
          await vscode.workspace.fs.stat(uri);   // 確認檔案存在
          await toDoManager.processNextTask();
          return;
        } catch { /* 此 folder 沒有該檔案，繼續找下一個 */ }
      }
      vscode.window.showWarningMessage('找不到 AmiClawToClaudeToDo.md（請放在任一 workspace 根目錄）');
    })
  );

  /** 在 workspace folders 中找出第一個存在的 AmiClawToClaudeToDo.md（找不到回傳 undefined）。 */
  async function findTodoFileUri(): Promise<vscode.Uri | undefined> {
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const uri = vscode.Uri.joinPath(folder.uri, 'AmiClawToClaudeToDo.md');
      try {
        await vscode.workspace.fs.stat(uri);
        return uri;
      } catch { /* 此 folder 沒有該檔案，繼續找下一個 */ }
    }
    return undefined;
  }

  /**
   * 清空工作檔（AmiClawToClaudeToDo.md）內容，並可選一併清空對話記錄（AmiClawTodoLog.md）。
   * 注意：清空會觸發 onDidChange watcher，但 processTodoFile 對空檔會直接跳過，不會重複送 agent。
   */
  async function clearTodoFiles(todoUri: vscode.Uri, alsoClearLog: boolean): Promise<void> {
    const empty = new Uint8Array(0);
    await vscode.workspace.fs.writeFile(todoUri, empty);
    OllamaChatPanel.log(`[clearTodoFile] 已清空 ${todoUri.fsPath}`);
    let clearedLog = false;
    if (alsoClearLog) {
      const logUri = vscode.Uri.joinPath(vscode.Uri.file(path.dirname(todoUri.fsPath)), 'AmiClawTodoLog.md');
      try {
        await vscode.workspace.fs.stat(logUri);
        await vscode.workspace.fs.writeFile(logUri, empty);
        OllamaChatPanel.log(`[clearTodoFile] 已清空 ${logUri.fsPath}`);
        clearedLog = true;
      } catch { /* log 檔不存在，跳過 */ }
    }
    vscode.window.setStatusBarMessage(
      `🧹 AmiClaw：已清空 AmiClawToClaudeToDo.md${clearedLog ? ' + AmiClawTodoLog.md' : ''}`, 5000
    );
  }

  // Command Palette → "AmiClaw: 清空 AmiClawToClaudeToDo.md"
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.clearTodoFile', async () => {
      const uri = await findTodoFileUri();
      if (!uri) {
        vscode.window.showWarningMessage('找不到 AmiClawToClaudeToDo.md（請放在任一 workspace 根目錄）');
        return;
      }
      const pick = await vscode.window.showQuickPick(
        ['僅清空工作檔', '一併清空對話記錄 (AmiClawTodoLog.md)'],
        { placeHolder: '要清空哪些檔案？' }
      );
      if (pick === undefined) { return; } // 使用者取消
      const alsoClearLog = pick.startsWith('一併清空');
      try {
        await clearTodoFiles(uri, alsoClearLog);
      } catch (e) {
        const msg = (e as Error)?.message ?? String(e);
        OllamaChatPanel.log(`[clearTodoFile] 錯誤: ${msg}`);
        vscode.window.showErrorMessage(`AmiClaw 清空 AmiClawToClaudeToDo.md 失敗：${msg}`);
      }
    })
  );

  // Command Palette → "AmiClaw: 清除工作目錄所有紀錄與資料"
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.clearWorkspaceData', async () => {
      const folders = vscode.workspace.workspaceFolders ?? [];
      if (folders.length === 0) {
        vscode.window.showWarningMessage('尚未開啟任何工作目錄');
        return;
      }

      // 找出各 workspace folder 底下實際存在的 .amiclaw 資料夾
      const targets: { dir: vscode.Uri }[] = [];
      for (const folder of folders) {
        const dir = vscode.Uri.joinPath(folder.uri, '.amiclaw');
        try {
          await vscode.workspace.fs.stat(dir);
          targets.push({ dir });
        } catch { /* 該 folder 沒有 .amiclaw 資料夾，跳過 */ }
      }
      if (targets.length === 0) {
        vscode.window.showInformationMessage('找不到任何 .amiclaw 資料夾，無需清除');
        return;
      }

      const list = targets.map(t => `• ${t.dir.fsPath}`).join('\n');
      const confirm = await vscode.window.showWarningMessage(
        `即將永久刪除以下 AmiClaw 資料夾（含記憶、待辦隊列、workflow、輸出檔等）：\n${list}\n\n此動作無法復原，確定要繼續嗎？`,
        { modal: true },
        '刪除'
      );
      if (confirm !== '刪除') { return; }

      let successCount = 0;
      const errors: string[] = [];
      for (const t of targets) {
        try {
          await vscode.workspace.fs.delete(t.dir, { recursive: true, useTrash: false });
          successCount++;
          OllamaChatPanel.log(`[clearWorkspaceData] 已刪除 ${t.dir.fsPath}`);
        } catch (e) {
          const msg = (e as Error)?.message ?? String(e);
          errors.push(`${t.dir.fsPath}: ${msg}`);
          OllamaChatPanel.log(`[clearWorkspaceData] 刪除失敗 ${t.dir.fsPath}: ${msg}`);
        }
      }

      // .amiclaw/todo-queue.json 已被刪除，重置 ToDoManager 記憶體狀態避免之後又寫回舊資料
      toDoManager.resetQueue();

      if (errors.length > 0) {
        vscode.window.showErrorMessage(`AmiClaw 清除資料部分失敗：\n${errors.join('\n')}`);
      } else {
        vscode.window.setStatusBarMessage(`🧹 AmiClaw：已清除 ${successCount} 個工作目錄的 .amiclaw 資料`, 5000);
      }
    })
  );

  // Command Palette → "AmiClaw: 清除目前工作區的記憶"
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.clearMemory', async () => {
      const memDir = paths.getDefaultMemoryDir();
      const hasLegacy = !!context.globalState.get<string>('amiAiClaw.longTermMemory');
      const items: (vscode.QuickPickItem & { legacy: boolean })[] = [
        { label: '清除目前工作區的記憶', description: memDir, detail: '刪除記憶資料夾內的 .md（MEMORY.md 索引、主題記憶、session 筆記）與長期記憶快取', legacy: false },
      ];
      if (hasLegacy) {
        items.push({ label: '清除目前工作區的記憶 ＋ 舊版全域記憶', description: '含跨工作區共用的舊資料', detail: '舊版把長期記憶存在所有工作區共用的位置，其中可能混有其他專案的內容', legacy: true });
      }
      const pick = await vscode.window.showQuickPick(items, { placeHolder: '選擇要清除的記憶範圍' });
      if (!pick) { return; }
      const ok = await vscode.window.showWarningMessage(
        `即將永久刪除：\n${memDir}\n底下的記憶檔案${pick.legacy ? '，以及舊版全域長期記憶' : ''}。\n\n此動作無法復原，確定要繼續嗎？`,
        { modal: true },
        '刪除'
      );
      if (ok !== '刪除') { return; }
      try {
        await OllamaChatPanel.createOrShow(context);
        const panel = OllamaChatPanel.currentPanel;
        let removed: number;
        if (panel) {
          removed = (await panel.clearMemory(pick.legacy)).removed;
        } else {
          removed = (await memdir.clearMemoryFiles()).removed;
          await context.workspaceState.update('amiAiClaw.longTermMemory', '');
          if (pick.legacy) { await context.globalState.update('amiAiClaw.longTermMemory', undefined); }
        }
        vscode.window.setStatusBarMessage(`🧹 AmiClaw：已清除記憶（${removed} 個檔案）`, 5000);
      } catch (e) {
        vscode.window.showErrorMessage(`AmiClaw 清除記憶失敗：${(e as Error)?.message ?? String(e)}`);
      }
    })
  );

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('amiAiClaw.openChat', sessionsProvider)
  );

  // Wire up callback so webview updates propagate to the sidebar
  OllamaChatPanel.onSessionsChanged = (sessions: ChatSessionInfo[], activeId: string) => {
    context.workspaceState.update('amiAiClaw.sessions', sessions);
    context.workspaceState.update('amiAiClaw.activeSessionId', activeId);
    sessionsProvider.refresh();
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.chat', () => {
      OllamaChatPanel.createOrShow(context);
    })
  );

  // ➕ New chat (view title button)
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.newChatSession', () => {
      openAndSend(context, { type: 'newChatSession' });
    })
  );

  // Click on a tree item → switch to that session
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.switchChatSession', (sessionId: string) => {
      openAndSend(context, { type: 'switchChatSessionFromHost', sessionId });
    })
  );

  // Rename (context menu)
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.renameChatSession', async (session: ChatSessionInfo) => {
      const title = await vscode.window.showInputBox({ prompt: '請輸入聊天標題', value: session?.title || '' });
      if (!title || !title.trim()) { return; }
      OllamaChatPanel.currentPanel?.postMessageToWebview({ type: 'renameChatSessionFromHost', sessionId: session.id, title: title.trim() });
    })
  );

  // Delete (context menu)
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.deleteChatSession', async (session: ChatSessionInfo) => {
      const confirm = await vscode.window.showWarningMessage(
        `刪除「${session?.title || '聊天'}」？此動作無法復原。`,
        { modal: true }, '刪除'
      );
      if (confirm !== '刪除') { return; }
      OllamaChatPanel.currentPanel?.postMessageToWebview({ type: 'deleteChatSessionFromHost', sessionId: session.id });
    })
  );

  // 產生一次性手機配對連結（已複製到剪貼簿）
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.openSettingsPanel', () => showSettingsPanel(context)),
    vscode.commands.registerCommand('amiAiClaw.butlerPanel', () => butlerSvc.openPanel()),
    vscode.commands.registerCommand('amiAiClaw.butlerEditProfile', () => butlerSvc.editProfile()),
    vscode.commands.registerCommand('amiAiClaw.restoreFileChanges', async () => {
      const store = getFileCheckpoints();
      if (!store) { vscode.window.showWarningMessage('尚無可用的還原點。'); return; }
      const runs = store.listRuns().filter(r => r.entries.length > 0);
      if (!runs.length) { vscode.window.showInformationMessage('目前沒有可還原的檔案修改。'); return; }
      const pickRun = await vscode.window.showQuickPick(runs.map(r => ({
        label: r.label, description: `${r.entries.length} 個檔案`, detail: new Date(r.ts).toLocaleString(), id: r.id,
      })), { title: '選擇要還原的任務', placeHolder: '還原前會先自動備份現況，還原本身也能再還原' });
      if (!pickRun) { return; }
      const run = runs.find(r => r.id === (pickRun as { id: string }).id)!;
      const items = run.entries.map(e => ({
        label: nodePath.basename(e.path), description: e.existed ? (e.skipped ? '無備份：' + e.skipped : '還原為修改前內容') : '新建的檔案：還原時刪除',
        detail: e.path, picked: !e.skipped, entry: e,
      }));
      const chosen = await vscode.window.showQuickPick(items, { canPickMany: true, title: '選擇要還原的檔案' });
      if (!chosen || !chosen.length) { return; }
      const ok = await vscode.window.showWarningMessage(`將還原 ${chosen.length} 個檔案，目前內容會先備份。是否繼續？`, { modal: true }, '還原');
      if (ok !== '還原') { return; }
      const res = store.restore(run.id, chosen.map(c => c.entry.path));
      const msg = `已還原 ${res.restored.length} 個檔案` + (res.failed.length ? `，${res.failed.length} 個失敗` : '') + (res.undoRunId ? '。可再次執行此指令選「還原前的自動備份」反悔。' : '。');
      if (res.failed.length) { vscode.window.showWarningMessage(msg + ' ' + res.failed.map(f => nodePath.basename(f.path) + '：' + f.reason).join('；')); }
      else { vscode.window.showInformationMessage(msg); }
    }),
    vscode.commands.registerCommand('amiAiClaw.showBrowserBridgeInfo', async () => {
      const cfg = vscode.workspace.getConfiguration('amiAiClaw');
      if (!cfg.get<boolean>('browserBridge.enabled', false)) {
        const pick = await vscode.window.showInformationMessage('瀏覽器橋接尚未啟用。要現在啟用嗎？', '啟用');
        if (pick !== '啟用') { return; }
        await cfg.update('browserBridge.enabled', true, vscode.ConfigurationTarget.Global);
        await new Promise(r => setTimeout(r, 500));
      }
      const token = await context.secrets.get('amiAiClaw.browserBridgeToken');
      if (!bridge?.running || !token) { void vscode.window.showErrorMessage('瀏覽器橋接啟動失敗，請查看輸出視窗。'); return; }
      await vscode.env.clipboard.writeText(token);
      void vscode.window.showInformationMessage(`瀏覽器橋接網址：http://127.0.0.1:${bridge.listenPort}\nToken 已複製到剪貼簿。請到 OpenHoloTab 的選項頁貼上並啟用。`, { modal: true });
    }),
    vscode.commands.registerCommand('amiAiClaw.resetBrowserBridgeToken', async () => {
      const t = newBridgeToken();
      await context.secrets.store('amiAiClaw.browserBridgeToken', t);
      bridge?.setToken(t);
      void vscode.window.showInformationMessage('已重新產生橋接 token。請執行「顯示瀏覽器橋接資訊」並更新 OpenHoloTab 的設定。');
    }),
    vscode.commands.registerCommand('amiAiClaw.createPairingLink', async () => {
      const cfg = vscode.workspace.getConfiguration('amiAiClaw');
      const port = cfg.get<number>('pairing.port', 8765);
      const publicUrl = cfg.get<string>('pairing.publicUrl', '');
      const tailscaleOnly = cfg.get<boolean>('pairing.tailscaleOnly', true);
      let host = cfg.get<string>('pairing.host', '');
      if (tailscaleOnly) {
        if (host && !isTailscaleAddress(host)) {
          vscode.window.showErrorMessage('已啟用「僅限 Tailscale」，pairing.host 必須是 Tailscale 位址（100.64.0.0/10），或留空以自動偵測。');
          return;
        }
        host = host || findTailscaleIp() || '';
        if (!host) {
          vscode.window.showErrorMessage('找不到 Tailscale 網卡。請確認 Tailscale 已啟動並登入。');
          return;
        }
      } else {
        host = host || '127.0.0.1';
      }
      let tls: TlsOptions | undefined;
      let autoDomain = '';
      let certWarning = '';
      const certPath = cfg.get<string>('pairing.tlsCert', '');
      const keyPath = cfg.get<string>('pairing.tlsKey', '');
      if (certPath || keyPath) {
        try {
          tls = { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };
        } catch (err) {
          vscode.window.showErrorMessage(`讀取 TLS 憑證失敗：${(err as Error).message}`);
          return;
        }
      } else if (tailscaleOnly && cfg.get<boolean>('pairing.autoCert', true)) {
        try {
          const ac = await ensureTailscaleCert(context.globalStorageUri.fsPath);
          tls = { cert: fs.readFileSync(ac.cert), key: fs.readFileSync(ac.key) };
          autoDomain = ac.domain;
        } catch (err) {
          certWarning = `自動憑證失敗，已改用 HTTP：${(err as Error).message}`;
        }
      }
      let actualPort = port;
      try {
        pairing.stop();   // 以最新設定重新啟動
        actualPort = await pairing.start(host, port, tls);
      } catch (err) {
        const e = err as NodeJS.ErrnoException;
        const reason = e.code === 'EADDRINUSE'
          ? `連接埠 ${port}–${port + 9} 都被佔用（可能開了多個 VS Code 視窗）。請在設定修改 amiAiClaw.pairing.port。`
          : e.code === 'EADDRNOTAVAIL'
            ? `位址 ${host} 目前無法使用，請確認 Tailscale 已連線。`
            : e.code === 'EACCES'
              ? `沒有權限使用連接埠 ${port}，請在設定改用 1024 以上的連接埠。`
              : e.message;
        vscode.window.showErrorMessage(`配對伺服器啟動失敗（${e.code ?? 'ERROR'}）：${reason}`);
        return;
      }
      const baseUrl = publicUrl
        || (autoDomain ? `https://${autoDomain}:${actualPort}` : `${tls ? 'https' : 'http'}://${host}:${actualPort}`);
      if (actualPort !== port) {
        vscode.window.showWarningMessage(
          publicUrl
            ? `連接埠 ${port} 被佔用，已改用 ${actualPort}，但 publicUrl 仍是舊連接埠，連結可能無法連線，請更新 publicUrl。`
            : `連接埠 ${port} 被佔用，已自動改用 ${actualPort}。`
        );
      }
      const link = pairing.createLink(baseUrl);
      await vscode.env.clipboard.writeText(link);
      try {
        await showPairingQr(link, 5 * 60_000);
      } catch (err) {
        vscode.window.showWarningMessage(`無法顯示 QR code（連結仍已複製）：${(err as Error).message}`);
      }
      const local = /^(127\.|localhost)/.test(new URL(baseUrl).hostname);
      const certMismatch = !!tls && !publicUrl && !autoDomain;
      if (certWarning) { vscode.window.showWarningMessage(certWarning); }
      vscode.window.showInformationMessage(
        local
          ? '連結已複製，但位址為本機（127.0.0.1），手機無法連線。'
          : certMismatch
            ? '連結已複製。已啟用 HTTPS，但未設定 publicUrl，以 IP 連線會與憑證網域不符；請將 publicUrl 設為 https://<機器>.<tailnet>.ts.net:' + actualPort
            : '請用手機相機掃描 QR code；連結也已複製到剪貼簿（5 分鐘內有效，只能使用一次）。'
      );
    })
  );

  // 撤銷所有已配對的手機
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.revokePairedDevices', async () => {
      const ok = await vscode.window.showWarningMessage('撤銷所有已配對的手機？', { modal: true }, '撤銷');
      if (ok !== '撤銷') { return; }
      pairing.revokeAll();
      vscode.window.showInformationMessage('已撤銷所有配對裝置。');
    })
  );

  // Right-click on file/folder in Explorer or Editor → send to chat
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.sendToChat', async (uri: vscode.Uri, allUris?: vscode.Uri[]) => {
      await OllamaChatPanel.createOrShow(context);
      const uris = allUris && allUris.length > 0 ? allUris : (uri ? [uri] : []);
      if (uris.length > 0) {
        await OllamaChatPanel.sendUrisToChat(uris);
      }
    })
  );

  // 聚焦輸入框 (快捷鍵 Ctrl+L)
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.focusInput', async () => {
      await OllamaChatPanel.createOrShow(context);
      OllamaChatPanel.currentPanel?.postMessageToWebview({ type: 'focusInput' });
    })
  );

  // 顯示 Agent 工具呼叫稽核日誌
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.showAuditLog', () => {
      if (OllamaChatPanel.currentPanel) {
        OllamaChatPanel.currentPanel.showAuditLog();
      } else {
        // 未開啟面板時，直接從 globalState 讀取
        type AuditEntry = { ts: number; session: string; tool: string; argsSnippet: string; error: boolean };
        const entries = context.globalState.get<AuditEntry[]>('amiAiClaw.auditLog') ?? [];
        if (entries.length === 0) {
          vscode.window.showInformationMessage('稽核日誌為空 — 尚未有 Agent 工具呼叫記錄');
          return;
        }
        const items = entries.slice().reverse().slice(0, 200).map(e => ({
          label: `${e.error ? '❌' : '✅'} ${e.tool}`,
          description: new Date(e.ts).toLocaleString('zh-TW'),
          detail: e.argsSnippet,
        }));
        void vscode.window.showQuickPick(items, {
          title: `稽核日誌（共 ${entries.length} 筆工具呼叫）`,
          placeHolder: '工具呼叫歷程…',
        });
      }
    })
  );

  // Jira 快速指令 (Ctrl+Shift+J)
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.jira', async () => {
      type JiraAction = { label: string; description: string; id: string };
      const actions: JiraAction[] = [
        { label: '$(search)  搜尋我的 Issues', description: 'assignee=currentUser() 未完成', id: 'mine' },
        { label: '$(eye)  待 Review Issues', description: 'status In Review / Code Review', id: 'review' },
        { label: '$(person)  依指定人搜尋', description: '輸入 assignee displayName', id: 'assignee' },
        { label: '$(list-filter)  JQL 自訂搜尋', description: '直接輸入 JQL 語句', id: 'jql' },
        { label: '$(tag)  查詢特定 Issue', description: '輸入 Issue Key（如 BIOS-123）', id: 'fetch' },
        { label: '$(clock)  記錄工時', description: '選 Issue Key + 時間（如 16h）', id: 'logtime' },
        { label: '$(add)  建立 Issue', description: '開啟建立 Issue 面板', id: 'create' },
        { label: '$(sync)  轉換 Issue 狀態', description: '輸入 Issue Key 後開啟轉換面板', id: 'transition' },
      ];

      const picked = await vscode.window.showQuickPick(actions, {
        title: 'Jira 快速指令',
        placeHolder: '選擇 Jira 操作…',
        matchOnDescription: true,
      });
      if (!picked) { return; }

      let prompt = '';

      switch (picked.id) {
        case 'mine':
          prompt = '列出我名下所有未完成的 Jira Issues（使用 jira_search，jql="assignee=currentUser() AND status!=Done ORDER BY updated DESC"），並以清單顯示。';
          break;

        case 'review': {
          prompt = '列出目前待 Review 的 Jira Issues（使用 jira_search，jql="status IN (\\"In Review\\",\\"Code Review\\",\\"PR Review\\") ORDER BY updated DESC"），並以清單顯示。';
          break;
        }

        case 'assignee': {
          const name = await vscode.window.showInputBox({ prompt: '輸入指派人名稱（displayName 或帳號）', placeHolder: '例：許元信' });
          if (!name) { return; }
          prompt = `列出指派給「${name}」的所有 Jira Issues（使用 jira_search，assignee="${name}"），以清單顯示。`;
          break;
        }

        case 'jql': {
          const jql = await vscode.window.showInputBox({ prompt: '輸入 JQL 查詢語句', placeHolder: 'project = BIOS AND status = "In Progress" ORDER BY updated DESC' });
          if (!jql) { return; }
          prompt = `使用以下 JQL 搜尋 Jira Issues 並以清單顯示：${jql}`;
          break;
        }

        case 'fetch': {
          const key = await vscode.window.showInputBox({ prompt: '輸入 Jira Issue Key', placeHolder: '例：BIOS-123' });
          if (!key) { return; }
          prompt = `立即呼叫 jira_fetch 取得 ${key.trim().toUpperCase()} 的完整詳情並顯示。`;
          break;
        }

        case 'logtime': {
          const ltKey = await vscode.window.showInputBox({ prompt: '輸入 Jira Issue Key', placeHolder: '例：BIOS-123' });
          if (!ltKey) { return; }
          const ltTime = await vscode.window.showInputBox({ prompt: '輸入工時', placeHolder: '例：16h、2h 30m、1d', value: '8h' });
          if (!ltTime) { return; }
          const ltDateOptions = ['今天 (today)', '昨天 (yesterday)', '自訂日期…'];
          const ltDatePick = await vscode.window.showQuickPick(ltDateOptions, { title: '選擇日期', placeHolder: '工時日期' });
          if (!ltDatePick) { return; }
          let ltDate = 'today';
          if (ltDatePick === '昨天 (yesterday)') { ltDate = 'yesterday'; }
          else if (ltDatePick === '自訂日期…') {
            const d = await vscode.window.showInputBox({ prompt: '輸入日期 (YYYY-MM-DD)', placeHolder: '例：2026-03-24' });
            if (!d) { return; }
            ltDate = d.trim();
          }
          const ltComment = await vscode.window.showInputBox({ prompt: '備註（可空白）', placeHolder: '可選' }) ?? '';
          prompt = `請立即呼叫 jira_log_time，記錄 ${ltKey.trim().toUpperCase()} 的工時：time_spent="${ltTime.trim()}"，date="${ltDate}"${ltComment ? `，comment="${ltComment}"` : ''}。完成後回報結果。`;
          break;
        }

        case 'create':
          prompt = '請立即呼叫 jira_create 開啟 Jira 建立 Issue 面板。';
          break;

        case 'transition': {
          const tKey = await vscode.window.showInputBox({ prompt: '輸入 Jira Issue Key', placeHolder: '例：BIOS-123' });
          if (!tKey) { return; }
          prompt = `請立即呼叫 jira_transition 開啟 ${tKey.trim().toUpperCase()} 的狀態轉換面板。`;
          break;
        }

        default: return;
      }

      if (prompt) {
        openAndSend(context, { type: 'agentSend', prompt });
      }
    })
  );

  // UEFI Code Review 快速指令
  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.uefiCodeReview', async () => {
      type ReviewInput = { label: string; description: string; id: string };
      const inputs: ReviewInput[] = [
        { label: '$(git-commit)  特定 Commit', description: '輸入 Commit SHA', id: 'commit' },
        { label: '$(git-pull-request)  Staged Changes', description: 'git add 後尚未 commit', id: 'staged' },
        { label: '$(diff)  Unstaged Changes', description: '工作區未 stage 的修改', id: 'unstaged' },
        { label: '$(git-branch)  Diff Range', description: '例：HEAD~3..HEAD', id: 'range' },
        { label: '$(file-code)  Patch 檔案', description: '指定 .patch 檔案路徑', id: 'patch' },
        { label: '$(file)  指定檔案', description: '指定一個或多個原始檔', id: 'files' },
        { label: '$(folder)  Folder Diff (ORG vs MOD)', description: '比較兩個資料夾', id: 'folder' },
      ];

      const picked = await vscode.window.showQuickPick(inputs, {
        title: 'UEFI Code Review — 選擇輸入來源',
        placeHolder: '選擇要 review 的內容…',
        matchOnDescription: true,
      });
      if (!picked) { return; }

      let target = '';
      switch (picked.id) {
        case 'commit': {
          const sha = await vscode.window.showInputBox({ prompt: '輸入 Commit SHA', placeHolder: '例：527d65b0' });
          if (!sha) { return; }
          target = `the changes introduced in this commit ID: ${sha.trim()}`;
          break;
        }
        case 'staged':    target = 'the staged changes'; break;
        case 'unstaged':  target = 'the unstaged changes'; break;
        case 'range': {
          const range = await vscode.window.showInputBox({ prompt: '輸入 diff range', placeHolder: '例：HEAD~3..HEAD', value: 'HEAD~1..HEAD' });
          if (!range) { return; }
          target = `the changes in the diff range ${range.trim()}`;
          break;
        }
        case 'patch': {
          const uris = await vscode.window.showOpenDialog({ filters: { 'Patch files': ['patch', 'diff'] }, canSelectMany: false, title: '選擇 patch 檔案' });
          if (!uris || uris.length === 0) { return; }
          target = `this ${uris[0].fsPath}`;
          break;
        }
        case 'files': {
          const f = await vscode.window.showInputBox({ prompt: '輸入檔案路徑（以空格分隔）', placeHolder: '例：AmiModulePkg/Usb/Pei/UsbPei.c' });
          if (!f) { return; }
          target = f.trim();
          break;
        }
        case 'folder': {
          const mod = await vscode.window.showInputBox({ prompt: '修改後資料夾路徑 (MOD)', placeHolder: '例：MyFeature/MOD' });
          if (!mod) { return; }
          const org = await vscode.window.showInputBox({ prompt: '原始資料夾路徑 (ORG)', placeHolder: '例：MyFeature/ORG' });
          if (!org) { return; }
          target = `by taking the diff between the ${mod.trim()} and ${org.trim()} folders`;
          break;
        }
        default: return;
      }

      // SourceTag
      const tagOptions = [
        { label: 'AptioV (預設)', description: 'AMI Aptio V UEFI BIOS', id: 'AptioV' },
        { label: 'AptioV + Unittesting', description: 'AptioV 含 Unit Test', id: 'AptioV, Unittesting' },
        { label: 'AptioPE', description: '純 UEFI/EDK2，無 AMI 建置系統', id: 'AptioPE' },
        { label: 'AMI Porting Changes Only', description: '只看 AMI porting 部分', id: '' },
      ];
      const tagPick = await vscode.window.showQuickPick(tagOptions, { title: 'SourceTag', placeHolder: '選擇 review 規則集…' });
      if (!tagPick) { return; }

      // Jira ID（可選）
      const jiraId = await vscode.window.showInputBox({ prompt: 'Jira ID（可留空）', placeHolder: '例：AOC-1234' }) ?? '';

      // 組合 prompt
      const sourceTagLine = tagPick.id ? `\nSourceTag: ${tagPick.id}` : '';
      const jiraLine = jiraId.trim() ? `\nJira Id: ${jiraId.trim()}` : '';
      const amiPortingLine = tagPick.id === '' ? ' AMI porting changes only' : '';
      const prompt = `Perform a code review of ${target}${amiPortingLine}.${sourceTagLine}${jiraLine}`;

      // externalAgentSend 會在 webview 側先呼叫 setInteractionMode('agent')，確保從 Team 切回 Agent
      openAndSend(context, { type: 'externalAgentSend', prompt });
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.debugWriteMemory', async () => {
      const example = `# Demo MEMORY\n\nThis is a demo memory written at ${new Date().toISOString()}\n`;
      try {
        const mem = await import('./memdir/memdir');
        await mem.saveMemoryIndex(example);
        vscode.window.showInformationMessage('已寫入 MEMORY.md 至 memory 目錄（示範）');
      } catch (e) {
        vscode.window.showErrorMessage('寫入 MEMORY.md 失敗：' + (e instanceof Error ? e.message : String(e)));
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.migrateMemory', async () => {
      try {
        const mem = await import('./memdir/memdir');
        const res = await mem.migrateGlobalIndexToWorkspace();
        if (res.migrated) {
          vscode.window.showInformationMessage(`Memory migration completed (${res.details || 'ok'})`);
        } else {
          vscode.window.showInformationMessage(`Memory migration skipped: ${res.details || 'nothing to do'}`);
        }
      } catch (e) {
        vscode.window.showErrorMessage('Memory migration failed: ' + (e instanceof Error ? e.message : String(e)));
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.showMemoryPath', async () => {
      try {
        const paths = await import('./memdir/paths');
        const fs = await import('fs/promises');
        const wsDir = paths.getWorkspaceMemoryDir();
        const defDir = paths.getDefaultMemoryDir();
        let wsExists = false;
        let defExists = false;
        if (wsDir) {
          try { await fs.stat(wsDir); wsExists = true; } catch {}
        }
        try { await fs.stat(defDir); defExists = true; } catch {}
        const msg = `workspace: ${wsDir ?? '<none>'} (exists:${wsExists})\ndefault: ${defDir} (exists:${defExists})`;
        void vscode.window.showInformationMessage(msg, { modal: false } as any);
      } catch (e) {
        vscode.window.showErrorMessage('Cannot determine memory paths: ' + (e instanceof Error ? e.message : String(e)));
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.showFileCount', async () => {
      try {
        if (!vscode.workspace.workspaceFolders || vscode.workspace.workspaceFolders.length === 0) {
          vscode.window.showInformationMessage('No workspace folder is open.');
          return;
        }
        // exclude common large folders
        const exclude = '{**/node_modules/**,**/.git/**,**/dist/**,**/out/**}';
        const uris = await vscode.workspace.findFiles('**/*', exclude);
        const count = uris.length;
        const msg = `Workspace file count: ${count.toLocaleString()} (excludes node_modules, .git, dist, out)`;
        const chan = getSharedOutput();
        chan.appendLine(msg);
        chan.show(true);
        vscode.window.showInformationMessage(msg);
      } catch (e) {
        vscode.window.showErrorMessage('Failed to count files: ' + (e instanceof Error ? e.message : String(e)));
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('amiAiClaw.execFileCountShell', async () => {
      try {
        if (!vscode.workspace.workspaceFolders || vscode.workspace.workspaceFolders.length === 0) {
          vscode.window.showInformationMessage('No workspace folder is open.');
          return;
        }
        const activeUri = vscode.window.activeTextEditor?.document.uri;
        const wf = (activeUri && vscode.workspace.getWorkspaceFolder(activeUri)) ?? vscode.workspace.workspaceFolders[0];
        const root = wf.uri.fsPath;
        let cmd: string;
        if (process.platform === 'win32') {
          // Use PowerShell for reliable recursive file count
          cmd = `powershell -NoProfile -Command "(Get-ChildItem -Path '${root.replace(/'/g, "''")}' -File -Recurse -ErrorAction SilentlyContinue | Measure-Object).Count"`;
        } else {
          // POSIX: use ls -R | wc -l
          cmd = `sh -c "ls -R '${root.replace(/'/g, "'\\''")}' | wc -l"`;
        }

        const oc = getSharedOutput();
        oc.appendLine(`Running: ${cmd}`);
        oc.show(true);
        try {
          const { stdout, stderr } = await exec(cmd, { windowsHide: true, maxBuffer: 50 * 1024 * 1024 });
          if (stderr && String(stderr).trim()) oc.appendLine(String(stderr));
          const n = parseInt(String(stdout).trim().split(/\r?\n/).pop() || '', 10);
          if (!Number.isNaN(n)) {
            const msg = `Shell file count: ${n.toLocaleString()} (path: ${root})`;
            oc.appendLine(msg);
            vscode.window.showInformationMessage(msg);
            return;
          }
        } catch (e) {
          oc.appendLine('Shell command failed: ' + (e instanceof Error ? e.message : String(e)));
        }

        // Fallback to JS counting via workspace.findFiles
        oc.appendLine('Falling back to workspace.findFiles count...');
        const exclude = '{**/node_modules/**,**/.git/**,**/dist/**,**/out/**}';
        const uris = await vscode.workspace.findFiles('**/*', exclude);
        const count = uris.length;
        const msg = `Fallback file count: ${count.toLocaleString()} (excludes node_modules, .git, dist, out)`;
        oc.appendLine(msg);
        vscode.window.showInformationMessage(msg);
      } catch (e) {
        vscode.window.showErrorMessage('Failed to execute file-count: ' + (e instanceof Error ? e.message : String(e)));
      }
    })
  );
}

/** 共用的 'AmiClaw' OutputChannel：先前每次執行指令都新建一個，面板清單裡會堆出一堆同名頻道 */
let _sharedOutput: vscode.OutputChannel | undefined;
function getSharedOutput(): vscode.OutputChannel {
  if (!_sharedOutput) { _sharedOutput = vscode.window.createOutputChannel('AmiClaw'); }
  return _sharedOutput;
}

export function deactivate() {
  pairing?.stop();
  // 停用 / 關閉 VS Code 時：把還在 debounce 中的對話與 Agent 訊息立即寫出（dispose 內會 flush），並停止心跳計時器
  try { OllamaChatPanel.currentPanel?.dispose(); } catch { /* ignore */ }
  try { HeartbeatService.getInstance().stop(); } catch { /* ignore */ }
  try { _sharedOutput?.dispose(); } catch { /* ignore */ }
}
