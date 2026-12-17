// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.

import { spawn } from 'child_process';

export interface DockerRunOpts {
  /** 'none' = 無網路（預設）；'bridge' = 一般對外網路，但無法存取主機 localhost */
  network?: 'none' | 'bridge';
  /** 掛載到 /workspace 的目錄；undefined = 不掛載（唯一能碰到主機檔案的方式） */
  mountDir?: string;
  mountReadOnly?: boolean;
}

function baseArgs(name: string, o: DockerRunOpts): string[] {
  const a = ['run', '--rm', '--name', name, `--network=${o.network ?? 'none'}`, '--memory=1g', '--cpus=2', '--pids-limit=256',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--user', '1000:1000'];
  if (o.mountDir) { a.push('-v', `${o.mountDir}:/workspace${o.mountReadOnly ? ':ro' : ''}`, '-w', '/workspace'); }
  return a;
}
function killContainer(name: string): void { try { spawn('docker', ['kill', name]); } catch { /* noop */ } }
export function checkDocker(): Promise<string | undefined> {
  return new Promise(res => {
    try { const p = spawn('docker', ['info', '--format', '{{.ServerVersion}}']); p.on('error', () => res('找不到 docker 指令')); p.on('close', c => res(c === 0 ? undefined : 'Docker 未啟動')); }
    catch { res('找不到 docker 指令'); }
  });
}

export function runDockerPython(pyCode: string, dockerImage: string, timeoutMs: number, opts: DockerRunOpts = {}): Promise<string> {
  return new Promise(res => {
    const cname = `amiclaw-sbx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const proc = spawn('docker', [...baseArgs(cname, opts).slice(0, 2), '-i', ...baseArgs(cname, opts).slice(2), dockerImage, 'python', '-']);
      let out = '', err = '';
      proc.stdout.on('data', (d: Buffer) => { out += d.toString(); });
      proc.stderr.on('data', (d: Buffer) => { err += d.toString(); });
      proc.on('close', () => res((out + (err ? '\n[stderr]\n' + err : '')).trim().slice(0, 10000) || '(無輸出)'));
      proc.on('error', (e: Error) => res(`Docker 錯誤: ${e.message} — 請確認 Docker Desktop 正在執行`));
      const timer = setTimeout(() => { try { proc.kill(); } catch { /* noop */ } killContainer(cname); res(`逾時 (${timeoutMs}ms)`); }, timeoutMs);
      proc.on('close', () => clearTimeout(timer));
      proc.stdin.write(pyCode, 'utf-8');
      proc.stdin.end();
    } catch (e) { res(`Docker 執行失敗: ${e instanceof Error ? e.message : String(e)}`); }
  });
}

export function runDockerShell(cmd: string, dockerImage: string, timeoutMs: number, opts: DockerRunOpts = {}): Promise<string> {
  return new Promise(res => {
    const cname = `amiclaw-sbx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const proc = spawn('docker', [...baseArgs(cname, opts), dockerImage, 'sh', '-c', cmd]);
      let out = '', err = '';
      proc.stdout.on('data', (d: Buffer) => { out += d.toString(); if ((out + err).length > 512000) { try { proc.kill(); } catch { /* noop */ } } });
      proc.stderr.on('data', (d: Buffer) => { err += d.toString(); });
      proc.on('close', () => {
        const r = (out + (err ? '\n[stderr]\n' + err : '')).trim();
        res((r.length > 10000 ? r.slice(0, 10000) + '\n…（已截斷）' : r) || '(無輸出)');
      });
      proc.on('error', (e: Error) => res(`Docker 錯誤: ${e.message} — 請確認 Docker Desktop 正在執行且已拉取影像`));
      const timer = setTimeout(() => { try { proc.kill(); } catch { /* noop */ } killContainer(cname); res(`逾時 (${timeoutMs}ms)`); }, timeoutMs);
      proc.on('close', () => clearTimeout(timer));
    } catch (e) { res(`Docker 執行失敗: ${e instanceof Error ? e.message : String(e)}`); }
  });
}
