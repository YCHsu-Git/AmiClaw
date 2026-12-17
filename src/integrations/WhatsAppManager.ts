// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
// WhatsAppManager – thin IPC client to the shared WA daemon (waDaemon.ts).
//
// Why: previously every AmiClaw window created its own Baileys socket against the same
// saved credentials, so opening a second VS Code window kicked the first one off
// WhatsApp Web (440 connectionReplaced) and any webview/extension-host reload dropped
// the connection entirely. Now exactly one background daemon process (spawned lazily,
// shared by all windows via a local named pipe / unix socket keyed off globalStorage
// path) owns the single Baileys socket. Windows are just clients: the first to connect
// becomes "primary" (only it auto-triggers the Agent on incoming messages / auto-replies,
// so replies aren't duplicated); if it disconnects, the next connected window is promoted.
// Any window can still call whatsapp_send etc. regardless of primary status.

import * as vscode from 'vscode';
import { setButlerPhoneHooks } from '../butler/hooks';
import * as path from 'path';
import * as fs from 'fs';
import * as net from 'net';
import * as cp from 'child_process';
import * as http from 'http';
import * as https from 'https';
import { URL } from 'url';
import {
  getWaPipePath, NdjsonReader, writeMessage,
  WaCommand, WaRequest, WaWireMessage, WaResult, WaStatusResult, WaTextResult,
} from './waIpc';
import { discoverCopilotModels } from '../providers/OpenAICompatClient';

function delay(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }

// ── Callbacks contract ────────────────────────────────────────────────────────

export interface WhatsAppManagerCallbacks {
  /** Called when an incoming WA message should trigger the Agent. */
  onAgentTrigger: (prompt: string, model: string) => Promise<void>;
  /** Forward a message object to the VS Code webview. */
  postToWebview: (msg: object) => void;
  /** Request user permission for a sensitive tool operation. */
  requestPermission: (category: string, description: string, toolName?: string) => Promise<boolean>;
  /** Returns true while the Agent loop is currently running. */
  isAgentRunning: () => boolean;
  /** Returns true after the panel has been disposed. */
  isDisposed: () => boolean;
  /** Debug-log sink (mirrors OllamaChatPanel.log). */
  log: (msg: string) => void;
}

// ── WhatsAppManager ───────────────────────────────────────────────────────────

export class WhatsAppManager {
  /** WhatsApp 觸發 Agent 時為 true，requestPermission 自動允許（read/write/run），無需 UI 點擊 */
  private _waAgentMode = false;
  /** /model 指令切換的 WA Agent model（記憶體內，優先於設定檔） */
  private _waModelOverride = '';
  /** 上次發送「正在忙碌」回覆的時間（ms），60s 內只回一次 */
  private _waBusyRepliedAt = 0;
  /** extension 主動發出的訊息文字集合：收到 fromMe echo 時略過，避免自觸 Agent */
  private _waSentTexts = new Set<string>();
  /** 最後一個可回覆的 sendJid（daemon 也會獨立追蹤供 notifyOwner 使用，這裡供本地回覆用） */
  private _lastActiveSendJid = '';
  /** 所有已知聊天對話之記錄，供 whatsapp_list_chats 使用 */
  private _chatList = new Map<string, { jid: string; phone: string; name: string; lastMsg: string; lastTs: number; msgCount: number }>();

  // ── Daemon IPC state ──────────────────────────────────────────────────────
  private _ipcSocket: net.Socket | null = null;
  private readonly _pendingRequests = new Map<number, { resolve: (r: WaResult) => void; reject: (e: Error) => void }>();
  private _nextReqId = 1;
  private _daemonConnected = false;
  private _daemonConnecting = false;
  private _daemonPhone = '';
  /** true 表示此視窗是目前唯一負責自動觸發 Agent / 自動回覆的 primary client。 */
  private _isPrimary = false;
  private readonly _storageDir: string;

  constructor(
    private readonly _context: vscode.ExtensionContext,
    private readonly _cb: WhatsAppManagerCallbacks
  ) {
    this._storageDir = this._context.globalStorageUri.fsPath;
    setButlerPhoneHooks(t => this.notifyOwner(t), () => this._daemonConnected);
  }

  // ── Accessors ───────────────────────────────────────────────────────────────

  get agentMode(): boolean { return this._waAgentMode; }
  setAgentMode(value: boolean): void { this._waAgentMode = value; }
  get connected(): boolean { return this._daemonConnected; }
  get connecting(): boolean { return this._daemonConnecting; }

  // ── Daemon IPC plumbing ───────────────────────────────────────────────────────

