// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
// OpenAI-compatible /v1/chat/completions client + GitHub Copilot LM API wrapper.

import * as http from 'http';
import * as https from 'https';
import * as cp from 'child_process';
import * as vscode from 'vscode';
import type { ChatMessage } from '../types/chat-types';
import { attachAbort } from './OllamaApiClient';

// Module-level logger injected by OllamaChatPanel on startup.
let _log: (msg: string) => void = () => { /* no-op until panel injects logger */ };
export function setOpenAICompatLogger(fn: (msg: string) => void): void { _log = fn; }

// LM Studio replies with "No models loaded...use the 'lms load' command" when JIT loading is off.
// The server is usually remote (e.g. baseUrl points at another machine), so a local `lms` CLI can't reach it —
// use LM Studio's own v1 REST API (POST /api/v1/models/load) first, and only fall back to the local CLI.
const NO_MODEL_LOADED_RE = /no models? (are )?loaded|please load a model|model.*not.*loaded/i;

function httpLoadModel(baseUrl: string, model: string): Promise<{ ok: boolean; reason?: string }> {
  return new Promise((resolve) => {
    try {
      const url = new URL('/api/v1/models/load', baseUrl);
      const protocol = url.protocol === 'https:' ? https : http;
      const body = JSON.stringify({ model });
      const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body).toString() };
      const _oaiKey = vscode.workspace.getConfiguration('amiAiClaw').get<string>('openaiCompatApiKey', '');
      if (_oaiKey) { headers['Authorization'] = 'Bearer ' + _oaiKey; }
      const req = protocol.request({ hostname: url.hostname, port: url.port ? parseInt(url.port, 10) : (url.protocol === 'https:' ? 443 : 80), path: url.pathname, method: 'POST', headers }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => { data += d; });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) { resolve({ ok: true }); return; }
          let reason = `HTTP ${res.statusCode}`;
          try { const j = JSON.parse(data); reason = j.error?.message ?? j.message ?? reason; } catch { /* ignore */ }
          resolve({ ok: false, reason });
        });
      });
      req.on('error', (e: Error) => resolve({ ok: false, reason: e.message }));
      req.setTimeout(120000, () => req.destroy(new Error('模型載入逾時 (120s)')));
      req.write(body); req.end();
    } catch (e) { resolve({ ok: false, reason: e instanceof Error ? e.message : String(e) }); }
  });
}

// Exported so callers (e.g. AgentExecutor) can pre-flight check a model before starting a session,
// instead of only discovering "no model loaded" mid-stream.
export function preloadOpenAiCompatModel(baseUrl: string, model: string): Promise<{ ok: boolean; reason?: string }> {
  return selfHealLoadModel(baseUrl, model);
}

function selfHealLoadModel(baseUrl: string, model: string): Promise<{ ok: boolean; reason?: string }> {
  return new Promise((resolve) => {
    _log(`[openaiCompat] 偵測到模型未載入，嘗試 POST ${baseUrl}/api/v1/models/load model=${model}`);
    httpLoadModel(baseUrl, model).then((r) => {
      if (r.ok) { _log(`[openaiCompat] /api/v1/models/load 成功`); resolve(r); return; }
      // Bug B fix：只有錯誤符合 NO_MODEL_LOADED_RE（模型確實未載入）才需要 fallback 到本機 lms CLI。
      // 404/405/路由不存在等情況代表此端點根本不支援 LM Studio 的 /api/v1/models/load，
      // 並非模型不可用 → 跳過 preflight（回 ok:true），避免 AgentExecutor 誤判「模型不可用」而中止整個 agent。
      if (!NO_MODEL_LOADED_RE.test(r.reason ?? '')) {
        _log(`[openaiCompat] /api/v1/models/load 失敗但非「模型未載入」錯誤（${r.reason}）；視為端點不支援 load API，跳過 preflight`);
        resolve({ ok: true });
        return;
      }
      _log(`[openaiCompat] /api/v1/models/load 失敗: ${r.reason}，改嘗試本機 lms CLI`);
      cp.execFile('lms', ['load', model, '--yes'], { timeout: 90000, windowsHide: true, shell: process.platform === 'win32' }, (err, stdout, stderr) => {
        if (err) {
          const reason = `REST: ${r.reason}; CLI: ${err.message}${stderr ? ' ' + stderr.trim().slice(0, 150) : ''}`;
          _log(`[openaiCompat] lms load 也失敗: ${reason}`);
          resolve({ ok: false, reason });
          return;
        }
        _log(`[openaiCompat] lms load 完成: ${stdout.trim().slice(0, 200)}`);
        resolve({ ok: true });
      });
    });
  });
}

