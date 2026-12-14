// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
import * as vscode from 'vscode';

export type AuditEntry = {
  ts: number;
  session: string;
  tool: string;
  argsSnippet: string;
  error: boolean;
};

const SENSITIVE_KEY_RE = /(token|password|passwd|secret|authorization|api[_-]?key|access[_-]?key|private[_-]?key|credential|cookie)/i;

/**
 * 稽核紀錄用的參數摘要：敏感欄位（token / password / authorization…）遮罩。
 * 先前直接 JSON.stringify 取前 120 字，whatsapp_save_credentials 的 access_token、http_request 的 Authorization header
 * 都會被明文寫進 globalState。
 */
export function summarizeToolArgsForAudit(args: Record<string, unknown>): string {
  const mask = (v: unknown, depth = 0): unknown => {
    if (v === null || typeof v !== 'object' || depth > 3) { return v; }
    if (Array.isArray(v)) { return v.map(x => mask(x, depth + 1)); }
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '***' : mask(val, depth + 1);
    }
    return out;
  };
  return JSON.stringify(mask(args)).slice(0, 120);
}

/**
 * 200-entry ring buffer，並同步落地到 VS Code globalState（最多保留 500 筆）。
 */
export class ToolAuditLog {
  private _entries: AuditEntry[] = [];
  private static readonly RUNTIME_MAX = 200;
  private static readonly STORAGE_MAX = 500;
  private static readonly STORAGE_KEY = 'amiAiClaw.auditLog';

  public constructor(private readonly _context: vscode.ExtensionContext) {
    this._entries = (this._context.globalState.get<AuditEntry[]>(ToolAuditLog.STORAGE_KEY) ?? []).slice(-ToolAuditLog.RUNTIME_MAX);
  }

  /** 取得儲存的完整 log（最多 500 筆）。會同步刷新 in-memory 視圖。 */
  public getAll(): AuditEntry[] {
    const stored = this._context.globalState.get<AuditEntry[]>(ToolAuditLog.STORAGE_KEY) ?? this._entries;
    this._entries = stored.slice(-ToolAuditLog.RUNTIME_MAX);
    return stored;
  }

  public push(entry: AuditEntry): void {
    this._entries.push(entry);
    if (this._entries.length > ToolAuditLog.RUNTIME_MAX) { this._entries.shift(); }
    const saved = this._context.globalState.get<AuditEntry[]>(ToolAuditLog.STORAGE_KEY) ?? [];
    saved.push(entry);
    if (saved.length > ToolAuditLog.STORAGE_MAX) { saved.splice(0, saved.length - ToolAuditLog.STORAGE_MAX); }
    void this._context.globalState.update(ToolAuditLog.STORAGE_KEY, saved);
  }
}
