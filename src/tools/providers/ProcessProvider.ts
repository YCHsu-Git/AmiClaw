// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.

import { riskBanner, usesNetwork } from '../CommandRiskScanner';
import * as vscode from 'vscode';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { exec } from 'child_process';
import { runDockerPython, runDockerShell, checkDocker, type DockerRunOpts } from './DockerHelpers';
import { _spawnTask } from './BackgroundProvider';
import { resolveCommandShell } from './ShellResolver';
import type { IToolProvider, ToolExecutionContext } from './IToolProvider';
import { isCommandNotFound } from './cmdUtil';

const TOOLS = new Set(['run_terminal', 'run_command', 'run_python']);

const OUTPUT_PERSIST_THRESHOLD = 16 * 1024; // persist to disk when output exceeds 16 KB

/** When output exceeds threshold, save to .amiclaw/outputs/ and return preview + path. */
function _persistIfLarge(out: string, prefix: string, wsRoot: string): string {
  if (out.length <= OUTPUT_PERSIST_THRESHOLD) return out;
  const dir = path.join(wsRoot, '.amiclaw', 'outputs');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const fname = `${prefix}_${Date.now().toString(36)}.txt`;
    const fpath = path.join(dir, fname);
    fs.writeFileSync(fpath, out, 'utf8');
    const lines = out.split('\n').length;
    return (
      out.slice(0, 4000) +
      `\n\n…[輸出已持久化至磁碟，共 ${out.length} 字元 / ${lines} 行]\n` +
      `路徑: ${fpath}\n` +
      `讀取方式: read_file_smart(path="${fpath}", tail=100) 或指定 start_line/end_line`
    );
  } catch {
    return out.slice(0, 8000) + '\n…（輸出過長已截斷）';
  }
}

export class ProcessProvider implements IToolProvider {
  readonly tools: ReadonlySet<string> = TOOLS;

