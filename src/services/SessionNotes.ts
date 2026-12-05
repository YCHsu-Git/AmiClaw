/**
 * SessionNotes — 移植自 claude-code SessionMemory。
 *
 * 在 Agent 執行期間維護一份 markdown 筆記（session-notes.md），
 * 每 N 次工具呼叫自動更新一次，並於下次 Agent 啟動時注入 system prompt，
 * 解決「任務做到一半忘記自己去哪了」的問題。
 *
 * 設計原則：
 *   - 不需要 subagent — 直接從 CarryoverState 序列化，零額外 API 呼叫
 *   - 工作區範圍：存於 <workspace>/.amiclaw/memory/session-notes.md
 *   - 無工作區時 fallback 至 ~/.amiclaw/global/memory/session-notes.md
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import type { CarryoverState } from '../chat/AgentCarryover';

// ─────────────────────────────────────────────
// 路徑解析
// ─────────────────────────────────────────────

/**
 * 筆記檔路徑：
 * - 根目錄固定用第一個 workspace folder（不再依「目前聚焦的編輯器」切換：multi-root 下聚焦不同檔案會讀寫到不同資料夾，
 *   使筆記時有時無）。
 * - 以 session 分檔：不同對話各自一份，新對話不會被上一個任務的筆記誤導。'default' session 維持舊檔名以相容既有資料。
 */
function getSessionNotesPath(sessionId?: string): string {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const root = folders.length > 0 ? folders[0].uri.fsPath : undefined;
  const safeId = (sessionId ?? '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const fileName = safeId && safeId !== 'default' ? `session-notes-${safeId}.md` : 'session-notes.md';

  if (root) return path.join(root, '.amiclaw', 'memory', fileName);

  // fallback to ~/.amiclaw/global/memory/
  const homeDir = process.env['HOME'] || process.env['USERPROFILE'] || '.';
  return path.join(homeDir, '.amiclaw', 'global', 'memory', fileName);
}

// ─────────────────────────────────────────────
// I/O
// ─────────────────────────────────────────────

/**
 * 讀取 session-notes.md；檔案不存在時回傳空字串。
 */
export async function loadSessionNotes(sessionId?: string): Promise<string> {
  const p = getSessionNotesPath(sessionId);
  try {
    return await fs.readFile(p, 'utf8');
  } catch {
    return '';
  }
}

/**
 * 寫入 session-notes.md（自動建立父目錄）。
 */
export async function saveSessionNotes(content: string, sessionId?: string): Promise<void> {
  const p = getSessionNotesPath(sessionId);
  try {
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, content, 'utf8');
  } catch (e) {
    // 非致命：不中斷主流程，但要留下紀錄（先前是靜默吞掉，筆記一直沒寫成功也沒人知道）
    console.warn('[SessionNotes] 寫入失敗：', p, e instanceof Error ? e.message : String(e));
  }
}

/**
 * 清除 session-notes.md（新任務開始時呼叫）。
 */
export async function clearSessionNotes(sessionId?: string): Promise<void> {
  await saveSessionNotes('', sessionId);
}

// ─────────────────────────────────────────────
// LLM 背景摘要區段：與結構化筆記共存於同一檔，兩個寫入者互不覆蓋
// ─────────────────────────────────────────────

const LLM_SECTION_HEADER = '## LLM 背景摘要';
const LLM_SECTION_MARK = `\n${LLM_SECTION_HEADER}\n`;

/** 取出筆記中的 LLM 背景摘要區段內容（不含標題）；沒有則回傳空字串 */
export function extractLlmSection(notes: string): string {
  const i = notes.indexOf(LLM_SECTION_MARK);
  return i < 0 ? '' : notes.slice(i + LLM_SECTION_MARK.length).trim();
}

/** 取出「不含 LLM 背景摘要」的結構化筆記部分 */
export function stripLlmSection(notes: string): string {
  const i = notes.indexOf(LLM_SECTION_MARK);
  return (i < 0 ? notes : notes.slice(0, i)).trimEnd();
}

/** 以新的 LLM 摘要取代（或附加）LLM 背景摘要區段，結構化部分原樣保留 */
export function withLlmSection(notes: string, llmText: string): string {
  const base = stripLlmSection(notes) || '# Session Notes';
  return `${base}\n${LLM_SECTION_MARK}${llmText.trim()}\n`;
}

