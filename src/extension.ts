import * as vscode from 'vscode';
import { OllamaChatPanel } from './ollama-chat';
import { PairingServer } from './pairing';

interface ChatSessionInfo { id: string; title: string; }

let pairing: PairingServer;

class ChatSessionsProvider implements vscode.TreeDataProvider<ChatSessionInfo> {
  private _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private context: vscode.ExtensionContext) {}

  refresh(): void { this._onDidChangeTreeData.fire(); }

  getTreeItem(session: ChatSessionInfo): vscode.TreeItem {
    const activeId = this.context.globalState.get<string>('amiAiClaw.activeSessionId', 'default');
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
    const sessions = this.context.globalState.get<ChatSessionInfo[]>('amiAiClaw.sessions', []);
    return sessions.length > 0 ? sessions : [{ id: 'default', title: '聊天 1' }];
  }
}

function openAndSend(context: vscode.ExtensionContext, msg: object) {
  OllamaChatPanel.createOrShow(context);
  const send = () => OllamaChatPanel.currentPanel?.postMessageToWebview(msg);
  if (OllamaChatPanel.currentPanel) { send(); } else { setTimeout(send, 700); }
}

export function activate(context: vscode.ExtensionContext) {
  pairing = new PairingServer(5 * 60_000, {
    load: () => context.globalState.get<string[]>('amiAiClaw.pairedTokens', []),
    save: (hashes) => { void context.globalState.update('amiAiClaw.pairedTokens', hashes); }
  });
  const sessionsProvider = new ChatSessionsProvider(context);

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('amiAiClaw.openChat', sessionsProvider)
  );

  // Wire up callback so webview updates propagate to the sidebar
  OllamaChatPanel.onSessionsChanged = (sessions: ChatSessionInfo[], activeId: string) => {
    context.globalState.update('amiAiClaw.sessions', sessions);
    context.globalState.update('amiAiClaw.activeSessionId', activeId);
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
    vscode.commands.registerCommand('amiAiClaw.createPairingLink', async () => {
      const cfg = vscode.workspace.getConfiguration('amiAiClaw');
      const host = cfg.get<string>('pairing.host', '127.0.0.1');
      const port = cfg.get<number>('pairing.port', 8765);
      const publicUrl = cfg.get<string>('pairing.publicUrl', '');
      const baseUrl = publicUrl || `http://${host}:${port}`;
      try {
        await pairing.start(host, port);
      } catch (err) {
        vscode.window.showErrorMessage(`配對伺服器啟動失敗：${(err as Error).message}`);
        return;
      }
      const link = pairing.createLink(baseUrl);
      await vscode.env.clipboard.writeText(link);
      const local = /^(127\.|localhost)/.test(new URL(baseUrl).hostname);
      vscode.window.showInformationMessage(
        local
          ? '連結已複製，但位址為本機（127.0.0.1），手機無法連線。請將 amiAiClaw.pairing.host 或 publicUrl 設為 VPN 位址。'
          : '一次性配對連結已複製到剪貼簿（5 分鐘內有效，只能使用一次）。'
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
      OllamaChatPanel.createOrShow(context);
      const uris = allUris && allUris.length > 0 ? allUris : (uri ? [uri] : []);
      if (uris.length > 0) {
        await OllamaChatPanel.sendUrisToChat(uris);
      }
    })
  );
}

export function deactivate() {
  pairing?.stop();
}