  execute(name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<string> {
    const wsRoot = (vscode.workspace.workspaceFolders ?? [])[0]?.uri.fsPath ?? process.cwd();
    const cwd    = (args.cwd as string)
      ? (path.isAbsolute(args.cwd as string) ? (args.cwd as string) : path.join(wsRoot, args.cwd as string))
      : wsRoot;
    switch (name) {
      case 'run_terminal': return this._terminal(args, cwd, ctx);
      case 'run_command':  return this._command(args, cwd, ctx);
      case 'run_python':   return this._python(args, wsRoot, ctx);
      default: return Promise.resolve(`ProcessProvider: unknown tool "${name}"`);
    }
  }

  /** 沙盒嚴謹度以詢問決定：預設無網路、不掛載；需要時才詢問使用者放行。 */
  private async _docker(ctx: ToolExecutionContext, text: string, run: (o: DockerRunOpts) => Promise<string>): Promise<string> {
    const err = await checkDocker();
    if (err) { return `沙盒無法啟動（${err}）。為安全起見不會改在本機執行；請啟動 Docker 或關閉 sandboxUseDocker。`; }
    const o: DockerRunOpts = { network: 'none' };
    if (usesNetwork(text)) {
      const ok = await ctx.requestPermission('run', riskBanner(text) + '沙盒預設無網路。此指令似乎需要連網，是否允許沙盒連線到網際網路？（拒絕則以無網路執行）', 'sandbox_network');
      if (ok) { o.network = 'bridge'; }
    }
    const root = (vscode.workspace.workspaceFolders ?? [])[0]?.uri.fsPath;
    if (root) {
      const rw = await ctx.requestPermission('run', `沙盒預設看不到您的專案檔案。是否掛載工作區 ${root} 到沙盒？（拒絕則完全隔離；允許後沙盒內可讀寫此資料夾）`, 'sandbox_mount');
      if (rw) { o.mountDir = root; }
    }
    return run(o);
  }

  private async _terminal(args: Record<string, unknown>, cwd: string, ctx: ToolExecutionContext): Promise<string> {
    const cmd = args.command as string;
    const allowed = await ctx.requestPermission('run', riskBanner(cmd) + `終端機執行: ${cmd}`, 'run_terminal');
    if (!allowed) return '使用者已拒絕執行操作';
    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    if (cfg.get<boolean>('sandboxUseDocker', false)) {
      return this._docker(ctx, cmd, o => runDockerShell(cmd, cfg.get<string>('sandboxDockerImage', 'ubuntu:24.04'), 125000, o));
    }
    const termWsRoot = (vscode.workspace.workspaceFolders ?? [])[0]?.uri.fsPath ?? process.cwd();
    const shell = resolveCommandShell(cmd);
    // 只執行一次：不再 terminal.sendText(cmd)（先前 sendText 與 exec 各跑一次，指令會被執行兩遍）
    return new Promise<string>(resolve => {
      exec(cmd, { cwd, timeout: 120_000, shell: shell.execShell as unknown as string, maxBuffer: 4 * 1024 * 1024 }, (_err, stdout, stderr) => {
        const out = (stdout || '') + (stderr ? `\n[stderr]\n${stderr}` : '');
        resolve(_persistIfLarge(out.trim() || '(無輸出)', 'terminal', termWsRoot));
      });
    });
  }

  private async _command(args: Record<string, unknown>, cwd: string, ctx: ToolExecutionContext): Promise<string> {
    const cmd = args.command as string;
    const allowed = await ctx.requestPermission('run', riskBanner(cmd) + `執行指令: ${cmd}`, 'run_command');
    if (!allowed) return '使用者已拒絕執行操作';
    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    if (cfg.get<boolean>('sandboxUseDocker', false)) {
      return this._docker(ctx, cmd, o => runDockerShell(cmd, cfg.get<string>('sandboxDockerImage', 'ubuntu:24.04'), 35000, o));
    }
    const wsRoot = (vscode.workspace.workspaceFolders ?? [])[0]?.uri.fsPath ?? process.cwd();
    return new Promise<string>(resolve => {
      const shell = resolveCommandShell(cmd);
      exec(cmd, { cwd, timeout: 30000, shell: shell.execShell as unknown as string, maxBuffer: 4 * 1024 * 1024 }, (_err, stdout, stderr) => {
        // When exec times out (killed=true) auto-background instead of returning truncated output
        if (_err?.killed) {
          // 先前這裡會把「同一個指令」再用背景任務重跑一次：已被終止的那一次若有副作用（寫檔 / 安裝 / git 操作），就會被執行兩遍。
          // 改為明確告知：此次已被終止，長時間指令請從一開始就用 run_in_background。
          const partial = ((stdout || '') + (stderr ? `\n[stderr]\n${stderr}` : '')).trim().slice(0, 2000);
          resolve(`⏱️ 命令執行超過 30 秒，已被終止（不會自動重跑，以免副作用被重複執行）。若是長時間指令，請改用 run_in_background 並以 bg_task_wait / bg_task_status 追蹤。${partial ? `\n\n[已取得的部分輸出]\n${partial}` : ''}`);
          return;
        }
        const out = (stdout || '') + (stderr ? `\n[stderr]\n${stderr}` : '');
        resolve(_persistIfLarge(out.trim() || '(無輸出)', 'cmd', wsRoot));
      });
    });
  }

  private async _python(args: Record<string, unknown>, wsRoot: string, ctx: ToolExecutionContext): Promise<string> {
    const pyCode = (args.code as string || '').trim();
    if (!pyCode) return '請提供 code 參數';
    const cfg = vscode.workspace.getConfiguration('amiAiClaw');
    if (cfg.get<boolean>('sandboxUseDocker', false)) {
      const img = cfg.get<string>('sandboxDockerImage', 'ubuntu:24.04');
      return this._docker(ctx, pyCode, o => runDockerPython(pyCode, img.includes('python') ? img : 'python:3.12-slim', 35000, o));
    }
    // 本機 Python 等同任意程式執行（subprocess / socket / 檔案），不能靠 regex 猜測是否「具破壞性」：一律需要核准，
    // 且核准視窗顯示實際程式碼而非模型自述的 description
    const preview = pyCode.length > 600 ? pyCode.slice(0, 600) + '\n…（已截斷）' : pyCode;
    const allowed = await ctx.requestPermission('run', riskBanner(pyCode) + `執行 Python:\n${preview}`, 'run_python');
    if (!allowed) return '使用者已拒絕執行操作';
    const tmpFile = path.join(os.tmpdir(), `ami_ai_claw_py_${Date.now()}.py`);
    let raw = '';
    try {
      fs.writeFileSync(tmpFile, pyCode, 'utf-8');
      raw = await new Promise<string>(resolve => {
        const cmds = process.platform === 'win32' ? ['py', 'python', 'python3'] : ['python3', 'python'];
        let tried = 0;
        const tryNext = () => {
          if (tried >= cmds.length) { resolve('錯誤：找不到 Python 執行環境，請確認已安裝 Python 3'); return; }
          const c = cmds[tried++];
          exec(`${c} "${tmpFile}"`, { cwd: wsRoot, timeout: 30000 }, (_err, stdout, stderr) => {
            if (isCommandNotFound(_err, stderr)) { tryNext(); return; }
            const out = (stdout || '') + (stderr ? (stdout ? '\n[stderr]\n' : '[stderr]\n') + stderr : '');
            resolve(out.trim() || '（無輸出）');
          });
        };
        tryNext();
      });
    } finally { try { fs.unlinkSync(tmpFile); } catch { /* ignore */ } }
    return _persistIfLarge(raw, 'py', wsRoot);
  }
}
