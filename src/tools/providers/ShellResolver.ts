// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.

import * as fs from 'fs';
import * as vscode from 'vscode';

export type ShellCompatibilityMode = 'auto' | 'powershell' | 'cmd' | 'git-bash' | 'sh';

export interface ResolvedShell {
  mode: Exclude<ShellCompatibilityMode, 'auto'> | 'default';
  execShell: string | true;
  spawnFile: string;
  spawnArgsPrefix: string[];
}

const DEFAULT_GIT_BASH = 'C:/Program Files/Git/bin/bash.exe';

const UNIXISH_PATTERN =
  /(^|\s)(find|grep|awk|sed|head|tail|wc|cut|xargs|ls|cat|pwd|chmod|chown|tar|gzip|gunzip|mktemp|which|tee|sort|uniq)(\s|$)|\|\s*(grep|awk|sed)\b|(^|\s)\.\/(\S+)|(^|\s)(sh|bash)\s+-[cl]/i;

const POWERSHELL_PATTERN =
  /(^|\s)(Get-|Set-|New-|Remove-|Write-|Test-|Select-|Where-|ForEach-|Start-Process|Stop-Process|Invoke-|Measure-)|\$env:|\|\s*Out-String\b/i;

function _normalizeMode(raw: unknown): ShellCompatibilityMode {
  const v = String(raw ?? 'auto').trim().toLowerCase();
  if (v === 'powershell' || v === 'cmd' || v === 'git-bash' || v === 'sh') { return v; }
  return 'auto';
}

function _resolveGitBashPath(cfg: vscode.WorkspaceConfiguration): string | undefined {
  const configured = (cfg.get<string>('gitBashPath', DEFAULT_GIT_BASH) || '').trim();
  if (!configured) { return undefined; }
  return configured.replace(/\\/g, '/');
}

function _isUnixishCommand(command: string): boolean {
  return UNIXISH_PATTERN.test(command);
}

function _isPowerShellCommand(command: string): boolean {
  return POWERSHELL_PATTERN.test(command);
}

function _make(mode: ResolvedShell['mode'], execShell: string | true, spawnFile: string, spawnArgsPrefix: string[]): ResolvedShell {
  return { mode, execShell, spawnFile, spawnArgsPrefix };
}

export function resolveCommandShell(command: string): ResolvedShell {
  if (process.platform !== 'win32') {
    return _make('sh', '/bin/sh', 'sh', ['-c']);
  }

  const cfg = vscode.workspace.getConfiguration('amiAiClaw');
  const mode = _normalizeMode(cfg.get<string>('shellCompatibilityMode', 'auto'));
  const gitBashPath = _resolveGitBashPath(cfg);
  const hasGitBash = !!(gitBashPath && fs.existsSync(gitBashPath));

  if (mode === 'powershell') {
    return _make('powershell', 'powershell.exe', 'powershell.exe', ['-NoProfile', '-Command']);
  }
  if (mode === 'cmd') {
    return _make('cmd', 'cmd.exe', 'cmd.exe', ['/d', '/s', '/c']);
  }
  if (mode === 'git-bash') {
    if (hasGitBash && gitBashPath) {
      return _make('git-bash', gitBashPath, gitBashPath, ['-lc']);
    }
    return _make('powershell', 'powershell.exe', 'powershell.exe', ['-NoProfile', '-Command']);
  }
  if (mode === 'sh') {
    if (hasGitBash && gitBashPath) {
      return _make('git-bash', gitBashPath, gitBashPath, ['-lc']);
    }
    return _make('powershell', 'powershell.exe', 'powershell.exe', ['-NoProfile', '-Command']);
  }

  if (_isUnixishCommand(command)) {
    if (hasGitBash && gitBashPath) {
      return _make('git-bash', gitBashPath, gitBashPath, ['-lc']);
    }
    return _make('powershell', 'powershell.exe', 'powershell.exe', ['-NoProfile', '-Command']);
  }

  if (_isPowerShellCommand(command)) {
    return _make('powershell', 'powershell.exe', 'powershell.exe', ['-NoProfile', '-Command']);
  }

  return _make('cmd', 'cmd.exe', 'cmd.exe', ['/d', '/s', '/c']);
}
