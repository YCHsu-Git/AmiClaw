/**
 * LLM 呼叫的韌性輔助函式（純函式，不依賴 vscode，可單獨測試）。
 * - 錯誤分類：暫時性（值得退避重試）vs context 超出 vs 不可重試
 * - 指數退避
 * - 重複工具呼叫偵測
 */

/** 不論訊息內容為何，這些都不該重試（使用者取消、模型不支援、驗證錯誤等）。 */
const NEVER_RETRY = /已取消|aborted by user|does not support|not found|unauthori[sz]ed|invalid api key|forbidden|permission denied|invalid (request|model)/i;

/** 與 context 長度有關的錯誤：應壓縮歷史後重試，而不是單純等待。 */
export function isContextOverflowError(message: string): boolean {
  return /context (length|window|size)|exceed(s|ed)?\s+(the\s+)?(max(imum)?\s+)?(context|tokens?|limit)|prompt (is )?too long|input (is )?too long|token limit|maximum.{0,20}tokens|\bnum_ctx\b/i.test(message);
}

/** 暫時性錯誤：連線中斷、逾時、伺服器忙碌或 runner 重啟，等一下重試通常會成功。 */
export function isTransientLlmError(message: string): boolean {
  if (NEVER_RETRY.test(message) || isContextOverflowError(message)) { return false; }
  return /econnreset|econnrefused|epipe|etimedout|enetunreach|ehostunreach|socket hang up|fetch failed|connection (reset|closed|refused|lost)|連線中斷|連線被拒絕|連線逾時|呼叫逾時|逾時|無新 token|unexpected eof|\beof\b|runner (process|has|terminated)|unexpectedly stopped|terminated|\bhttp 5\d\d\b|\b50[0234]\b|server (is )?busy|overloaded|too many requests|\b429\b|temporarily unavailable/i.test(message);
}

/** 指數退避（attempt 從 0 起算）：base, 2*base, 4*base… 上限 maxMs。 */
export function backoffMs(attempt: number, baseMs = 3000, maxMs = 60000): number {
  const n = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, baseMs * Math.pow(2, n));
}

/** 模型回覆完全空白（沒有文字、思考內容，也沒有 tool call）。 */
export function isEmptyModelResponse(text: string | null | undefined, thinking: string | null | undefined, toolCallCount: number): boolean {
  return toolCallCount === 0 && !(text ?? '').trim() && !(thinking ?? '').trim();
}

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') { return JSON.stringify(v) ?? 'undefined'; }
  if (Array.isArray(v)) { return '[' + v.map(stableStringify).join(',') + ']'; }
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + stableStringify(o[k])).join(',') + '}';
}

export type RepeatVerdict = 'ok' | 'warn' | 'stop';

/**
 * 偵測模型反覆呼叫同一個工具、同樣參數（含 A,B,A,B 這類交替迴圈）。
 * 在最近 windowSize 次呼叫中，同一簽章出現 warnAt 次 → warn（每多一次都再提醒），達 stopAt 次 → stop。
 */
export class ToolRepeatDetector {
  private readonly recent: string[] = [];
  constructor(private readonly warnAt = 4, private readonly stopAt = 8, private readonly windowSize = 12) {}

  record(toolName: string, args: unknown): { verdict: RepeatVerdict; count: number } {
    const sig = toolName + ':' + stableStringify(args);
    this.recent.push(sig);
    if (this.recent.length > this.windowSize) { this.recent.shift(); }
    const count = this.recent.filter(s => s === sig).length;
    if (this.stopAt > 0 && count >= this.stopAt) { return { verdict: 'stop', count }; }
    if (count >= this.warnAt) { return { verdict: 'warn', count }; }
    return { verdict: 'ok', count };
  }

  reset(): void { this.recent.length = 0; }
}