// ── OpenAI-compatible streaming ───────────────────────────────────────────────

export function openaiCompatChatCallStream(
  baseUrl: string, model: string, messages: ChatMessage[], tools: unknown[],
  onTextChunk?: (chunk: string) => void,
  onStats?: (tokens: number, tps: number, usage?: { input: number; output: number }) => void,
  onThinkChunk?: (chunk: string) => void,
  signal?: AbortSignal
): Promise<ChatMessage> {
  _log(`[openaiCompat] call url=${baseUrl} model=${model} msgs=${messages.length} tools=${tools.length}`);
  return new Promise((resolve, reject) => {
    try {
      const url = new URL('/v1/chat/completions', baseUrl);
      const oaiMessages = messages.map(m => {
        if (m.role === 'tool') return { role: 'tool' as const, content: m.content ?? '', tool_call_id: m.tool_call_id ?? '' };
        if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
          return {
            role: 'assistant' as const, content: m.content ?? null,
            tool_calls: m.tool_calls.map(tc => ({
              id: tc.id ?? tc.function.name, type: 'function' as const,
              function: { name: tc.function.name, arguments: typeof tc.function.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function.arguments) },
            })),
          };
        }
        return { role: m.role as 'system' | 'user' | 'assistant', content: m.content ?? '' };
      });
      const protocol = url.protocol === 'https:' ? https : http;
      let triedWithoutTools = false;
      let triedSelfHeal = false;

      const sendRequest = (includeTools: boolean) => {
        const oaiTools = includeTools && tools.length > 0 ? tools : undefined;
        const bodyObj: Record<string, unknown> = { model, messages: oaiMessages, stream: true };
        if (oaiTools) { bodyObj.tools = oaiTools; }
        const body = JSON.stringify(bodyObj);
        const options: http.RequestOptions = {
          hostname: url.hostname,
          port: url.port ? parseInt(url.port, 10) : (url.protocol === 'https:' ? 443 : 80),
          path: url.pathname, method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Accept': 'text/event-stream' },
        };
        const _oaiKey = vscode.workspace.getConfiguration('amiAiClaw').get<string>('openaiCompatApiKey', '');
        if (_oaiKey) { (options.headers as Record<string, string>)['Authorization'] = 'Bearer ' + _oaiKey; }

        let lineBuffer = '';
        let accContent = '';
        let wasTruncated = false;
        const toolCallBuilders: Map<number, { id: string; name: string; args: string }> = new Map();
        let promptTokens = 0; let completionTokens = 0; const startMs = Date.now();
        let _thinkState: 0 | 1 | 2 = 0;
        let _tagBuf = '';
        const _dispatch = (raw: string) => {
          let s = _tagBuf + raw; _tagBuf = '';
          while (s.length > 0) {
            if (_thinkState === 0) {
              const openIdx = s.indexOf('<think>');
              if (openIdx === -1) {
                let cut = s.length;
                for (let p = Math.min(s.length, 6); p >= 1; p--) { if ('<think>'.startsWith(s.slice(s.length - p))) { cut = s.length - p; _tagBuf = s.slice(cut); break; } }
                if (cut > 0 && onTextChunk) onTextChunk(s.slice(0, cut)); s = '';
              } else {
                if (openIdx > 0 && onTextChunk) onTextChunk(s.slice(0, openIdx));
                s = s.slice(openIdx + 7); _thinkState = 1;
              }
            } else if (_thinkState === 1) {
              const closeIdx = s.indexOf('</think>');
              if (closeIdx === -1) {
                let cut = s.length;
                for (let p = Math.min(s.length, 7); p >= 1; p--) { if ('</think>'.startsWith(s.slice(s.length - p))) { cut = s.length - p; _tagBuf = s.slice(cut); break; } }
                if (cut > 0 && onThinkChunk) onThinkChunk(s.slice(0, cut)); s = '';
              } else {
                if (closeIdx > 0 && onThinkChunk) onThinkChunk(s.slice(0, closeIdx));
                s = s.slice(closeIdx + 8); _thinkState = 2;
              }
            } else { if (onTextChunk) onTextChunk(s); s = ''; }
          }
        };

        const req = protocol.request(options, (res) => {
          if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
            let errBody = '';
            res.setEncoding('utf8');
            res.on('data', (d: string) => { errBody += d; });
            res.on('end', () => {
              let apiMessage = 'HTTP ' + res.statusCode;
              try { const j = JSON.parse(errBody); apiMessage = j.error?.message ?? apiMessage; } catch { /* ignore */ }
              const isAutoToolChoiceError = apiMessage.includes('"auto" tool choice requires') || apiMessage.includes('--enable-auto-tool-choice');
              if (includeTools && !triedWithoutTools && isAutoToolChoiceError) { triedWithoutTools = true; sendRequest(false); return; }
              if (!triedSelfHeal && NO_MODEL_LOADED_RE.test(apiMessage)) {
                triedSelfHeal = true;
                selfHealLoadModel(baseUrl, model).then(({ ok, reason }) => {
                  if (ok) { sendRequest(includeTools); return; }
                  reject(new Error('OpenAI API 錯誤：' + apiMessage + '（自動執行 lms load 失敗：' + (reason ?? '未知原因') + '）'));
                });
                return;
              }
              if (apiMessage.startsWith('HTTP ')) { reject(new Error('OpenAI API HTTP ' + res.statusCode + ': ' + errBody.slice(0, 200))); return; }
              reject(new Error('OpenAI API 錯誤：' + apiMessage));
            });
            return;
          }
          res.setEncoding('utf8');
          _log(`[openaiCompat] HTTP ${res.statusCode} headers=${JSON.stringify(res.headers).slice(0, 200)}`);
          let _firstChunk = true;
          let _sseEvent = '';
          let _sseError = '';
          res.on('data', (data: string) => {
            lineBuffer += data;
            const lines = lineBuffer.split('\n');
            lineBuffer = lines.pop() ?? '';
            for (const line of lines) {
              const t = line.trim();
              if (!t) { _sseEvent = ''; continue; }
              if (t.startsWith('event:')) { _sseEvent = t.slice(6).trim(); continue; }
              if (!t.startsWith('data:')) continue;
              const payload = t.slice(5).trim();
              if (payload === '[DONE]') continue;
              if (_sseEvent === 'error') {
                try { const errObj = JSON.parse(payload); _sseError = errObj?.error?.message ?? payload.slice(0, 300); } catch { _sseError = payload.slice(0, 300); }
                continue;
              }
              try {
                const chunk = JSON.parse(payload) as {
                  choices?: Array<{ delta?: { content?: string | null; reasoning_content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> }; finish_reason?: string }>;
                  usage?: { prompt_tokens?: number; completion_tokens?: number };
                };
                if (chunk.choices?.[0]?.finish_reason === 'length') wasTruncated = true;
                // 串流中途的 {"error": ...} 資料行（沒有 `event: error` 標頭）：先前被當成空 chunk 丟掉，最後以空內容「成功」收場
                const midErr = (chunk as { error?: unknown }).error;
                if (midErr) {
                  _sseError = typeof midErr === 'string' ? midErr : ((midErr as { message?: string }).message ?? JSON.stringify(midErr).slice(0, 300));
                  continue;
                }
                const delta = chunk.choices?.[0]?.delta;
                if (delta?.reasoning_content) {
                  if (_firstChunk) { _log(`[openaiCompat] first reasoning_content chunk: ${JSON.stringify(delta.reasoning_content.slice(0, 40))}`); _firstChunk = false; }
                  if (onThinkChunk) onThinkChunk(delta.reasoning_content);
                }
                if (delta?.content) {
                  if (_firstChunk) { _log(`[openaiCompat] first content chunk: ${JSON.stringify(delta.content.slice(0, 40))}`); _firstChunk = false; }
                  accContent += delta.content; _dispatch(delta.content);
                }
                if (delta?.tool_calls) {
                  for (const tc of delta.tool_calls) {
                    if (!toolCallBuilders.has(tc.index)) { toolCallBuilders.set(tc.index, { id: tc.id ?? '', name: '', args: '' }); }
                    const b = toolCallBuilders.get(tc.index)!;
                    if (tc.id) b.id = tc.id;
                    if (tc.function?.name) b.name += tc.function.name;
                    if (tc.function?.arguments) b.args += tc.function.arguments;
                  }
                }
                if (chunk.usage) { promptTokens = chunk.usage.prompt_tokens ?? 0; completionTokens = chunk.usage.completion_tokens ?? 0; }
              } catch { /* partial */ }
            }
          });
          res.on('end', () => {
            _log(`[openaiCompat] end: accContent.length=${accContent.length} toolCalls=${toolCallBuilders.size} sseError=${!!_sseError}`);
            if (_sseError) {
              const isCtxOverflow = /exceeds.*context|context.*size|context.*length/i.test(_sseError);
              if (includeTools && !triedWithoutTools && isCtxOverflow) { _log(`[openaiCompat] context overflow with tools, retrying without tools`); triedWithoutTools = true; sendRequest(false); return; }
              if (!triedSelfHeal && NO_MODEL_LOADED_RE.test(_sseError)) {
                triedSelfHeal = true;
                selfHealLoadModel(baseUrl, model).then(({ ok, reason }) => {
                  if (ok) { sendRequest(includeTools); return; }
                  reject(new Error('OpenAI API 錯誤：' + _sseError + '（自動執行 lms load 失敗：' + (reason ?? '未知原因') + '）'));
                });
                return;
              }
              reject(new Error('OpenAI API 錯誤：' + _sseError)); return;
            }
            // 串流結束時，仍留在 tag 緩衝區的殘餘文字（例如結尾恰為 `<thi`）要吐出，否則最後幾個字元會遺失
            if (_tagBuf) {
              if (_thinkState === 1) { if (onThinkChunk) onThinkChunk(_tagBuf); } else if (onTextChunk) { onTextChunk(_tagBuf); }
              _tagBuf = '';
            }
            if (onStats && completionTokens > 0) {
              const elapsed = (Date.now() - startMs) / 1000;
              onStats(promptTokens + completionTokens, elapsed > 0 ? completionTokens / elapsed : 0, { input: promptTokens, output: completionTokens });
            }
            if (toolCallBuilders.size > 0) {
              const tool_calls = Array.from(toolCallBuilders.entries()).sort(([a], [b]) => a - b).map(([, b]) => ({
                id: b.id || b.name,
                // 參數 JSON 被截斷 / 損壞時保留原始字串，讓呼叫端能回報錯誤；先前一律變成 {}，工具會用空參數被執行
                function: { name: b.name, arguments: (() => { if (!b.args) { return {} as Record<string, unknown>; } try { return JSON.parse(b.args) as Record<string, unknown>; } catch { return b.args; } })() },
              }));
              resolve({ role: 'assistant', content: accContent || null, tool_calls });
            } else {
              resolve({ role: 'assistant', content: accContent || null, truncated: wasTruncated || undefined });
            }
          });
          res.on('error', (e: Error) => reject(e));
          // 連線中途被切斷：'end' 不會觸發，promise 會永遠 pending
          res.on('close', () => { if (!res.complete) reject(new Error('OpenAI-compatible 連線中斷（回應未完成）')); });
        });
        req.on('error', (e: Error) => reject(new Error(`無法連線到 OpenAI-compatible server (${baseUrl})：${e.message}`)));
        req.setTimeout(1200000, () => { req.destroy(new Error('OpenAI-compatible 呼叫逾時 (1200s)')); });
        attachAbort(req, signal);
        req.write(body); req.end();
      };
      sendRequest(true);
    } catch (e) { reject(e); }
  });
}

