// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.

import * as vscode from 'vscode';
import { execFile } from 'child_process';
import * as path from 'path';
import type { IToolProvider, ToolExecutionContext } from './IToolProvider';

const TOOLS = new Set(['git_status', 'git_diff', 'git_log', 'git_commit']);

/**
 * 以 argv 方式執行 git（不經 shell），模型提供的 file / message 不會被 shell 解讀。
 * 一律回傳 stdout / stderr 的合併文字，不拋例外。
 */
function runGit(argv: string[], cwd: string, timeout: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise(resolve => {
    execFile('git', argv, { cwd, timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (_err, stdout, stderr) =>
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
  });
}

export class GitProvider implements IToolProvider {
  readonly tools: ReadonlySet<string> = TOOLS;

  execute(name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<string> {
    const wsRoot = (vscode.workspace.workspaceFolders ?? [])[0]?.uri.fsPath ?? process.cwd();
    switch (name) {
      case 'git_status':  return this._status(args, wsRoot);
      case 'git_diff':    return this._diff(args, wsRoot);
      case 'git_log':     return this._log(args, wsRoot);
      case 'git_commit':  return this._commit(args, wsRoot, ctx);
      default: return Promise.resolve(`GitProvider: unknown tool "${name}"`);
    }
  }

  private async _status(args: Record<string, unknown>, wsRoot: string): Promise<string> {
    const cwd = (args.path as string) ? path.resolve(args.path as string) : wsRoot;
    const { stdout, stderr } = await runGit(['status'], cwd, 10000);
    return (stdout || stderr || '（無輸出）').trim().slice(0, 8000);
  }

  private async _diff(args: Record<string, unknown>, wsRoot: string): Promise<string> {
    const argv = ['diff'];
    if (args.staged as boolean) argv.push('--cached');
    const file = ((args.file as string) || '').trim();
    // `--` 之後一律視為路徑，避免 file 被當成 git 選項（如 --output=...）
    if (file) argv.push('--', file);
    const { stdout, stderr } = await runGit(argv, wsRoot, 15000);
    return ((stdout || stderr).trim() || '（無變更）').slice(0, 16000);
  }

  private async _log(args: Record<string, unknown>, wsRoot: string): Promise<string> {
    const n = Number(args.count || 20);
    const count = Number.isFinite(n) ? Math.max(1, Math.min(Math.trunc(n), 100)) : 20;
    const argv = ['log', '--oneline', `-${count}`];
    const file = ((args.file as string) || '').trim();
    if (file) argv.push('--', file);
    const { stdout, stderr } = await runGit(argv, wsRoot, 10000);
    return (stdout || stderr || '（無歷史）').trim().slice(0, 8000);
  }

  private async _commit(
    args: Record<string, unknown>,
    wsRoot: string,
    ctx: ToolExecutionContext,
  ): Promise<string> {
    const msg = ((args.message as string) || '').trim();
    if (!msg) return '請提供 commit message';
    const allowed = await ctx.requestPermission('run', `Git Commit: ${msg}`, 'git_commit');
    if (!allowed) return '使用者已拒絕 git commit 操作';
    const addAll = (args.add_all as boolean) !== false;
    let out = '';
    if (addAll) {
      const add = await runGit(['add', '-A'], wsRoot, 30000);
      out += add.stdout + (add.stderr ? '[stderr]\n' + add.stderr : '');
    }
    const commit = await runGit(['commit', '-m', msg], wsRoot, 30000);
    out += commit.stdout + (commit.stderr ? (commit.stdout ? '\n[stderr]\n' : '[stderr]\n') + commit.stderr : '');
    return (out.trim() || '（無輸出）').slice(0, 4000);
  }
}
