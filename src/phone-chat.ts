import * as vscode from 'vscode';
import { getOllamaUrls, decodeOllamaModel } from './providers/ProviderUtils';
import { getOllamaKeepAlive } from './providers/OllamaApiClient';

/** 手機聊天只做純文字對話（不提供任何工具），因此即使配對 token 外洩也無法讀寫檔案或執行指令。 */
export interface PhoneChatMessage { role: 'user' | 'assistant'; content: string }
export type PhoneChatEmit = (event: { t: 'delta'; text: string } | { t: 'done' } | { t: 'error'; message: string }) => void;

export const PHONE_CHAT_MAX_MESSAGES = 40;
export const PHONE_CHAT_MAX_CHARS = 16_000;

/** 驗證並整理手機端送來的對話：只留最後 N 則、限制長度、角色必須合法且以 user 結尾。 */
export function sanitizeMessages(input: unknown): PhoneChatMessage[] | undefined {
  if (!Array.isArray(input)) { return undefined; }
  const out: PhoneChatMessage[] = [];
  for (const m of input.slice(-PHONE_CHAT_MAX_MESSAGES)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') { return undefined; }
    out.push({ role: m.role, content: m.content.slice(0, PHONE_CHAT_MAX_CHARS) });
  }
  return out.length > 0 && out[out.length - 1].role === 'user' ? out : undefined;
}

export async function runPhoneChat(messages: PhoneChatMessage[], emit: PhoneChatEmit, signal: AbortSignal): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('amiAiClaw');
  const urls = getOllamaUrls(cfg);
  const modelId = (cfg.get<string>('pairing.chatModel', '') || cfg.get<string>('model', '') || '').trim();
  if (!modelId) { emit({ t: 'error', message: '尚未設定模型，請在電腦的 AmiClaw 設定中選擇預設模型。' }); return; }
  if (modelId.startsWith('openai::') || modelId.startsWith('copilot::')) {
    emit({ t: 'error', message: '手機聊天目前僅支援 Ollama 模型，請在設定「手機配對：聊天模型」指定。' });
    return;
  }
  const { url, model } = decodeOllamaModel(modelId, urls);
  const system = (cfg.get<string>('systemPrompt', '') || '').trim();
  const numCtx = cfg.get<number>('numCtx', 0);
  const body = {
    model,
    stream: true,
    messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages],
    ...(numCtx > 0 ? { options: { num_ctx: numCtx } } : {}),
    ...getOllamaKeepAlive(),
  };
  // 模型開始輸出前最多等 10 分鐘（含載入模型）；之後由呼叫端的 signal 控制
  const first = AbortSignal.timeout(600_000);
  const combined = AbortSignal.any([signal, first]);
  let res: Response;
  try {
    res = await fetch(url.replace(/\/+$/, '') + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: combined });
  } catch (e) {
    if (signal.aborted) { return; }
    emit({ t: 'error', message: '無法連線到 Ollama（' + (e instanceof Error ? e.message : String(e)) + '）' });
    return;
  }
  if (!res.ok || !res.body) { emit({ t: 'error', message: 'Ollama 回應錯誤（HTTP ' + res.status + '）' }); return; }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let finished = false;
  const handle = (line: string) => {
    if (!line.trim()) { return; }
    let j: { message?: { content?: string }; done?: boolean; error?: string };
    try { j = JSON.parse(line); } catch { return; }
    if (j.error) { emit({ t: 'error', message: 'Ollama 錯誤：' + j.error }); finished = true; return; }
    if (j.message?.content) { emit({ t: 'delta', text: j.message.content }); }
    if (j.done) { finished = true; emit({ t: 'done' }); }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) { break; }
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
    }
    handle(buf);
  } catch (e) {
    if (signal.aborted) { return; }
    emit({ t: 'error', message: '連線中斷：' + (e instanceof Error ? e.message : String(e)) });
    return;
  }
  if (!finished) { emit({ t: 'error', message: 'Ollama 連線中斷（未收到完成訊號）' }); }
}