export function fetchOpenAiCompatModels(baseUrl: string, apiKey: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    try {
      const url = new URL('/v1/models', baseUrl);
      const protocol = url.protocol === 'https:' ? https : http;
      const headers: Record<string, string> = { 'Accept': 'application/json' };
      if (apiKey) { headers['Authorization'] = 'Bearer ' + apiKey; }
      const req = protocol.request({ hostname: url.hostname, port: url.port ? parseInt(url.port, 10) : (url.protocol === 'https:' ? 443 : 80), path: url.pathname, method: 'GET', headers }, (res) => {
        let data = '';
        res.on('data', (c: Buffer) => { data += c; });
        res.on('end', () => {
          if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
          try {
            const json = JSON.parse(data);
            const EMBED_PATTERN = /embed|rerank|classifier|clip|stable-?diffusion/i;
            const ids = (json.data ?? []).map((m: { id?: string }) => m.id)
              .filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0 && !EMBED_PATTERN.test(id))
              .map((id: string) => `openai::${baseUrl.replace(/\/$/, '')}||${id}`).sort();
            resolve(ids);
          } catch { reject(new Error('Invalid JSON')); }
        });
      });
      req.on('error', reject);
      req.setTimeout(8000, () => { req.destroy(new Error('ETIMEDOUT')); });
      req.end();
    } catch (e) { reject(e); }
  });
}

