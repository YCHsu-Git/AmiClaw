import { scanMemoryFiles } from './memoryScan';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';

export interface SelectedMemory { path: string; excerpt: string; mtimeMs: number }

/** 這些檔案不是「主題記憶」：MEMORY.md 已整份注入 LTM 區塊、session-notes 屬於工作階段筆記、RULES.md 另有規則層 */
function isTopicMemoryFile(p: string): boolean {
  const base = path.basename(p).toLowerCase();
  return base !== 'memory.md' && base !== 'rules.md' && !base.startsWith('session-notes');
}

const HAN_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;

/**
 * 把查詢拆成可比對的 token（Unicode 感知）：
 * - 拉丁 / 數字字詞：以非字母數字切開，長度 >= 2
 * - CJK：無空白分詞，改用相鄰二字組（bigram），單字落單時保留單字
 * 舊版只用 /\W+/ 切，中文整句會被當成「非單字」而得到 0 個 token，中文提示永遠比對不到任何記憶。
 */
export function tokenizeQuery(query: string): string[] {
  const q = query.toLowerCase();
  const tokens = new Set<string>();
  for (const m of q.matchAll(HAN_RUN)) {
    const run = m[0];
    if (run.length === 1) { tokens.add(run); continue; }
    for (let i = 0; i < run.length - 1; i++) { tokens.add(run.slice(i, i + 2)); }
  }
  for (const m of q.replace(HAN_RUN, ' ').matchAll(/[\p{L}\p{N}_]+/gu)) {
    if (m[0].length >= 2) { tokens.add(m[0]); }
  }
  return [...tokens].slice(0, 40);
}

/**
 * Very small relevance selector: pick up to `max` topic-memory files whose content matches the query tokens.
 * Recency only breaks ties / adds a small bonus — a file with no content match is never returned
 * (舊版把「3 天內修改過」當成分數，導致完全不相關的新檔案也會被注入)。
 */
export async function findRelevantMemories(query: string, max = 5): Promise<SelectedMemory[]> {
  // amiAiClaw.autoMemoryEnabled = false：不使用檔案型記憶（先前此設定宣告了但完全沒有被讀取）
  if (vscode.workspace.getConfiguration('amiAiClaw').get<boolean>('autoMemoryEnabled', true) === false) return [];
  const headers = (await scanMemoryFiles(200)).filter(h => isTopicMemoryFile(h.path));
  if (!query || headers.length === 0) return [];
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return [];
  const scored: Array<{ h: typeof headers[0]; score: number; raw: string }> = [];
  for (const h of headers) {
    try {
      const raw = await fs.readFile(h.path, 'utf8');
      const text = raw.toLowerCase();
      const name = path.basename(h.path).toLowerCase();
      let hits = 0;
      for (const t of tokens) {
        if (text.includes(t)) hits += 1;
        if (name.includes(t)) hits += 1;   // 檔名 / slug 命中視為額外證據
      }
      if (hits === 0) continue;            // 內容完全沒命中 → 不注入
      let score = hits;
      // recency bonus（僅在已有內容命中時才加）：+3 today → +0 after 3+ days
      const daysSince = (Date.now() - h.mtimeMs) / (1000 * 60 * 60 * 24);
      if (daysSince < 3) score += Math.round(3 - daysSince);
      scored.push({ h, score, raw });
    } catch { /* ignore */ }
  }
  if (scored.length === 0) return [];
  scored.sort((a, b) => b.score - a.score || b.h.mtimeMs - a.h.mtimeMs);
  return scored.slice(0, max).map(s => ({ path: s.h.path, excerpt: s.raw.slice(0, 1000), mtimeMs: s.h.mtimeMs }));
}

export default { findRelevantMemories, tokenizeQuery };
