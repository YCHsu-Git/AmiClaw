// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
// waDaemon – standalone Node process (spawned via ELECTRON_RUN_AS_NODE, no 'vscode'
// dependency) that owns the single WhatsApp Web (Baileys) socket for a given AmiClaw
// profile. Every AmiClaw window connects to it as a thin IPC client instead of each
// creating its own Baileys socket, so only ONE linked-device session is ever opened —
// this is what eliminates the 440 "connectionReplaced" kicks that happen when multiple
// AmiClaw windows try to use the same WhatsApp number at once. The daemon also outlives
// any single window/webview reload, which is the other half of the stability goal.
//
// Not imported by the extension host directly – launched as a child process. Keep this
// file free of 'vscode' imports.

import * as fs from 'fs';
import * as path from 'path';
import * as net from 'net';
import { getWaPipePath, NdjsonReader, writeMessage, WaRequest, WaResponse, WaPushEvent, WaResult } from './waIpc';

const NO_CLIENTS_EXIT_MS = 10 * 60_000; // no window connected for 10min → exit
const QR_TIMEOUT_MS = 90_000;
const SILENT_RECONNECT_TIMEOUT_MS = 60_000;

function log(msg: string): void {
  // eslint-disable-next-line no-console
  console.log(`[waDaemon] ${new Date().toISOString()} ${msg}`);
}

function extractPlainText(message: Record<string, unknown> | undefined): string {
  if (!message) { return ''; }
  return String(message['conversation'] ?? '')
    || String((message['extendedTextMessage'] as Record<string, unknown> | undefined)?.['text'] ?? '');
}

class WaDaemon {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _sock: any = null;
  private _connected = false;
  private _connecting = false;
  private _connectedAt = 0;
  private _phone = '';
  private _ownLid = '';
  private _greeted = false;
  private _wa440RetryCount = 0;
  /** 暫時性斷線（網路中斷 / 408 / 503…）的自動重連次數；成功連上後歸零 */
  private _reconnectAttempts = 0;
  private _lastActiveSendJid = '';
  /** daemon 自己送出（例如上線問候語）的文字，短暫記錄以濾掉自己的 echo，避免重新觸發 Agent。 */
  private readonly _daemonSentTexts = new Set<string>();
  private _pendingConnectResolvers: Array<(text: string) => void> = [];
  private readonly _clients: net.Socket[] = [];
  private readonly _readers = new Map<net.Socket, NdjsonReader<WaRequest>>();
  private _noClientsTimer: NodeJS.Timeout | null = null;
  private readonly _waAuthDir: string;
  private readonly _credsFile: string;

  constructor(private readonly _storageDir: string) {
    this._waAuthDir = path.join(_storageDir, 'wa-auth');
    this._credsFile = path.join(this._waAuthDir, 'creds.json');
  }

  // ── Server lifecycle ──────────────────────────────────────────────────────