// ── GitHub Copilot LM API ─────────────────────────────────────────────────────

export function getCopilotMultiplier(m: vscode.LanguageModelChat): string {
  const id = m.id.toLowerCase();
  const fam = (m.family || '').toLowerCase();
  if (id === 'auto' || fam === 'auto') return '10% off';
  if (id.includes('opus') || fam.includes('opus')) return '3x';
  if (id.includes('mini') || fam.includes('mini')) return '0x';
  if ((id.startsWith('gpt-4o') && !id.includes('mini')) || fam === 'gpt-4o' || id === 'gpt-4o') return '0x';
  return '1x';
}

export function getCopilotMultiplierById(id: string): string {
  const i = id.toLowerCase();
  if (i === 'auto') return '10% off';
  if (i.includes('opus')) return '3x';
  if (i.includes('mini')) return '0x';
  if (i.startsWith('gpt-4o') && !i.includes('mini')) return '0x';
  return '1x';
}

export interface CopilotModelInfo { id: string; name: string; multiplier: string }

/**
 * 自動偵測目前環境是否安裝／登入 GitHub Copilot 並回傳可用模型清單。
 * Copilot 未安裝、未登入或無授權時 `vscode.lm.selectChatModels` 會拋錯或回傳空陣列，
 * 兩種情況一律視為「不可用」並回傳 `[]`，呼叫端不需自行 try/catch。
 */
