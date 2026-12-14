// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.

import * as vscode from 'vscode';
import * as path from 'path';
import type { IToolProvider, ToolExecutionContext } from './IToolProvider';
import { tokenizeQuery } from '../../memdir/findRelevantMemories';

const TOOLS = new Set(['search_workspace', 'search_regex', 'agentic_file_search']);

const SKIP_BINARY = new Set(['.png','.jpg','.jpeg','.gif','.ico','.svg','.woff','.woff2','.ttf','.eot','.vsix','.zip','.tar','.gz','.exe','.dll','.pdf','.db','.sqlite','.lock','.wasm']);

/** 單次搜尋的時間預算：大型工作區 / 病態 regex 不能把 extension host 卡住 */
const SEARCH_BUDGET_MS = 20_000;
/** 超過此大小的檔案不讀（log / 資料檔） */
const MAX_SEARCH_FILE_BYTES = 1024 * 1024;
/** 單行長度上限：極長的行（minified / base64）既沒有搜尋價值，也是 ReDoS 的主要放大器 */
const MAX_LINE_CHARS = 4000;

/**
 * 粗略偵測「巢狀量詞」這類容易災難性回溯的 pattern，例如 (a+)+、(.*)*、(a|aa)+。
 * JS 的 RegExp 無法中斷，一旦進入指數回溯整個 extension host 就卡死，只能事前拒絕。
 */
export function looksCatastrophic(pattern: string): boolean {
  return /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/.test(pattern)   // (a+)+  (.*)*  (\w+\s*)+
    || /\(([^()|\\]+)\|\1\)[+*]/.test(pattern);                         // (a|a)+
}

export class SearchProvider implements IToolProvider {
  readonly tools: ReadonlySet<string> = TOOLS;

  execute(name: string, args: Record<string, unknown>, _ctx: ToolExecutionContext): Promise<string> {
    switch (name) {
      case 'search_workspace':    return this._searchWorkspace(args);
      case 'search_regex':        return this._searchRegex(args);
      case 'agentic_file_search': return this._agenticSearch(args);
      default: return Promise.resolve(`SearchProvider: unknown tool "${name}"`);
    }
  }

  private async _searchWorkspace(args: Record<string, unknown>): Promise<string> {
    const query = ((args.query as string) ?? '').toLowerCase();
    if (!query) return '請提供搜尋關鍵字';
    const FIND_LIMIT = 3000;
    const allUris = await vscode.workspace.findFiles('**/*', '{**/node_modules/**,**/.git/**,**/out/**,**/dist/**}', FIND_LIMIT);
    const deadline = Date.now() + SEARCH_BUDGET_MS;
    let incomplete = allUris.length >= FIND_LIMIT;
    const fileMatches = allUris.map(u => u.fsPath).filter(p => path.basename(p).toLowerCase().includes(query));
    const contentMatches: string[] = [];
    for (const uri of allUris) {
      if (contentMatches.length >= 40) break;
      if (Date.now() > deadline) { incomplete = true; break; }
      try {
        if (SKIP_BINARY.has(path.extname(uri.fsPath).toLowerCase())) continue;
        if ((await vscode.workspace.fs.stat(uri)).size > MAX_SEARCH_FILE_BYTES) continue;
        const bytes = await vscode.workspace.fs.readFile(uri);
        const lines = Buffer.from(bytes).toString('utf8').split('\n');
        for (let li = 0; li < lines.length && contentMatches.length < 40; li++) {
          if (lines[li].toLowerCase().includes(query)) {
            contentMatches.push(`${uri.fsPath}:${li + 1}: ${lines[li].trim().slice(0, 120)}`);
          }
        }
      } catch { /* skip binary */ }
    }
    const parts: string[] = [];
    if (fileMatches.length > 0)   parts.push(`=== 檔案名稱匹配 (${fileMatches.length}) ===\n${fileMatches.slice(0, 30).join('\n')}`);
    if (contentMatches.length > 0) parts.push(`=== 程式碼內容匹配 (${contentMatches.length}) ===\n${contentMatches.join('\n')}`);
    const note = incomplete ? '\n\n⚠️ 搜尋範圍過大或逾時，結果可能不完整（可縮小範圍或改用 search_regex 的 include 參數）。' : '';
    return (parts.length > 0 ? parts.join('\n\n') : `找不到符合 "${args.query}" 的結果`) + note;
  }