// ─────────────────────────────────────────────
// 從 CarryoverState 序列化筆記
// ─────────────────────────────────────────────

export interface SessionNotesContext {
  carryover: CarryoverState;
  /** 使用者的原始任務描述（第一條 user 訊息） */
  taskDescription: string;
  /** 執行至今的工具呼叫數 */
  toolCallCount: number;
  /** 最近遇到的錯誤（可空） */
  recentErrors?: string[];
}

/**
 * 從 CarryoverState 建立（或更新）session notes 內容。
 *
 * 保留既有的「## Task」與「## Errors」sections（追加而非覆蓋），
 * 其餘 sections 每次全量覆寫。
 */
export function buildSessionNotes(ctx: SessionNotesContext, existing: string): string {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const c = ctx.carryover;

  // ── 解析既有筆記中的 Errors 區段（保留歷史） ──
  const existingErrorsMatch = existing.match(/## Errors & Fixes\n([\s\S]*?)(?=\n## |\n# |$)/);
  // 排除「_（無）_」佔位字串，避免它被當成內容累積
  const existingErrors = existingErrorsMatch ? existingErrorsMatch[1].trim().replace(/^_（無）_$/, '') : '';

  // ── 組裝新 Errors 區段：去重並只保留最近 15 筆（先前無上限且不去重，同一個錯誤每次更新都會再追加一次）──
  const newErrors = (ctx.recentErrors ?? []).map(e => `- ${e.slice(0, 200)}`);
  const errorLines = [...existingErrors.split('\n'), ...newErrors].map(l => l.trim()).filter(Boolean);
  const errorsSection = [...new Set(errorLines)].slice(-15).join('\n');

  // ── Current State：結合目標 + 最近 worklog ──
  const pendingLine = c.taskGoal ? `**當前目標：** ${c.taskGoal}` : '';
  const worklogLines = c.recentWorkLog.slice(-8).map(w => `- ${w}`).join('\n');
  const currentStateLines = [pendingLine, worklogLines ? `\n**最近執行：**\n${worklogLines}` : ''].filter(Boolean).join('\n');

  // ── Key Files ──
  const keyFilesLines = [
    ...c.activeArtifacts.slice(-8).map(f => `- ${f}`),
  ].join('\n');

  // ── Verified Work ──
  const verifiedLines = c.verifiedWork.slice(-10).map(w => `- ${w}`).join('\n');

  const notes = [
    `# Session Notes`,
    `_更新時間：${now}（累計工具呼叫 ${ctx.toolCallCount} 次）_`,
    ``,
    `## Mode`,
    '目前為 **AGENT 執行模式**（非 Ask / 唯讀模式）。恢復任務時請直接呼叫工具執行，不要詢問是否可以動手或宣稱自己在唯讀模式。',
    ``,
    `## Task`,
    ctx.taskDescription ? ctx.taskDescription.slice(0, 400) : '_（未記錄）_',
    ``,
    `## Current State`,
    currentStateLines || '_（尚無記錄）_',
    ``,
    `## Key Files`,
    keyFilesLines || '_（尚無記錄）_',
    ``,
    `## Verified Work`,
    verifiedLines || '_（尚無記錄）_',
    ``,
    `## Errors & Fixes`,
    errorsSection || '_（無）_',
  ].join('\n');

  // 保留既有的 LLM 背景摘要區段（由 AgentExecutor 的背景更新寫入），結構化筆記更新時不可把它洗掉
  const llm = extractLlmSection(existing);
  return llm ? withLlmSection(notes, llm) : notes;
}

// ─────────────────────────────────────────────
// 計數觸發邏輯
// ─────────────────────────────────────────────

/** 每隔幾次工具呼叫自動更新一次筆記（預設 5） */
export const DEFAULT_UPDATE_INTERVAL = 5;

/**
 * 判斷是否應執行本次更新（每 interval 次一次，或強制）。
 */
export function shouldUpdateNotes(toolCallCount: number, interval = DEFAULT_UPDATE_INTERVAL, force = false): boolean {
  if (force) return true;
  return toolCallCount > 0 && toolCallCount % interval === 0;
}