export async function discoverCopilotModels(): Promise<CopilotModelInfo[]> {
  try {
    const lms = await vscode.lm.selectChatModels({ vendor: 'copilot' });
    const seen = new Set<string>();
    const out: CopilotModelInfo[] = [];
    for (const m of lms) {
      if (seen.has(m.id)) { continue; }
      seen.add(m.id);
      const name = (m.name || m.family).replace(/\s+\d+x\b|\s+x\d+\b/gi, '').trim();
      out.push({ id: m.id, name, multiplier: getCopilotMultiplier(m) });
    }
    return out;
  } catch {
    return [];
  }
}

export async function copilotStreamText(
  modelId: string,
  messages: vscode.LanguageModelChatMessage[],
  onChunk: (c: string) => void,
  token: vscode.CancellationToken
): Promise<string> {
  const lms = await vscode.lm.selectChatModels({ id: modelId });
  const lm = lms[0];
  if (!lm) { throw new Error(`Copilot 找不到模型: ${modelId}`); }
  const response = await lm.sendRequest(messages, {}, token);
  let full = '';
  for await (const chunk of response.text) { full += chunk; onChunk(chunk); }
  return full;
}

export async function copilotChatCallWithCts(
  modelId: string, messages: ChatMessage[], tools: unknown[], signal?: AbortSignal
): Promise<ChatMessage> {
  const lms = await vscode.lm.selectChatModels({ id: modelId });
  const lm = lms[0];
  if (!lm) { throw new Error(`Copilot 找不到模型: ${modelId}`); }

  const sanitized = messages.filter((m, i) => {
    if (m.role !== 'tool') return true;
    let ai = i - 1;
    while (ai >= 0 && messages[ai].role === 'tool') { ai--; }
    return ai >= 0 && messages[ai].role === 'assistant' &&
      (messages[ai].tool_calls ?? []).some(tc => (tc.id ?? tc.function.name) === m.tool_call_id);
  });

  const vmMsgs: vscode.LanguageModelChatMessage[] = [];
  for (const m of sanitized) {
    if (m.role === 'system' || m.role === 'user') {
      vmMsgs.push(vscode.LanguageModelChatMessage.User(m.content ?? ''));
    } else if (m.role === 'assistant') {
      const parts: (vscode.LanguageModelTextPart | vscode.LanguageModelToolCallPart)[] = [];
      if (m.content) { parts.push(new vscode.LanguageModelTextPart(m.content)); }
      for (const tc of m.tool_calls ?? []) {
        // 歷史中的 arguments 若是損壞的 JSON 字串，不能讓整個請求 throw：退回空物件
        let args: Record<string, unknown> = {};
        try { args = (typeof tc.function.arguments === 'string' ? JSON.parse(tc.function.arguments) : tc.function.arguments) as Record<string, unknown>; } catch { /* keep {} */ }
        parts.push(new vscode.LanguageModelToolCallPart(tc.id ?? tc.function.name, tc.function.name, args));
      }
      if (parts.length === 0) { parts.push(new vscode.LanguageModelTextPart('')); }
      vmMsgs.push(parts.length === 1 && parts[0] instanceof vscode.LanguageModelTextPart
        ? vscode.LanguageModelChatMessage.Assistant(parts[0].value)
        : vscode.LanguageModelChatMessage.Assistant(parts));
    } else if (m.role === 'tool') {
      vmMsgs.push(vscode.LanguageModelChatMessage.User([
        new vscode.LanguageModelToolResultPart(m.tool_call_id ?? '', [new vscode.LanguageModelTextPart(m.content ?? '')])
      ]));
    }
  }

  type OllamaTool = { function: { name: string; description: string; parameters: object } };
  const vmTools = (tools as OllamaTool[]).map(t => ({ name: t.function.name, description: t.function.description, inputSchema: t.function.parameters }));
  const cts = new vscode.CancellationTokenSource();
  // Stop 按鈕：先前 cts 是區域變數且從未 cancel，Copilot 請求無法中止
  const onAbort = () => cts.cancel();
  if (signal) { if (signal.aborted) { cts.cancel(); } else { signal.addEventListener('abort', onAbort, { once: true }); } }
  try {
    const response = await lm.sendRequest(vmMsgs, { tools: vmTools }, cts.token);
    let text = '';
    const toolCalls: NonNullable<ChatMessage['tool_calls']> = [];
    for await (const part of response.stream) {
      if (part instanceof vscode.LanguageModelTextPart) { text += part.value; }
      else if (part instanceof vscode.LanguageModelToolCallPart) {
        let input: Record<string, unknown> = {};
        try { input = (typeof part.input === 'object' && part.input !== null ? part.input : JSON.parse(String(part.input))) as Record<string, unknown>; } catch { /* 無法解析的參數以空物件交給工具驗證處理 */ }
        toolCalls.push({ id: part.callId, function: { name: part.name, arguments: input } });
      }
    }
    return { role: 'assistant', content: text || null, ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}) };
  } finally { signal?.removeEventListener('abort', onAbort); cts.dispose(); }
}