  listen(): void {
    const pipePath = getWaPipePath(this._storageDir);
    const server = net.createServer(socket => this._onClientConnect(socket));
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        if (process.platform !== 'win32') {
          // Stale unix socket file? probe it; if nothing answers, remove & retry once.
          const probe = net.connect(pipePath, () => { probe.end(); log('another daemon already owns the pipe, exiting'); process.exit(0); });
          probe.on('error', () => {
            try { fs.unlinkSync(pipePath); } catch { /* ignore */ }
            server.listen(pipePath);
          });
          return;
        }
        log('another daemon already owns the pipe, exiting');
        process.exit(0);
      }
      log('server error: ' + String(err));
      process.exit(1);
    });
    server.listen(pipePath, () => log('listening on ' + pipePath));
    this._armNoClientsTimer();
    if (fs.existsSync(this._credsFile)) {
      log('found saved creds, attempting silent reconnect');
      this._connecting = true;
      this._startSock('silent', false).catch(e => { this._connecting = false; log('silent reconnect error: ' + String(e)); });
      setTimeout(() => {
        if (this._connecting && !this._connected) {
          log('silent reconnect timed out');
          try { this._sock?.end?.(undefined); } catch { /* ignore */ }
          this._sock = null; this._connecting = false;
        }
      }, SILENT_RECONNECT_TIMEOUT_MS);
    } else {
      log('no saved creds, idling until a client requests connect');
    }
  }

  private _armNoClientsTimer(): void {
    if (this._noClientsTimer) { clearTimeout(this._noClientsTimer); this._noClientsTimer = null; }
    if (this._clients.length === 0) {
      this._noClientsTimer = setTimeout(() => {
        if (this._clients.length === 0) { log('no clients for 10min, exiting'); process.exit(0); }
      }, NO_CLIENTS_EXIT_MS);
    }
  }

  // ── Client connection handling ───────────────────────────────────────────

  private _onClientConnect(socket: net.Socket): void {
    this._clients.push(socket);
    this._armNoClientsTimer();
    log(`client connected (${this._clients.length} total)`);
    writeMessage(socket, { event: 'primary', value: this._clients[0] === socket } as WaPushEvent);
    writeMessage(socket, { event: 'status', connected: this._connected, connecting: this._connecting, phone: this._phone } as WaPushEvent);

    const reader = new NdjsonReader<WaRequest>();
    this._readers.set(socket, reader);
    socket.on('data', chunk => reader.feed(chunk, req => this._handleRequest(socket, req)));
    socket.on('error', () => { /* handled by close */ });
    socket.on('close', () => this._onClientDisconnect(socket));
  }

  private _onClientDisconnect(socket: net.Socket): void {
    const wasPrimary = this._clients[0] === socket;
    const idx = this._clients.indexOf(socket);
    if (idx >= 0) this._clients.splice(idx, 1);
    this._readers.delete(socket);
    log(`client disconnected (${this._clients.length} remaining)`);
    if (wasPrimary && this._clients.length > 0) {
      writeMessage(this._clients[0], { event: 'primary', value: true } as WaPushEvent);
    }
    this._armNoClientsTimer();
  }

  private _broadcast(evt: WaPushEvent): void {
    for (const c of this._clients) writeMessage(c, evt);
  }

  private _respond(socket: net.Socket, id: number, result: WaResult): void {
    writeMessage(socket, { id, ok: true, result } as WaResponse);
  }
  private _respondErr(socket: net.Socket, id: number, error: string): void {
    writeMessage(socket, { id, ok: false, error } as WaResponse);
  }

  private async _handleRequest(socket: net.Socket, req: WaRequest): Promise<void> {
    switch (req.cmd) {
      case 'ping':
        this._respond(socket, req.id, { kind: 'text', text: 'pong' });
        return;
      case 'status':
        this._respond(socket, req.id, {
          kind: 'status', connected: this._connected, connecting: this._connecting,
          phone: this._phone, hasCreds: fs.existsSync(this._credsFile),
        });
        return;
      case 'connect': {
        if (this._connecting) { this._respond(socket, req.id, { kind: 'text', text: '⏳ WhatsApp Web 正在連線中，請等待 QR Code 顯示後掃描' }); return; }
        if (this._connected && this._sock) {
          this._respond(socket, req.id, { kind: 'text', text: `✅ WhatsApp Web 已連線${this._phone ? '，號碼：+' + this._phone : ''}（session 仍有效，無需重新掃描 QR）` });
          return;
        }
        this._pendingConnectResolvers.push(text => this._respond(socket, req.id, { kind: 'text', text }));
        this._connecting = true;
        try {
          await this._startSock('interactive', req.force === true);
          setTimeout(() => {
            if (this._connecting && this._pendingConnectResolvers.length > 0) {
              this._resolvePendingConnect('⏱ QR Code 掃描逾時（90 秒），請重新呼叫 whatsapp_connect');
              try { this._sock?.end?.(undefined); } catch { /* ignore */ }
              this._sock = null; this._connecting = false;
            }
          }, QR_TIMEOUT_MS);
        } catch (e) {
          this._connecting = false;
          this._resolvePendingConnect('❌ 無法啟動 WhatsApp Web：' + String(e));
        }
        return;
      }
      case 'disconnect': {
        if (!this._connected && !this._connecting && !this._sock) {
          this._respond(socket, req.id, { kind: 'text', text: '⚠️ WhatsApp Web 目前未連線' });
          return;
        }
        await this._disconnect();
        this._respond(socket, req.id, { kind: 'text', text: '✅ 已中斷 WhatsApp Web 連線' });
        return;
      }
      case 'send': {
        if (!this._sock || !this._connected) { this._respondErr(socket, req.id, '尚未連線'); return; }
        try {
          this._rememberSent(req.text);
          await this._sock.sendMessage(req.jid, { text: req.text });
          this._respond(socket, req.id, { kind: 'text', text: 'sent' });
        } catch (e) { this._respondErr(socket, req.id, String(e)); }
        return;
      }
      case 'notifyOwner': {
        if (this._sock && this._connected && this._lastActiveSendJid) {
          this._rememberSent(req.text);
          try { await this._sock.sendMessage(this._lastActiveSendJid, { text: req.text }); } catch (e) { log('notifyOwner error: ' + String(e)); }
        }
        this._respond(socket, req.id, { kind: 'void' });
        return;
      }
    }
  }

  /**
   * 登記「我們自己送出的文字」：note-to-self 時 Baileys 會把這則訊息以 fromMe 回送；
   * 若不登記，agent 的回覆（送到自己的 JID）會被當成使用者的新指令而再觸發一次 agent，形成無限迴圈。
   * （先前只有問候語有登記，notifyOwner / send 都沒有。）
   */
  private _rememberSent(text: string): void {
    if (!text) return;
    this._daemonSentTexts.add(text);
    setTimeout(() => { this._daemonSentTexts.delete(text); }, 60_000);
  }

  private _resolvePendingConnect(text: string): void {
    const resolvers = this._pendingConnectResolvers.splice(0, this._pendingConnectResolvers.length);
    for (const r of resolvers) r(text);
  }

  private async _disconnect(): Promise<void> {
    const sock = this._sock;
    this._sock = null;
    this._connected = false;
    this._connecting = false;
    if (sock) {
      // 「中斷」只關閉連線，不登出：先前一律呼叫 sock.logout()，會清掉裝置綁定，下次連線必須重新掃 QR，
      // 與回覆訊息（「已中斷 WhatsApp Web 連線」）不符。要完整解除綁定請用 whatsapp_connect 的 force 重新綁定流程。
      try { sock.end(undefined); } catch { /* ignore */ }
    }
    this._broadcast({ event: 'status', connected: false, connecting: false, phone: this._phone });
  }

  // ── Baileys socket (merged silent-reconnect / interactive-connect logic) ──

  private async _startSock(mode: 'silent' | 'interactive', force: boolean): Promise<void> {
    if (force) {
      try { fs.rmSync(this._waAuthDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    fs.mkdirSync(this._waAuthDir, { recursive: true });

    let baileysPkgJsonPath: string;
    try {
      baileysPkgJsonPath = require.resolve('@whiskeysockets/baileys/package.json');
    } catch {
      this._connecting = false;
      this._resolvePendingConnect('❌ 找不到 @whiskeysockets/baileys 套件，請重新安裝相依套件或重新打包 .vsix');
      return;
    }
    const baileysPkg = JSON.parse(fs.readFileSync(baileysPkgJsonPath, 'utf-8')) as {
      exports?: Record<string, Record<string, string> | string>;
      main?: string;
    };
    const baileysPkgDir = path.dirname(baileysPkgJsonPath);
    const exportsEntry = baileysPkg.exports?.['.'];
    const esmRelPath = (typeof exportsEntry === 'object'
      ? exportsEntry['import'] ?? exportsEntry['default']
      : exportsEntry) ?? baileysPkg.main ?? 'lib/index.js';
    const baileyAbsPath = path.resolve(baileysPkgDir, esmRelPath);
    const baileyUrl = require('url').pathToFileURL(baileyAbsPath).href;
    // eslint-disable-next-line no-new-func
    const esmImport = new Function('u', 'return import(u)') as (u: string) => Promise<unknown>;
    const Baileys = await esmImport(baileyUrl) as Record<string, unknown>;

    const makeWASocket = Baileys['makeWASocket'] as (opts: Record<string, unknown>) => Record<string, unknown>;
    const useMultiFileAuthState = Baileys['useMultiFileAuthState'] as (dir: string) => Promise<{ state: unknown; saveCreds: () => void }>;
    const DisconnectReason = Baileys['DisconnectReason'] as Record<string, number>;
    const fetchLatestBaileysVersion = Baileys['fetchLatestBaileysVersion'] as () => Promise<{ version: [number, number, number]; isLatest: boolean }>;
    const BrowsersHelper = Baileys['Browsers'] as Record<string, (s: string) => [string, string, string]> | undefined;
    const DEFAULT_CFG = Baileys['DEFAULT_CONNECTION_CONFIG'] as { version?: [number, number, number] } | undefined;
    const QRCode = require('qrcode') as { toDataURL: (text: string, opts?: Record<string, unknown>) => Promise<string> };

    const { state, saveCreds } = await useMultiFileAuthState(this._waAuthDir);
    const defaultVersion: [number, number, number] = DEFAULT_CFG?.version ?? [2, 3000, 1023223821];
    let waVersion: [number, number, number] = defaultVersion;
    try { waVersion = (await fetchLatestBaileysVersion()).version; } catch { /* use Baileys default */ }

    const noopLogger = { info: () => {}, debug: () => {}, trace: () => {}, warn: () => {}, error: () => {}, fatal: () => {}, silent: () => {}, level: 'silent', child: () => noopLogger };
    const browserInfo = BrowsersHelper?.appropriate?.('Chrome') ?? BrowsersHelper?.ubuntu?.('Chrome') ?? ['Ubuntu', 'Chrome', '22.0.0'];

    const startInner = async (): Promise<void> => {
      const sock = makeWASocket({
        auth: state as Record<string, unknown>,
        version: waVersion,
        browser: browserInfo,
        printQRInTerminal: false,
        logger: noopLogger,
        connectTimeoutMs: 60_000,
      });
      this._sock = sock;
      const sockEv = sock['ev'] as { on(event: string, handler: (...a: unknown[]) => void): void };

      sockEv.on('connection.update', async (...evArgs: unknown[]) => {
        const update = evArgs[0] as { connection?: string; lastDisconnect?: { error?: { output?: { statusCode?: number }; message?: string } }; qr?: string };
        const { connection, lastDisconnect, qr } = update;
        log(`connection.update: connection=${connection} qr=${qr ? 'yes' : 'no'} mode=${mode}`);
        if (qr) {
          if (mode === 'silent') {
            log('silent mode + QR needed → credentials expired, aborting');
            this._sock = null; this._connecting = false;
            try { (sock as Record<string, (...a: unknown[]) => unknown>)?.end?.(undefined); } catch { /* ignore */ }
            return;
          }
          try {
            const imgDataUrl = await QRCode.toDataURL(qr, { width: 256, margin: 2 });
            this._broadcast({ event: 'qr', imgDataUrl });
          } catch (e) { log('QR image generation error: ' + String(e)); }
          return;
        }
        if (connection === 'open') {
          this._connected = true;
          this._connectedAt = Date.now();
          this._wa440RetryCount = 0;
          this._reconnectAttempts = 0;
          this._connecting = false;
          try {
            const creds = sock['authState'] as Record<string, unknown> | undefined;
            const meObj = (creds?.['creds'] as Record<string, unknown> | undefined)?.['me'] as Record<string, unknown> | undefined;
            const meId = String(meObj?.['id'] ?? '');
            this._phone = meId.replace(/:.*/, '').replace(/@.*/, '');
            this._ownLid = String(meObj?.['lid'] ?? '').replace(/:.*/, '').replace(/@.*/, '');
          } catch { /* ignore */ }
          log('connected! phone=+' + this._phone);
          this._broadcast({ event: 'status', connected: true, connecting: false, phone: this._phone });
          this._resolvePendingConnect(`✅ WhatsApp Web 連線成功！${this._phone ? '號碼：+' + this._phone + '  ' : ''}現在可以使用 whatsapp_send 發送訊息（無需 Access Token）`);
          // 連線一建立就先送一則問候語到自己（Notes to self），讓使用者立刻確認 bot 已上線；同時補上 _lastActiveSendJid 讓 notifyOwner 在收到第一則訊息前也能用。
          if (this._phone) {
            const selfJid = `${this._phone}@s.whatsapp.net`;
            if (!this._lastActiveSendJid) { this._lastActiveSendJid = selfJid; }
            // 問候語只在 daemon 啟動後的第一次連線送出；自動重連不再重複打擾
            if (!this._greeted) {
              this._greeted = true;
              const greeting = '👋 AmiClaw 已上線，隨時可以傳訊息給我。';
              this._daemonSentTexts.add(greeting);
              setTimeout(() => { this._daemonSentTexts.delete(greeting); }, 30_000);
              try { await this._sock.sendMessage(selfJid, { text: greeting }); } catch (e) { log('greeting send error: ' + String(e)); }
            }
          }
        }
        if (connection === 'close') {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const errMsg = lastDisconnect?.error?.message ?? '';
          log(`connection close code=${statusCode} msg=${errMsg}`);
          if (statusCode === 515) {
            this._sock = null; this._connected = false;
            setTimeout(() => { startInner().catch(e2 => log('restart(515) error: ' + String(e2))); }, 500);
            return;
          }
          if (statusCode === 440) {
            this._wa440RetryCount++;
            log(`connectionReplaced (440), retryCount=${this._wa440RetryCount}`);
            this._sock = null; this._connected = false; this._connecting = false;
            this._broadcast({ event: 'status', connected: false, connecting: false, phone: this._phone });
            if (this._wa440RetryCount <= 1) {
              log('will retry once in 30s...');
              setTimeout(() => {
                if (!this._connected && !this._connecting) {
                  this._connecting = true;
                  startInner().catch(e2 => { this._connecting = false; log('440-retry error: ' + String(e2)); });
                }
              }, 30_000);
            } else {
              log('another session still active, giving up to avoid loop');
              this._resolvePendingConnect(`⚠️ WhatsApp 連線被其他裝置取代（440），對方 session 仍存活，已停止重連。`);
            }
            return;
          }
          this._sock = null; this._connected = false; this._connecting = false;
          if (statusCode === DisconnectReason.loggedOut) {
            try { fs.rmSync(this._waAuthDir, { recursive: true, force: true }); } catch { /* ignore */ }
          }
          this._broadcast({ event: 'status', connected: false, connecting: false, phone: this._phone });
          let closeMsg: string;
          if (statusCode === DisconnectReason.loggedOut) closeMsg = '⚠️ 已登出 WhatsApp（帳號在其他裝置登出）';
          else if (statusCode === 405) closeMsg = `❌ WhatsApp 拒絕連線 (multideviceMismatch 405)\n請確認手機 WhatsApp 已開啟多裝置功能：設定 → 已連結的裝置 → 多裝置測試版${errMsg ? '\n錯誤：' + errMsg : ''}`;
          else if (statusCode === 428) closeMsg = `❌ 連線被關閉 (428 connectionClosed)${errMsg ? '\n' + errMsg : ''}`;
          else if (statusCode === 500) closeMsg = `❌ 連線會話錯誤 (500 badSession)，請重新呼叫 whatsapp_connect${errMsg ? '\n' + errMsg : ''}`;
          else closeMsg = `❌ 連線已中斷 (code: ${statusCode ?? 'unknown'})${errMsg ? '\n' + errMsg : ''}`;
          this._resolvePendingConnect(closeMsg);
          // 暫時性斷線（408 逾時 / 503 服務不可用 / 428 / 網路中斷等）自動重連：先前除了 515 / 440 之外一律停擺，
          // 橋接器就此死掉，要手動再呼叫 whatsapp_connect 才會恢復。loggedOut / 405 / 500 屬於需要人工處理，不重連。
          const permanent = statusCode === DisconnectReason.loggedOut || statusCode === 405 || statusCode === 500;
          if (!permanent && this._reconnectAttempts >= 6) {
            this._broadcast({ event: 'gaveUp', reason: `自動重連 6 次仍失敗（code ${statusCode ?? 'unknown'}）` });
          } else if (permanent) {
            this._broadcast({ event: 'gaveUp', reason: closeMsg });
          }
          if (!permanent && this._reconnectAttempts < 6) {
            const delayMs = Math.min(60_000, 2_000 * Math.pow(2, this._reconnectAttempts));
            this._reconnectAttempts++;
            log(`transient disconnect (code ${statusCode ?? 'unknown'}), reconnect #${this._reconnectAttempts} in ${Math.round(delayMs / 1000)}s`);
            setTimeout(() => {
              if (!this._connected && !this._connecting) {
                this._connecting = true;
                startInner().catch(e3 => { this._connecting = false; log('auto-reconnect error: ' + String(e3)); });
              }
            }, delayMs);
          }
        }
      });

      sockEv.on('creds.update', saveCreds as (...a: unknown[]) => void);

      sockEv.on('messages.upsert', (...evArgs: unknown[]) => {
        const upsert = evArgs[0] as { messages: Record<string, unknown>[]; type: string };
        for (const msg of upsert.messages) {
          const k = msg['key'] as Record<string, unknown> | undefined;
          const fromMe = !!k?.['fromMe'];
          if (upsert.type !== 'notify' && !fromMe) continue;
          if (fromMe) {
            const text = extractPlainText(msg['message'] as Record<string, unknown> | undefined);
            if (text && this._daemonSentTexts.has(text)) { this._daemonSentTexts.delete(text); continue; }
          }
          const msgTs = Number(msg['messageTimestamp'] ?? 0) * 1000;
          if (msgTs > 0 && this._connectedAt > 0 && msgTs < this._connectedAt - 3000) continue; // pre-connection history sync
          const remoteJid = String(k?.['remoteJid'] ?? '');
          // selfChat：true=確定是「傳給自己」；false=確定不是；undefined=無法判斷（舊憑證沒有 LID）
          let selfChat: boolean | undefined;
          if (remoteJid) {
            const rp = remoteJid.replace(/@.+/, '').replace(/:.*/, '');
            if (remoteJid.endsWith('@lid')) { selfChat = this._ownLid ? rp === this._ownLid : undefined; }
            else { selfChat = !!this._phone && rp === this._phone; }
          }
          if (remoteJid) {
            const isLid = remoteJid.endsWith('@lid');
            const rawPhone = remoteJid.replace(/@.+/, '').replace(/:.*/, '');
            // notifyOwner 的收件人只能是「自己」：僅在 note-to-self（自己的號碼，或 fromMe 的 @lid 聊天）時更新，
            // 不可因陌生人 / 群組 / status@broadcast 來訊而把心跳、Agent 進度與任務內容寄給對方
            const isSelfChat = selfChat === true || (selfChat === undefined && isLid && fromMe);
            if (isSelfChat) {
              this._lastActiveSendJid = this._phone ? `${this._phone}@s.whatsapp.net` : remoteJid;
            }
          }
          this._broadcast({
            event: 'rawMessage',
            msg: { key: msg['key'], message: msg['message'], pushName: msg['pushName'], messageTimestamp: msg['messageTimestamp'], selfChat },
          });
        }
      });
    };

    await startInner();
  }
}

function main(): void {
  const storageDir = process.argv[2];
  if (!storageDir) { log('missing storageDir argv, exiting'); process.exit(1); }
  process.on('uncaughtException', e => log('uncaughtException: ' + String(e)));
  process.on('unhandledRejection', e => log('unhandledRejection: ' + String(e)));
  new WaDaemon(storageDir).listen();
}

main();