  private async _searchRegex(args: Record<string, unknown>): Promise<string> {
    const pattern = (args.pattern as string || '').trim();
    if (!pattern) return '請提供 pattern 參數';
    const reFlags = ((args.flags as string) || 'i').replace(/[^imu]/g, '');
    let regex: RegExp;
    try { regex = new RegExp(pattern, reFlags); } catch (e) { return `無效的正規表達式: ${e}`; }
    if (looksCatastrophic(pattern)) {
      return '❌ 此正規表達式含巢狀量詞（例如 (a+)+），可能造成災難性回溯而卡死編輯器，已拒絕。請簡化 pattern，或改用 search_workspace 做純文字搜尋。';
    }
    const RX_LIMIT = 3000;
    const allUris = await vscode.workspace.findFiles(
      (args.include as string) || '**/*',
      '{**/node_modules/**,**/.git/**,**/out/**,**/dist/**}', RX_LIMIT);
    const rxDeadline = Date.now() + SEARCH_BUDGET_MS;
    let rxIncomplete = allUris.length >= RX_LIMIT;
    const matches: string[] = [];
    for (const uri of allUris) {
      if (matches.length >= 100) break;
      if (Date.now() > rxDeadline) { rxIncomplete = true; break; }
      try {
        if (['.png','.jpg','.jpeg','.ico','.vsix','.zip','.exe','.dll','.pdf','.wasm'].includes(path.extname(uri.fsPath).toLowerCase())) continue;
        if ((await vscode.workspace.fs.stat(uri)).size > MAX_SEARCH_FILE_BYTES) continue;
        const lines = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8').split('\n');
        for (let li = 0; li < lines.length && matches.length < 100; li++) {
          if (regex.exec(lines[li].length > MAX_LINE_CHARS ? lines[li].slice(0, MAX_LINE_CHARS) : lines[li]) !== null) matches.push(`${uri.fsPath}:${li + 1}: ${lines[li].trim().slice(0, 120)}`);
        }
      } catch { /* skip binary */ }
    }
    const rxNote = rxIncomplete ? '\n\n⚠️ 搜尋範圍過大或逾時，結果可能不完整（請以 include 參數縮小範圍）。' : '';
    return (matches.length > 0
      ? `=== RegExp /${pattern}/${reFlags} 匹配 (${matches.length}) ===\n${matches.join('\n')}`
      : `找不到符合 /${pattern}/${reFlags} 的結果`) + rxNote;
  }

  private async _agenticSearch(args: Record<string, unknown>): Promise<string> {
    const afQuery = ((args.query as string) ?? '').trim();
    if (!afQuery) return '請提供 query 參數';
    const wsRoot   = (vscode.workspace.workspaceFolders ?? [])[0]?.uri.fsPath ?? '';
    const afTopK   = Math.min(Math.max(Number(args.top_k) || 10, 1), 30);
    const stopWords = new Set(['的','在','裡','中','使用','處理','負責','找出','哪個','檔案','函式','類別','實作','實現','相關','所有','一個','如何','為何','what','which','file','for','the','and','or','that','with','from','this','how','where','when']);
    // 用 Unicode 感知的分詞（CJK 二字組）：先前只用空白切詞，中文自然語言查詢整句變成「一個詞」，永遠 0 命中
    const keywords  = tokenizeQuery(afQuery.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-./]/g, ' ')).filter(w => !stopWords.has(w));
    const declRe    = /^\s*(?:export\s+)?(?:(?:async\s+)?function\*?\s+([\w$]+)|class\s+([\w$]+)|interface\s+([\w$]+)|type\s+([\w$]+)\s*(?:<[^>]*>)?\s*=|(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>|def\s+([\w_]+)|func\s+([\w_]+)\s*\(|public\s+(?:static\s+)?\S+\s+([\w_]+)\s*\(|EFIAPI\s+([\w_]+)\s*\(|^\[([A-Za-z][\w.]+)\])/;
    const allUris   = await vscode.workspace.findFiles(
      (args.include as string) || '**/*.{ts,js,tsx,jsx,py,cs,java,go,rs,cpp,c,h,inf,dec,dsc,fdf,uni,nasm,asm,asl,vue,svelte}',
      '{**/node_modules/**,**/.git/**,**/out/**,**/dist/**,**/build/**}', 4000);
    const agDeadline = Date.now() + SEARCH_BUDGET_MS;
    let agIncomplete = allUris.length >= 4000;
    const scores: { rel: string; score: number; decls: string[] }[] = [];
    for (const uri of allUris) {
      if (Date.now() > agDeadline) { agIncomplete = true; break; }
      if (SKIP_BINARY.has(path.extname(uri.fsPath).toLowerCase())) continue;
      const rel = path.relative(wsRoot, uri.fsPath).replace(/\\/g, '/');
      let score = keywords.reduce((s, kw) => s + (rel.toLowerCase().includes(kw) ? 3 : 0), 0);
      const decls: string[] = [];
      try {
        const text  = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8').slice(0, 60000);
        const lines = text.split('\n');
        for (let li = 0; li < lines.length; li++) {
          const m = declRe.exec(lines[li]);
          if (m) { const d = m.slice(1).find(Boolean) ?? ''; if (d) decls.push(`L${li+1} ${d}`); }
        }
        const cl = text.toLowerCase();
        score += keywords.reduce((s, kw) => s + Math.min((cl.match(new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length, 5), 0);
        score += decls.reduce((s, d) => s + keywords.reduce((ss, kw) => ss + (d.toLowerCase().includes(kw) ? 4 : 0), 0), 0);
      } catch { /* skip binary */ }
      if (score > 0 || decls.length > 0) scores.push({ rel, score, decls });
    }
    scores.sort((a, b) => b.score - a.score);
    const top = scores.slice(0, afTopK);
    if (top.length === 0) return `找不到與「${afQuery}」相關的檔案`;
    return `${agIncomplete ? '⚠️ 搜尋逾時或檔案過多，結果可能不完整\n' : ''}=== 語意搜尋「${afQuery}」結果 (前 ${top.length}/${scores.length} 個相關檔案) ===\n${top.map((f, i) => `${i+1}. ${f.rel} (相關度:${f.score})${f.decls.length > 0 ? `\n  宣告: ${f.decls.slice(0, 20).join(', ')}${f.decls.length > 20 ? ` …(+${f.decls.length-20})` : ''}` : ''}`).join('\n')}`;
  }
}
