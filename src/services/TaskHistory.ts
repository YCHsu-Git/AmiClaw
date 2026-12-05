/**
 * TaskHistory — 先前任務紀錄。
 *
 * SessionNotes 只保留「最近一次」任務的進度並會被覆寫；TaskHistory 則為每個完成 / 中止的
 * Agent 任務保留一筆精簡紀錄（任務、結果摘要、關鍵檔案），新聊天開始時注入 system prompt，
 * 並可用 /tasks 檢視，讓模型與使用者都能接續先前做過的事。
 *
 * 儲存位置：<workspace>/.amiclaw/memory/task-history.json（無工作區時 fallback 至全域記憶目錄）。
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import paths from '../memdir/paths';

export type TaskStatus = 'completed' | 'cancelled' | 'error';

export interface TaskRecord {
  id: string;
  /** ISO 時間 */
  ts: string;
  task: string;
  status: TaskStatus;
  summary: string;
  toolCalls: number;
  keyFiles: string[];
  model: string;
}

export const MAX_TASK_RECORDS = 30;
const TASK_TEXT_MAX = 300;
const SUMMARY_MAX = 400;

function historyPath(): string {
  return path.join(paths.getDefaultMemoryDir(), 'task-history.json');
}

export async function loadTaskHistory(): Promise<TaskRecord[]> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(historyPath(), 'utf8'));
    return Array.isArray(parsed) ? (parsed as TaskRecord[]).filter(r => r && typeof r.task === 'string') : [];
  } catch {
    return [];
  }
}

async function saveTaskHistory(records: TaskRecord[]): Promise<void> {
  const p = historyPath();
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, JSON.stringify(records, null, 2), 'utf8');
}

// 讀 → 改 → 寫必須序列化，避免連續任務（佇列）同時結束時互相覆蓋
let _writeChain: Promise<unknown> = Promise.resolve();

export function appendTaskRecord(input: Omit<TaskRecord, 'id' | 'ts'> & { ts?: string }): Promise<void> {
  const run = async (): Promise<void> => {
    try {
      const ts = input.ts ?? new Date().toISOString();
      const record: TaskRecord = {
        ...input,
        id: `${Date.parse(ts) || Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ts,
        task: input.task.replace(/\s+/g, ' ').trim().slice(0, TASK_TEXT_MAX),
        summary: input.summary.replace(/\s+/g, ' ').trim().slice(0, SUMMARY_MAX),
        keyFiles: input.keyFiles.slice(-8),
      };
      const records = await loadTaskHistory();
      records.push(record);
      await saveTaskHistory(records.slice(-MAX_TASK_RECORDS));
    } catch {
      // 非致命：歷史紀錄寫入失敗不影響主流程
    }
  };
  const next = _writeChain.then(run, run);
  _writeChain = next;
  return next;
}

export function clearTaskHistory(): Promise<void> {
  const run = async (): Promise<void> => {
    try { await saveTaskHistory([]); } catch { /* ignore */ }
  };
  const next = _writeChain.then(run, run);
  _writeChain = next;
  return next;
}

const STATUS_ICON: Record<TaskStatus, string> = { completed: '✅', cancelled: '⏹️', error: '❌' };

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 16) : iso.replace('T', ' ').slice(0, 16);
}

/** 供 system prompt 使用：最近 limit 筆，由舊到新，精簡一行一筆。 */
export function formatTaskHistoryForPrompt(records: TaskRecord[], limit = 5): string {
  return records.slice(-limit).map(r => {
    const files = r.keyFiles.length > 0 ? `；關鍵檔案：${r.keyFiles.join(', ')}` : '';
    const result = r.summary ? `；結果：${r.summary.slice(0, 200)}` : '';
    return `- [${fmtTime(r.ts)}] ${STATUS_ICON[r.status]} ${r.task}${result}${files}`;
  }).join('\n');
}

/** 供 /tasks 顯示：最近 limit 筆，由新到舊。 */
export function formatTaskHistoryForDisplay(records: TaskRecord[], limit = 15): string {
  if (records.length === 0) { return '（尚無先前任務紀錄）\nAgent 完成或中止任務後會自動記錄在此。'; }
  const shown = records.slice(-limit).reverse();
  const lines = shown.map((r, i) => {
    const meta = `${fmtTime(r.ts)} · ${r.toolCalls} 次工具呼叫${r.model ? ` · ${r.model}` : ''}`;
    const files = r.keyFiles.length > 0 ? `\n　檔案：${r.keyFiles.join(', ')}` : '';
    const summary = r.summary ? `\n　結果：${r.summary}` : '';
    return `${i + 1}. ${STATUS_ICON[r.status]} **${r.task}**\n　${meta}${summary}${files}`;
  });
  const more = records.length > shown.length ? `\n\n_僅顯示最近 ${shown.length} 筆，共 ${records.length} 筆_` : '';
  return `${lines.join('\n\n')}${more}`;
}