  private _spawnDaemon(): void {
    const daemonScript = path.join(this._context.extensionUri.fsPath, 'out', 'integrations', 'waDaemon.js');
    if (!fs.existsSync(daemonScript)) { this._cb.log('WA daemon script not found (build out of date?): ' + daemonScript); return; }
    try {
      fs.mkdirSync(this._storageDir, { recursive: true });
      const child = cp.spawn(process.execPath, [daemonScript, this._storageDir], {
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
      child.unref();
      this._cb.log('WA daemon spawned, pid=' + child.pid);
    } catch (e) { this._cb.log('WA daemon spawn error: ' + String(e)); }
  }

  private _connectPipe(pipePath: string, timeoutMs: number): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const sock = net.connect(pipePath);
      const timer = setTimeout(() => { sock.destroy(); reject(new Error('connect timeout')); }, timeoutMs);
      sock.once('connect', () => { clearTimeout(timer); resolve(sock); });
      sock.once('error', e => { clearTimeout(timer); reject(e); });
    });
  }

  /** 併發呼叫（例如 tryAutoReconnect 與 notifyOwner 同時進來）共用同一個連線 promise，否則會開兩條 socket、訊息被處理兩次、第一條洩漏 */
  private _ipcConnecting: Promise<net.Socket> | null = null;

  private _ensureIpc(): Promise<net.Socket> {
    if (this._ipcSocket && !this._ipcSocket.destroyed) return Promise.resolve(this._ipcSocket);
    if (!this._ipcConnecting) {
      this._ipcConnecting = this._ensureIpcInner().finally(() => { this._ipcConnecting = null; });
    }
    return this._ipcConnecting;
  }

  /** 面板 dispose 時呼叫：關閉與 daemon 的 socket。否則舊 socket 仍是 daemon 的 primary client，新視窗永遠無法成為 primary，WhatsApp 觸發就此失效 */
  public dispose(): void {
    const sock = this._ipcSocket;
    this._ipcSocket = null;
    try { sock?.destroy(); } catch { /* ignore */ }
  }

  private async _ensureIpcInner(): Promise<net.Socket> {
    const pipePath = getWaPipePath(this._storageDir);
    try {
      const sock = await this._connectPipe(pipePath, 700);
      this._bindSocket(sock);
      return sock;
    } catch { /* no daemon running yet, spawn one below */ }
    this._spawnDaemon();
    for (let i = 0; i < 10; i++) {
      await delay(400);
      try {
        const sock = await this._connectPipe(pipePath, 1000);
        this._bindSocket(sock);
        return sock;
      } catch { /* keep retrying while daemon boots */ }
    }
    throw new Error('無法啟動 WhatsApp 背景服務 (daemon)');
  }

  private _bindSocket(sock: net.Socket): void {
    this._ipcSocket = sock;
    const reader = new NdjsonReader<WaWireMessage>();
    sock.on('data', chunk => reader.feed(chunk, msg => this._onWireMessage(msg)));
    sock.on('close', () => {
      if (this._ipcSocket === sock) this._ipcSocket = null;
      this._isPrimary = false;
      if (this._daemonConnected || this._daemonConnecting) {
        this._daemonConnected = false;
        this._daemonConnecting = false;
        this._cb.postToWebview({ type: 'waDisconnected' });
      }
      for (const [, p] of this._pendingRequests) p.reject(new Error('daemon 連線中斷'));
      this._pendingRequests.clear();
    });
    sock.on('error', () => { /* surfaced via close */ });
  }

  private async _rpc(cmd: WaCommand, timeoutMs = 15_000): Promise<WaResult> {
    const sock = await this._ensureIpc();
    const id = this._nextReqId++;
    return new Promise<WaResult>((resolve, reject) => {
      const timer = setTimeout(() => { this._pendingRequests.delete(id); reject(new Error('daemon 逾時無回應')); }, timeoutMs);
      this._pendingRequests.set(id, {
        resolve: r => { clearTimeout(timer); resolve(r); },
        reject: e => { clearTimeout(timer); reject(e); },
      });
      writeMessage(sock, { ...cmd, id } as WaRequest);
    });
  }

  private _onWireMessage(msg: WaWireMessage): void {
    if ('id' in msg) {
      const pending = this._pendingRequests.get(msg.id);
      if (!pending) return;
      this._pendingRequests.delete(msg.id);
      if (msg.ok) pending.resolve(msg.result); else pending.reject(new Error(msg.error));
      return;
    }
    switch (msg.event) {
      case 'primary':
        this._isPrimary = msg.value;
        this._cb.log(`WA: this window is ${msg.value ? '' : 'NOT '}primary`);
        break;
      case 'status':
        this._daemonConnected = msg.connected;
        this._daemonConnecting = msg.connecting;
        this._daemonPhone = msg.phone;
        if (msg.connected) {
          if (msg.phone) void this._context.globalState.update('amiAiClaw.waPhone', msg.phone);
          this._cb.postToWebview({ type: 'waConnected', phone: msg.phone ? '+' + msg.phone : '' });
        } else if (!msg.connecting) {
          this._cb.postToWebview({ type: 'waDisconnected' });
        }
        break;
      case 'qr':
        this._cb.postToWebview({ type: 'waQrCode', imgDataUrl: msg.imgDataUrl, statusMsg: msg.statusMsg });
        break;
      case 'rawMessage':
        this.handleIncoming(msg.msg).catch(e => this._cb.log('WA handleIncoming error: ' + String(e)));
        break;
      case 'gaveUp':
        this._cb.log('[waDaemon] gave up: ' + msg.reason);
        void vscode.window.showWarningMessage(`WhatsApp 橋接已中斷且不會再自動重連：${msg.reason}。請重新執行 whatsapp_connect。`);
        break;
      case 'log':
        this._cb.log('[waDaemon] ' + msg.msg);
        break;
    }
  }

  /** 透過 daemon 送出文字訊息，並登記到 _waSentTexts 避免收到自己的 echo 又觸發一次。 */
  private async _sendText(jid: string, text: string): Promise<void> {
    this._waSentTexts.add(text);
    setTimeout(() => { this._waSentTexts.delete(text); }, 30_000);
    try { await this._rpc({ cmd: 'send', jid, text }); } catch (e) { this._cb.log('WA send error: ' + String(e)); }
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  /** 中斷 WhatsApp Web (Baileys) 連線（透過 daemon），清除狀態並通知 webview。*/
  async disconnect(): Promise<void> {
    try { await this._rpc({ cmd: 'disconnect' }); } catch (e) { this._cb.log('WA disconnect error: ' + String(e)); }
    this._daemonConnected = false;
    this._daemonConnecting = false;
    this._cb.postToWebview({ type: 'waDisconnected' });
  }

  /**
   * 確保 WA daemon 已啟動並連上（daemon 自己會在啟動時，若偵測到已儲存的 creds.json，
   * 自動嘗試靜默重連；不需要 UI 顯示 QR）。由 extension 啟動時呼叫一次即可。
   */
  async tryAutoReconnect(): Promise<void> {
    try {
      await this._ensureIpc();
      this._cb.log('WA: connected to daemon (silent reconnect, if any, is handled by the daemon)');
    } catch (e) {
      this._cb.log('WA auto-reconnect: failed to reach daemon: ' + String(e));
    }
  }

  /**
   * 處理 WhatsApp 收到的訊息：顯示在聊天視窗，並（若本視窗為 primary）自動送入 Agent 執行。
   * 由 daemon 的 'rawMessage' push event 觸發（所有已連線視窗都會收到，用於同步顯示）。
   */
  async handleIncoming(msg: Record<string, unknown>): Promise<void> {
    if (this._cb.isDisposed()) { return; } // panel 已關閉，跳過（daemon 仍在運行）
    const msgKey = msg['key'] as Record<string, unknown>;
    const fromMe = !!(msg['key'] && msgKey['fromMe']);
    const remoteJid = String(msgKey['remoteJid'] ?? '');
    if (!remoteJid) { return; }
    this._cb.log(`WA _handleWaIncoming: fromMe=${fromMe} jid=${remoteJid}`);
    // fromMe=true 表示自己送出的訊息；但若 remoteJid 是自己的號碼（Note to self），仍允許觸發 Agent
    if (fromMe) {
      const myPhone = this._daemonPhone || this._context.globalState.get<string>('amiAiClaw.waPhone', '');
      // remoteJid 可能含設備號 :N（如 886912345678:5@s.whatsapp.net），需一併去除
      const remotePhone = remoteJid.replace(/@.+/, '').replace(/:.*/, '');
      // @lid 是 WhatsApp LID 格式（隱私保護的混淆 ID），fromMe=true 時必然是自己的設備，直接放行
      const isLid = remoteJid.endsWith('@lid');
      // daemon 能判斷時（selfChat 為 boolean）以它為準：@lid 聊天只有確認是自己的 LID 才放行，
      // 避免把「傳給別人（@lid 聊天）」的一般訊息誤當成指令；舊 daemon / 無 LID 憑證才退回舊行為
      const selfChat = msg['selfChat'];
      if (typeof selfChat === 'boolean') { if (!selfChat) { return; } }
      else if (!isLid && (!myPhone || remotePhone !== myPhone)) { return; } // 發給別人的訊息：忽略
      // Note to self：繼續往下處理
    }
    let msgContent = msg['message'] as Record<string, unknown> | undefined;
    if (!msgContent) {
      this._cb.log(`WA _handleWaIncoming: no msgContent, keys=${Object.keys(msg).join(',')}`);
      return;
    }
    // Note-to-self 訊息可能包在 deviceSentMessage 裡
    if (msgContent['deviceSentMessage']) {
      const dsm = msgContent['deviceSentMessage'] as Record<string, unknown> | undefined;
      const inner = dsm?.['message'] as Record<string, unknown> | undefined;
      if (inner) {
        this._cb.log('WA _handleWaIncoming: unwrapping deviceSentMessage');
        msgContent = inner;
      }
    }
    // 取出文字內容（支援各種訊息類型）
    const text: string =
      String(msgContent['conversation'] ?? '') ||
      String((msgContent['extendedTextMessage'] as Record<string, unknown> | undefined)?.['text'] ?? '') ||
      String((msgContent['imageMessage'] as Record<string, unknown> | undefined)?.['caption'] ?? '') ||
      String((msgContent['videoMessage'] as Record<string, unknown> | undefined)?.['caption'] ?? '') ||
      '';
    this._cb.log(`WA _handleWaIncoming: text="${text.slice(0,50)}" msgKeys=${Object.keys(msgContent).join(',')}`);
    if (!text.trim()) { return; } // 非文字訊息（語音、貼圖等）忽略

    // 若是 extension 自己送出訊息的 echo（fromMe=true），略過不處理
    if (fromMe && this._waSentTexts.has(text)) {
      this._cb.log('WA _handleWaIncoming: skipping self-sent echo');
      return;
    }

    // @lid 是 WhatsApp 隱私混淆 ID，fromMe=true 時必然是自己，senderPhone 改用已知的 myPhone
    const isLidJid = remoteJid.endsWith('@lid');
    // 去除 remoteJid 中的設備號 :N（如 886912345678:5@s.whatsapp.net → 886912345678）
    const rawSenderPhone = remoteJid.replace(/@.+/, '').replace(/:.*/, '');
    const ownPhone = this._daemonPhone || this._context.globalState.get<string>('amiAiClaw.waPhone', '');
    const senderPhone = (fromMe && isLidJid)
      ? (ownPhone || rawSenderPhone)
      : rawSenderPhone;
    // @lid JID 無法用於 sendMessage（靜默失敗）；改用自己的 @s.whatsapp.net JID
    const sendJid = isLidJid && ownPhone ? `${ownPhone}@s.whatsapp.net` : remoteJid;
    const pushName = String(msg['pushName'] ?? '');
    const displaySender = pushName ? `${pushName} (+${senderPhone})` : `+${senderPhone}`;
    this._cb.log(`WA incoming from ${displaySender}${fromMe ? ' [note-to-self]' : ''}: ${text} (sendJid=${sendJid})`);
    // 記住最後可回覆的 JID，供本地回覆使用（daemon 端另有獨立追蹤供 notifyOwner 使用）
    if (sendJid) this._lastActiveSendJid = sendJid;
    // 更新聊天對話清單（所有視窗都同步顯示，不論是否為 primary）
    const chatKey = sendJid || remoteJid;
    if (chatKey) {
      const existing = this._chatList.get(chatKey);
      this._chatList.set(chatKey, {
        jid: chatKey, phone: senderPhone,
        name: pushName || existing?.name || '',
        lastMsg: text.slice(0, 80),
        lastTs: Date.now(),
        msgCount: (existing?.msgCount ?? 0) + 1,
      });
    }
    // 在聊天視窗顯示收到的訊息（panel 可能已關閉，try-catch 防止拋出）
    try { this._cb.postToWebview({ type: 'waIncoming', sender: displaySender, text, remoteJid }); } catch { /* disposed */ }

    // ── 只有 primary 視窗負責自動回覆 / 自動觸發 Agent，避免多視窗重複回覆 ──────
    if (!this._isPrimary) {
      this._cb.log('WA incoming: not primary window, skipping auto-reply/agent-trigger');
      return;
    }

    // 白名單過濾：本人（fromMe 或來自自己的號碼）直接放行；其他號碼必須在白名單內。
    // 白名單為空 = 只接受本人，絕不是「全部放行」（WA 觸發的 Agent 會自動核准 read/write/run）。
    // （必須先於 /module 指令：該指令會改寫全域 waAgentModel 設定）
    const pcfg = vscode.workspace.getConfiguration('amiAiClaw');
    const allowedSenders = pcfg.get<string[]>('waAgentAllowedSenders', []);
    const isOwner = fromMe || (!!ownPhone && senderPhone === ownPhone);
    const senderAllowed = isOwner || allowedSenders.includes(senderPhone);

    // ── /module 內建指令（優先於 Agent，僅限白名單內的發送者）────────────────
    const trimmed = text.trim();
    if (/^\/(?:module|model|llm)\b/i.test(trimmed)) {
      if (!senderAllowed) {
        this._cb.log(`WA incoming: ${senderPhone} 不在白名單，略過 /module 指令`);
        return;
      }
      await this.handleModuleCommand(trimmed, msg);
      return;
    }
    // ──────────────────────────────────────────────────────────────────────

    if (!senderAllowed) {
      this._cb.log(`WA incoming: ${senderPhone} 不在白名單，略過 Agent`);
      return;
    }
    // 自動送入 Agent 執行（若 agent 正在執行中則略過，避免衝突）
    if (this._cb.isAgentRunning()) {
      this._cb.log('WA incoming: agent busy, skipping auto-run');
      // fromMe（自己發給自己）不需要回「正在忙碌」，本人自知
      const now = Date.now();
      if (!fromMe && now - this._waBusyRepliedAt > 60_000) {
        this._waBusyRepliedAt = now;
        if (sendJid) await this._sendText(sendJid, '[AmiClaw] ⏳ 我目前正在處理另一個任務，請稍候再試。');
      }
      return;
    }
    // 優先使用 _waModelOverride（/model 指令記憶體內切換），其次 waAgentModel 設定，最後 fallback 到 UI 當前 model
    const waAgentModel = this._waModelOverride || pcfg.get<string>('waAgentModel', '') || pcfg.get<string>('model') || '';
    this._cb.log(`WA incoming: using model="${waAgentModel}"`);
    // 先回傳「正在思考」提示，讓對方知道已收到指令
    if (sendJid) await this._sendText(sendJid, '[AmiClaw] 🤔 收到指令，正在處理中…');
    const agentPrompt = `[WhatsApp 指令，來自 ${displaySender}]\n${text}\n\n請處理此指令，完成後給出精簡清晰的結果調。結果將自動回傳給 ${displaySender}。`;
    // waTriggered=true：工具執行時自動允許（不等待 UI 點擊）
    this._cb.onAgentTrigger(agentPrompt, waAgentModel).catch(e => this._cb.log('WA agent error: ' + String(e)));
  }

  /**
   * 處理 WhatsApp /module 內建指令（不走 Agent，直接同步回覆）。只會在 primary 視窗執行。
   * 支援：
   *   /module list              → 列出所有可用 Ollama + Copilot 模型（帶編號）
   *   /module <N>               → 切換 waAgentModel 為第 N 個模型
   *   /module <name>            → 切換 waAgentModel 為名稱模糊相符的模型
   */
  async handleModuleCommand(text: string, msg: Record<string, unknown>): Promise<void> {
    this._cb.log(`WA /module command: "${text}"`);

    // 取得回覆 JID（原訊息的 remoteJid）
    // @lid JID 是 WhatsApp 隱私混淆 ID，sendMessage 到 @lid 靜默失敗；
    // 改用自己的 @s.whatsapp.net JID（Note-to-self 模式）
    const msgKey = msg['key'] as Record<string, unknown> | undefined;
    let replyJid = String(msgKey?.['remoteJid'] ?? '');
    if (replyJid.endsWith('@lid')) {
      const ownPhone = this._daemonPhone || this._context.globalState.get<string>('amiAiClaw.waPhone', '');
      if (ownPhone) replyJid = `${ownPhone}@s.whatsapp.net`;
    }
    this._cb.log(`WA /module replyJid: ${replyJid}`);
    const send = async (body: string) => {
      const prefixed = body.startsWith('[AmiClaw]') ? body : `[AmiClaw] ${body}`;
      if (replyJid) await this._sendText(replyJid, prefixed);
    };

    // 建立完整模型清單（Ollama + Copilot）— Ollama URLs 並行查詢
    const buildModuleList = async (): Promise<{ id: string; label: string }[]> => {
      const cfg = vscode.workspace.getConfiguration('amiAiClaw');
      const urls = WhatsAppManager._getOllamaUrls(cfg);
      this._cb.log(`WA /module buildModuleList: ${urls.length} Ollama URL(s)`);
      const list: { id: string; label: string }[] = [];
      // 並行查詢所有 Ollama URLs（避免串行等待每個 8s timeout）
      const results = await Promise.allSettled(urls.map(url => WhatsAppManager._ollamaListModels(url).then(models => ({ url, models }))));
      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const m of r.value.models) {
            list.push({ id: WhatsAppManager._encodeOllamaModelId(r.value.url, m, urls), label: WhatsAppManager._ollamaDisplayLabel(r.value.url, m, urls) });
          }
        }
      }
      const copilotModels = await discoverCopilotModels();
      for (const m of copilotModels) {
        list.push({ id: `copilot::${m.id}`, label: `[Copilot] ${m.name}` });
      }
      this._cb.log(`WA /module buildModuleList: ${list.length} models total`);
      return list;
    };

    const parts = text.trim().split(/\s+/);
    // 移除第一個 token（/module、/model、/llm 都視為同一指令）
    const sub = parts[1]?.toLowerCase() ?? '';

    // /module list
    if (!sub || sub === 'list') {
      const list = await buildModuleList();
      if (list.length === 0) {
        await send('⚠️ 目前沒有可用的模型（Ollama 未連線且 Copilot 不可用）');
        return;
      }
      const cfg2 = vscode.workspace.getConfiguration('amiAiClaw');
      const current = this._waModelOverride || cfg2.get<string>('waAgentModel', '') || cfg2.get<string>('model', '');
      const lines = list.map((m, i) => {
        const active = (m.id === current || m.label === current) ? ' ✅' : '';
        return `${i + 1}. ${m.label}${active}`;
      });
      await send(`📋 可用模型（/module <編號> 切換）：\n\n${lines.join('\n')}\n\n目前 WA Agent 使用：${current || '(同 UI 選擇)'}`);
      return;
    }

    // /module <N> 或 /module <name>
    const list2 = await buildModuleList();
    if (list2.length === 0) {
      await send('⚠️ 目前沒有可用的模型');
      return;
    }

    let target: { id: string; label: string } | undefined;
    const num = parseInt(sub, 10);
    if (!isNaN(num) && num >= 1 && num <= list2.length) {
      target = list2[num - 1];
    } else {
      // 模糊比對 label 或 id
      const q = parts.slice(1).join(' ').toLowerCase();
      target = list2.find(m => m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q));
    }

    if (!target) {
      await send(`❌ 找不到模型「${parts.slice(1).join(' ')}」，請用 /module list 查看清單`);
      return;
    }

    // 寫入設定，同時更新記憶體內覆蓋値（讓下一條指令立即生效）
    try {
      this._waModelOverride = target.id;
      const cfg3 = vscode.workspace.getConfiguration('amiAiClaw');
      await cfg3.update('waAgentModel', target.id, vscode.ConfigurationTarget.Global);
      this._cb.log(`WA /module: switched waAgentModel to "${target.id}"`);
      await send(`✅ WA Agent 模型已切換為：\n${target.label}\n\n（ID: ${target.id}）`);
    } catch (e) {
      this._waModelOverride = '';
      await send(`❌ 切換失敗：${String(e)}`);
    }
  }

  /**
   * 主動推送文字訊息給最後聯絡的 WA 對象（心跳回報 / Agent 完成通知）。
   * 交由 daemon 處理（daemon 獨立追蹤 lastActiveSendJid，不論由哪個視窗呼叫都能送達）。
   * 若未連線或無 sendJid 紀錄則靜默忽略。
   */
  notifyOwner(text: string): void {
    this._rpc({ cmd: 'notifyOwner', text }, 8000).catch(e => this._cb.log('WA notifyOwner error: ' + String(e)));
  }

  /**
   * Handle all whatsapp_* tool calls dispatched from OllamaChatPanel.executeTool().
   * Returns the tool result string.
   */
  async handleTool(name: string, args: Record<string, unknown>): Promise<string> {
    switch (name) {

      case 'whatsapp_connect': {
        const force = (args.force as boolean) === true;
        try {
          const st = await this._rpc({ cmd: 'status' }) as WaStatusResult;
          if (st.connecting) return '⏳ WhatsApp Web 正在連線中，請等待 QR Code 顯示後掃描';
          if (st.connected) return `✅ WhatsApp Web 已連線${st.phone ? '，號碼：+' + st.phone : ''}（session 仍有效，無需重新掃描 QR）`;
          const initMsg = (st.hasCreds && !force)
            ? '⏳ 嘗試恢復已儲存的 WhatsApp session，請稍候…（若 session 仍有效則無需掃描 QR）'
            : '⏳ 初始化中，請稍候…';
          this._cb.postToWebview({ type: 'waQrCode', imgDataUrl: '', statusMsg: initMsg });
          const r = await this._rpc({ cmd: 'connect', force }, 100_000) as WaTextResult;
          return r.text;
        } catch (e) {
          this._cb.postToWebview({ type: 'waDisconnected' });
          return '❌ 無法連線至 WhatsApp 背景服務：' + String(e) + '\n請確認套件已安裝並重新打包 .vsix';
        }
      }

      case 'whatsapp_status': {
        try {
          const st = await this._rpc({ cmd: 'status' }) as WaStatusResult;
          const apiToken = this._context.globalState.get<string>('amiAiClaw.waToken', '');
          let statusIcon: string;
          let statusText: string;
          if (st.connected) {
            statusIcon = '\u2705';
            statusText = 'QR Code 模式 (已連線)';
          } else if (st.hasCreds || apiToken) {
            statusIcon = '\u2699\ufe0f';
            statusText = 'Token API 模式 (已配置憑證)';
          } else {
            statusIcon = '\u274c';
            statusText = '未連線 (無可用憑證)';
          }
          const lines = [
            `\u{1F4CA} WhatsApp Status`,
            `  \u{1F517} 連線狀態 : ${statusIcon} ${statusText}`,
            `  \u{1F4BE} 憑證資訊 : ${(st.hasCreds || apiToken) ? '\u2705已儲存' : '\u274c無'}`,
            `  \u{1F4DE} 電話號碼 : ${st.phone || '(未設定)'}`,
            `  \u{1F5A5}\ufe0f primary  : ${this._isPrimary}`,
            `  \u{1F916} agent    : ${this._cb.isAgentRunning()}`,
          ];
          return lines.join('\n');
        } catch (e) { return '⚠️ 無法連線至 WhatsApp 背景服務：' + String(e); }
      }

      case 'whatsapp_disconnect': {
        try {
          const st = await this._rpc({ cmd: 'status' }) as WaStatusResult;
          if (!st.connected && !st.connecting) return '⚠️ WhatsApp Web 目前未連線';
          const r = await this._rpc({ cmd: 'disconnect' }) as WaTextResult;
          this._daemonConnected = false; this._daemonConnecting = false;
          return r.text;
        } catch (e) { return '⚠️ 無法連線至 WhatsApp 背景服務：' + String(e); }
      }

      case 'whatsapp_save_credentials': {
        const saveToken = (args.access_token as string || '').trim();
        const savePhoneId = (args.phone_number_id as string || '').trim();
        if (!saveToken) return '請提供 access_token';
        if (!savePhoneId) return '請提供 phone_number_id';
        await this._context.globalState.update('amiAiClaw.waToken', saveToken);
        await this._context.globalState.update('amiAiClaw.waPhoneId', savePhoneId);
        return `✅ 已儲存 WhatsApp 憑證到 VS Code（僅本機儲存）\nPhone Number ID: ${savePhoneId}\nAccess Token: ${saveToken.slice(0, 8)}…（已隱藏）\n\n現在可以使用 whatsapp_send 和 whatsapp_send_template，無需手動設定 settings.json。`;
      }

      case 'whatsapp_send': {
        const waTo = ((args.to as string) || '').replace(/[\s\-()]/g, '');
        if (!waTo) return '請提供收件人電話號碼（to），含國碼，例如 +886912345678';
        const waMsg = (args.message as string || '').trim();
        if (!waMsg) return '請提供訊息內容（message）';
        // 加上 [AmiClaw] 標頭（若未包含）
        const waMsgFinal = waMsg.startsWith('[AmiClaw]') ? waMsg : `[AmiClaw] ${waMsg}`;
        const waAllowed = await this._cb.requestPermission('run', `發送 WhatsApp 訊息至 ${waTo}: ${waMsgFinal.slice(0, 80)}`, 'whatsapp_send');
        if (!waAllowed) return '使用者已拒絕發送 WhatsApp 訊息';
        // --- WA Web (QR 綁定) 模式優先 ---
        if (this._daemonConnected) {
          try {
            const jid = `${waTo.replace(/^\+/, '')}@s.whatsapp.net`;
            await this._rpc({ cmd: 'send', jid, text: waMsgFinal });
            return `✅ WhatsApp 訊息已發送至 ${args.to as string}（透過 QR 綁定連線）`;
          } catch (e) { return `❌ 發送失敗：${String(e)}`; }
        }
        // --- Meta Business API 模式（Access Token fallback）---
        const waToCfg = vscode.workspace.getConfiguration('amiAiClaw');
        // 優先從 globalState 讀（QR 連線後自動儲存），其次才看 settings
        const waToken = (this._context.globalState.get<string>('amiAiClaw.waToken', '') || waToCfg.get<string>('whatsappAccessToken', '')).trim();
        const waPhoneId = (this._context.globalState.get<string>('amiAiClaw.waPhoneId', '') || waToCfg.get<string>('whatsappPhoneNumberId', '')).trim();
        const waApiVer = waToCfg.get<string>('whatsappApiVersion', 'v20.0').trim();
        if (!waToken) return '請先使用 whatsapp_connect 掃描 QR Code 綁定，或在設定中配置 amiAiClaw.whatsappAccessToken（Meta Business API）';
        if (!waPhoneId) return '請先在設定中配置 amiAiClaw.whatsappPhoneNumberId（Meta 商業管理平台 Phone Number ID）';
        const waBody = JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: waTo,
          type: 'text',
          text: { preview_url: false, body: waMsgFinal }
        });
        return new Promise<string>(resolve => {
          const waBuf = Buffer.from(waBody, 'utf8');
          const waOpts = {
            hostname: 'graph.facebook.com',
            port: 443,
            path: `/${waApiVer}/${waPhoneId}/messages`,
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${waToken}`,
              'Content-Type': 'application/json',
              'Content-Length': waBuf.length
            }
          };
          let waBufResp = '';
          const waReq = https.request(waOpts, res => {
            res.setEncoding('utf8');
            res.on('data', (d: string) => { waBufResp += d; });
            res.on('end', () => {
              try {
                const j = JSON.parse(waBufResp) as Record<string, unknown>;
                if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                  const msgs = j.messages as Array<{ id: string }> | undefined;
                  resolve(`✅ WhatsApp 訊息已發送成功至 ${waTo}${msgs?.[0]?.id ? ' (message_id: ' + msgs[0].id + ')' : ''}`);
                } else {
                  const err = j.error as Record<string, unknown> | undefined;
                  resolve(`發送失敗 HTTP ${res.statusCode}: ${err?.message ?? waBufResp.slice(0, 300)}`);
                }
              } catch { resolve(`HTTP ${res.statusCode} 回應解析失敗: ${waBufResp.slice(0, 300)}`); }
            });
          });
          waReq.on('error', (e: Error) => resolve(`網路錯誤: ${e.message}`));
          waReq.setTimeout(15000, () => { waReq.destroy(); resolve('超時 (15s)'); });
          waReq.write(waBuf);
          waReq.end();
        });
      }

      case 'whatsapp_list_chats':
        return this._listChats();

      case 'whatsapp_send_template': {
        const wtCfg = vscode.workspace.getConfiguration('amiAiClaw');
        // 優先從 globalState 讀（QR 連線後自動儲存），其次才看 settings
        const wtToken = (this._context.globalState.get<string>('amiAiClaw.waToken', '') || wtCfg.get<string>('whatsappAccessToken', '')).trim();
        const wtPhoneId = (this._context.globalState.get<string>('amiAiClaw.waPhoneId', '') || wtCfg.get<string>('whatsappPhoneNumberId', '')).trim();
        const wtApiVer = wtCfg.get<string>('whatsappApiVersion', 'v20.0').trim();
        if (!wtToken) return '請先使用 whatsapp_connect 掃描 QR Code 綁定，或在設定中配置 amiAiClaw.whatsappAccessToken';
        if (!wtPhoneId) return '請先使用 whatsapp_connect 掃描 QR Code 綁定，或在設定中配置 amiAiClaw.whatsappPhoneNumberId';
        const wtTo = ((args.to as string) || '').replace(/[\s\-()]/g, '');
        if (!wtTo) return '請提供收件人電話號碼（to）';
        const wtTpl = (args.template_name as string || '').trim();
        if (!wtTpl) return '請提供樣板名稱（template_name）';
        const wtLang = (args.language_code as string || 'zh_TW').trim();
        const wtParams = args.body_params as string[] | undefined;
        const wtAllowed = await this._cb.requestPermission('run', `發送 WhatsApp 樣板 [${wtTpl}] 至 ${wtTo}`, 'whatsapp_send_template');
        if (!wtAllowed) return '使用者已拒絕發送 WhatsApp 樣板訊息';
        const wtBodyComp: Record<string, unknown>[] = [];
        if (wtParams && wtParams.length > 0) {
          wtBodyComp.push({ type: 'body', parameters: wtParams.map(v => ({ type: 'text', text: v })) });
        }
        const wtPayload: Record<string, unknown> = {
          messaging_product: 'whatsapp',
          to: wtTo,
          type: 'template',
          template: {
            name: wtTpl,
            language: { code: wtLang },
            ...(wtBodyComp.length > 0 ? { components: wtBodyComp } : {})
          }
        };
        return new Promise<string>(resolve => {
          const wtBuf = Buffer.from(JSON.stringify(wtPayload), 'utf8');
          const wtOpts = {
            hostname: 'graph.facebook.com',
            port: 443,
            path: `/${wtApiVer}/${wtPhoneId}/messages`,
            method: 'POST',
            headers: { 'Authorization': `Bearer ${wtToken}`, 'Content-Type': 'application/json', 'Content-Length': wtBuf.length }
          };
          let wtResp = '';
          const wtReq = https.request(wtOpts, res => {
            res.setEncoding('utf8');
            res.on('data', (d: string) => { wtResp += d; });
            res.on('end', () => {
              try {
                const j = JSON.parse(wtResp) as Record<string, unknown>;
                if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                  const msgs = j.messages as Array<{ id: string }> | undefined;
                  resolve(`✅ WhatsApp 樣板 [${wtTpl}] 已發送成功至 ${wtTo}${msgs?.[0]?.id ? ' (message_id: ' + msgs[0].id + ')' : ''}`);
                } else {
                  const err = j.error as Record<string, unknown> | undefined;
                  resolve(`發送失敗 HTTP ${res.statusCode}: ${err?.message ?? wtResp.slice(0, 300)}`);
                }
              } catch { resolve(`HTTP ${res.statusCode} 回應解析失敗: ${wtResp.slice(0, 300)}`); }
            });
          });
          wtReq.on('error', (e: Error) => resolve(`網路錯誤: ${e.message}`));
          wtReq.setTimeout(15000, () => { wtReq.destroy(); resolve('超時 (15s)'); });
          wtReq.write(wtBuf);
          wtReq.end();
        });
      }

      default:
        return `未知 WhatsApp 工具: ${name}`;
    }
  }

  // ── whatsapp_list_chats ───────────────────────────────────────────────────

  private _listChats(): string {
    if (!this._daemonConnected) {
      return '⚠️ WhatsApp Web 未連線。請先呼叫 whatsapp_connect。';
    }
    if (this._chatList.size === 0) {
      return '（尚無已知職天）——有訊息互動後會自動建立清單';
    }
    const sorted = Array.from(this._chatList.values())
      .sort((a, b) => b.lastTs - a.lastTs);
    const now = Date.now();
    const rows = sorted.map((c, i) => {
      const elapsed = Math.round((now - c.lastTs) / 60000);
      const age = elapsed < 60 ? `${elapsed}m ago` : elapsed < 1440 ? `${Math.round(elapsed / 60)}h ago` : `${Math.round(elapsed / 1440)}d ago`;
      const name = c.name ? `${c.name} (+${c.phone})` : `+${c.phone}`;
      return `${i + 1}. ${name}\n   JID: ${c.jid}\n   最後: ${c.lastMsg} (${age}, ${c.msgCount} 則)`;
    });
    return `已知職天 ${sorted.length} 個（依最新活動排序）：\n\n${rows.join('\n\n')}`;
  }

  // ── Private static utilities (copied from ollama-chat.ts to avoid circular imports) ──

  /** 讀取所有設定的 Ollama 伺服器 URL（amiAiClaw.urls）。 */
  private static _getOllamaUrls(cfg: vscode.WorkspaceConfiguration): string[] {
    const arr = (cfg.get<string[]>('urls') ?? []).filter((u: string) => u.trim());
    if (arr.length > 0) {
      // 重複出現的 URL 視為停用：只保留恰好出現一次的 URL
      const count = new Map<string, number>();
      for (const u of arr) count.set(u, (count.get(u) ?? 0) + 1);
      const enabled = arr.filter(u => count.get(u) === 1);
      return enabled.length > 0 ? enabled : [];
    }
    return [cfg.get<string>('url') ?? 'http://localhost:11434'];
  }

  /** 編碼 Ollama model ID：多伺服器時加 URL 前綴，單伺服器時返回原始 model 名稱（向後相容）。 */
  private static _encodeOllamaModelId(url: string, model: string, allUrls: string[]): string {
    return allUrls.length > 1 ? `${url}||${model}` : model;
  }

  /** 顯示標籤：多伺服器時加上 [hostname:port] 前綴。 */
  private static _ollamaDisplayLabel(url: string, model: string, allUrls: string[]): string {
    if (allUrls.length <= 1) return model;
    try { const u = new URL(url); return `[${u.hostname}:${u.port || '11434'}] ${model}`; } catch { return model; }
  }

  /** GET /api/tags → 傳回模型名稱清單。 */
  private static _ollamaListModels(baseUrl: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      try {
        const url = new URL('/api/tags', baseUrl);
        const protocol = url.protocol === 'https:' ? https : http;
        const options: http.RequestOptions = {
          hostname: url.hostname,
          port: url.port ? parseInt(url.port, 10) : (url.protocol === 'https:' ? 443 : 11434),
          path: url.pathname,
          method: 'GET',
        };
        const req = protocol.request(options, (res) => {
          let data = '';
          res.on('data', (chunk: Buffer) => { data += chunk; });
          res.on('end', () => {
            if (res.statusCode !== 200) { reject(new Error('HTTP ' + res.statusCode)); return; }
            try {
              const json = JSON.parse(data);
              const names: string[] = (json.models ?? []).map((m: { name: string }) => m.name).sort();
              resolve(names);
            } catch { reject(new Error('Invalid JSON from /api/tags')); }
          });
        });
        req.on('error', (e: NodeJS.ErrnoException) => reject(WhatsAppManager._ollamaConnectError(url.hostname, e)));
        req.setTimeout(8000, () => { req.destroy(new Error('ETIMEDOUT')); });
        req.end();
      } catch (e) { reject(e); }
    });
  }

  private static _ollamaConnectError(hostname: string, e: NodeJS.ErrnoException): Error {
    if (e.code === 'ENOTFOUND') {
      return new Error('主機名稱 \'' + hostname + '\' 無法解析（DNS），請確認 /etc/hosts 或 DNS 設定');
    }
    if (e.code === 'ECONNREFUSED') {
      return new Error('連線被拒絕（port 未開放），請確認 Ollama 伺服器已啟動：' + hostname + ':11434');
    }
    if (e.code === 'ETIMEDOUT' || e.message === 'ETIMEDOUT') {
      return new Error('連線逾時，請確認防火牆設定或主機 \'' + hostname + '\' 可達');
    }
    if (e.code === 'EHOSTUNREACH') {
      return new Error('無法到達主機 \'' + hostname + '\'，請確認網路路由設定');
    }
    return new Error((e.code ? e.code + ': ' : '') + e.message);
  }
}
