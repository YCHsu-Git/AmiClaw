// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
// waIpc – shared IPC protocol between the WhatsApp daemon (waDaemon.ts, a standalone
// Node process) and every AmiClaw window's WhatsAppManager client. Kept dependency-free
// (no 'vscode' import) so it can be used from the daemon process too.

import { StringDecoder } from 'string_decoder';
import * as crypto from 'crypto';
import * as path from 'path';

// ── Wire types ────────────────────────────────────────────────────────────────

export type WaCommand =
  | { cmd: 'ping' }
  | { cmd: 'connect'; force?: boolean }
  | { cmd: 'disconnect' }
  | { cmd: 'status' }
  | { cmd: 'send'; jid: string; text: string }
  | { cmd: 'notifyOwner'; text: string };

export type WaRequest = WaCommand & { id: number };

export interface WaStatusResult {
  kind: 'status';
  connected: boolean;
  connecting: boolean;
  phone: string;
  hasCreds: boolean;
}
export interface WaTextResult { kind: 'text'; text: string }
export interface WaVoidResult { kind: 'void' }
export type WaResult = WaStatusResult | WaTextResult | WaVoidResult;

export type WaResponse =
  | { id: number; ok: true; result: WaResult }
  | { id: number; ok: false; error: string };

/** Unsolicited messages pushed by the daemon to one or all connected clients. */
export type WaPushEvent =
  | { event: 'qr'; imgDataUrl: string; statusMsg?: string }
  | { event: 'status'; connected: boolean; connecting: boolean; phone: string }
  | { event: 'primary'; value: boolean }
  | { event: 'rawMessage'; msg: Record<string, unknown> }
  | { event: 'gaveUp'; reason: string }
  | { event: 'log'; msg: string };

export type WaWireMessage = WaResponse | WaPushEvent;

// ── Pipe / socket path resolution ──────────────────────────────────────────────

/**
 * All AmiClaw windows (VS Code extension host processes) sharing the same profile's
 * globalStorage directory resolve to the exact same pipe path, so exactly one daemon
 * ever owns the real WhatsApp Web (Baileys) socket.
 */
export function getWaPipePath(storageDir: string): string {
  if (process.platform === 'win32') {
    const hash = crypto.createHash('md5').update(storageDir).digest('hex').slice(0, 16);
    return `\\\\.\\pipe\\amiclaw-wa-${hash}`;
  }
  return path.join(storageDir, 'wa-daemon.sock');
}

// ── Newline-delimited JSON framing ─────────────────────────────────────────────

/** Incrementally splits a socket's byte stream into newline-delimited JSON messages. */
export class NdjsonReader<T> {
  private _buf = '';
  // 多位元組字元（中文 / emoji）可能被切在兩個 chunk 之間；逐 chunk 直接 toString 會產生亂碼
  private _decoder = new StringDecoder('utf8');
  feed(chunk: Buffer | string, onMessage: (msg: T) => void): void {
    this._buf += typeof chunk === 'string' ? chunk : this._decoder.write(chunk);
    let idx: number;
    while ((idx = this._buf.indexOf('\n')) >= 0) {
      const line = this._buf.slice(0, idx);
      this._buf = this._buf.slice(idx + 1);
      if (!line.trim()) continue;
      try { onMessage(JSON.parse(line) as T); } catch { /* ignore malformed line */ }
    }
  }
}

export function writeMessage(socket: { write: (d: string) => void }, msg: unknown): void {
  try { socket.write(JSON.stringify(msg) + '\n'); } catch { /* socket closed */ }
}
