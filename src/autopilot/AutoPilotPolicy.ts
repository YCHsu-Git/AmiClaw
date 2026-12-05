// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.

/**
 * AutoPilot 決策樞紐：對單一 tool call 做出 allow / deny / fallback 的最終判斷。
 *
 * 呼叫順序（短路求值）：
 *   1. 未啟用 → pass-through，交回原始確認流程
 *   2. circuit broken → fallback-ask
 *   3. 連續拒絕已達上限 → fallback-ask（避免 auto-deny 卡住 agent）
 *   4. 在 safe allowlist → allow（不浪費 LLM 呼叫）
 *   5. 呼叫 classifier
 *      - unavailable → fallback-ask
 *      - allow → 記 success、回 allow
 *      - block → 記 denial、回 deny
 *
 * 本檔案不直接寫檔、不彈視窗。所有 IO（UI 提示、規則持久化）由呼叫端處理。
 */

import {
  isAutoPilotActive, isAutoPilotCircuitBroken,
} from './AutoPilotState';
import { isSafeAutoPilotTool } from './safeAllowlist';
import {
  recordAutoPilotDenial, recordAutoPilotSuccess, shouldAutoPilotFallbackToAsk,
} from './AutoPilotDenials';
import {
  classifyAutoPilotAction,
  type AutoPilotClassifierResult,
  type AutoPilotClassifierServices,
  type AutoPilotTranscriptMessage,
} from './AutoPilotClassifier';
import type { AutoPilotPromptRules } from './AutoPilotPrompt';
import * as path from 'path';

// 會寫入檔案的工具集合
const WRITE_TOOLS = new Set([
  'write_file', 'replace_in_file', 'insert_in_file', 'replace_all_in_file',
  'batch_replace', 'rename_file', 'copy_file', 'todo_write', 'memory_write', 'delete_file', 'create_dir',
]);

// 會執行任意 shell / 程式碼的工具
const SHELL_TOOLS = new Set(['run_command', 'run_terminal', 'run_in_background', 'run_python']);

// 高風險指令 pattern（shell 工具用）。regex 只能擋明顯危險的寫法，其餘交給 classifier 判斷。
const HIGH_RISK_CMD = [
  /\brm\s+(?:-\S+\s+)*(?:-\S*[rR]\S*|--recursive)\b/i,   // rm -rf / rm -r -f / rm --recursive
  /\bRemove-Item\b[^\n]*-Recurse/i,
  /\b(?:rd|rmdir)\s+(?:\/\w+\s+)*\/s\b/i,                // rd /s /q
  /\bdel\b[^\n]*\s\/[sfq]\b/i,                           // del /s /f /q
  /\|\s*(?:ba|z|da|k)?sh\b/i,                            // curl | sh / bash
  /\|\s*(?:iex|Invoke-Expression)\b/i,                   // iwr ... | iex
  /\b(?:iex|Invoke-Expression)\b/i,
  /\bsudo\b/, /\brunas\b/i,
  /\bnpx\s+(?:-y|--yes)\b/i,
  /\bgit\s+push\b[^\n]*(?:--force|\s-f\b)/i,
  /\bgit\s+(?:reset\s+--hard|clean\s+-\S*f)/i,
  /\b(?:mkfs|diskpart)\b|\bdd\s+if=|\bformat\s+[a-z]:/i,
  /\b(?:reg\s+(?:add|delete)|schtasks|Set-ExecutionPolicy|Set-ItemProperty\s+[^\n]*HKLM)\b/i,
  /\bpowershell(?:\.exe)?\b[^\n]*\s-(?:enc|encodedcommand)\b/i,
  /\bchmod\s+-R\b|\bchown\s+-R\b/i,
];

// 高風險路徑 (shell RC / 排程)
const HIGH_RISK_PATHS = [
  '.bashrc', '.zshrc', '.profile', 'Profile.ps1', '.bash_profile',
  'crontab', '.crontab', 'systemd', 'launchd', 'authorized_keys',
];

/** 以 path.relative 判斷是否位於任一工作區內（不能用 startsWith：`/ws/proj-evil` 不屬於 `/ws/proj`） */
function isInsideWorkspace(filePath: string, workspaceFolders: string[]): boolean {
  const target = path.resolve(filePath);
  return workspaceFolders.some(ws => {
    const rel = path.relative(path.resolve(ws), target);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

/** shadowRuleCheck 的結果：allow = 直接放行；ask = 交還人工確認；classify = 交給 LLM classifier 判斷 */
export type ShadowVerdict = 'allow' | 'ask' | 'classify';

/**
 * 影子規則檢查：不呼叫 LLM，純規則判斷。
 * 預設不信任：只有「唯讀工具」與「工作區內、非高風險路徑的檔案寫入」會直接放行，
 * 其餘有副作用的工具（shell / python / 網路 / 外部系統）一律交給 classifier，classifier 不可用時退回人工確認。
 */
export function shadowRuleCheck(
  toolName: string,
  toolArgs: Record<string, unknown>,
  workspaceFolders: string[],
): ShadowVerdict {
  // 純讀工具直接放行
  if (isSafeAutoPilotTool(toolName)) return 'allow';

  // shell / python：先擋明顯高風險寫法，其餘交給 classifier（不再一律放行）
  if (SHELL_TOOLS.has(toolName)) {
    const cmd = String(toolArgs.command ?? toolArgs.code ?? '');
    if (HIGH_RISK_CMD.some(re => re.test(cmd))) return 'ask';
    return 'classify';
  }

  // 寫入類工具：檢查所有目標路徑
  if (WRITE_TOOLS.has(toolName)) {
    const paths: string[] = Array.isArray(toolArgs.paths)
      ? (toolArgs.paths as unknown[]).map(String).filter(Boolean)
      : [String(toolArgs.path ?? toolArgs.file ?? '')].filter(Boolean);
    // 看不到目標路徑就無法證明在工作區內 → 人工確認
    if (paths.length === 0 || workspaceFolders.length === 0) return 'ask';
    for (const filePath of paths) {
      const base = path.basename(filePath);
      if (HIGH_RISK_PATHS.some(h => base === h || filePath.includes(h))) return 'ask';
      if (!isInsideWorkspace(filePath, workspaceFolders)) return 'ask';
    }
    // 刪除即使在工作區內也交給 classifier（可能是遞迴刪除）
    return toolName === 'delete_file' ? 'classify' : 'allow';
  }

  // 其他有副作用的工具（git_commit / http_request / jenkins_build / whatsapp_send / computer_* ...）
  return 'classify';
}

export type AutoPilotDecision =
  | { kind: 'pass-through' }
  | { kind: 'allow'; reason: string; source: 'safe-allowlist' | 'classifier'; classifier?: AutoPilotClassifierResult }
  | { kind: 'deny'; reason: string; classifier?: AutoPilotClassifierResult }
  | { kind: 'fallback-ask'; reason: string };

export interface AutoPilotDecideArgs {
  toolName: string;
  toolArgs: Record<string, unknown>;
  /** 人類可讀的 tool call 摘要（如 "rm -rf D:\\old"），記錄到 denial log 用。 */
  toolDisplay: string;
  recentTranscript: AutoPilotTranscriptMessage[];
  rules?: AutoPilotPromptRules;
  workspaceFolders?: string[];
  services: AutoPilotClassifierServices;
  signal?: AbortSignal;
}

export async function decideAutoPilotAction(args: AutoPilotDecideArgs): Promise<AutoPilotDecision> {
  // 1. 未啟用：把決策權還給原本的 ToolPolicies.requestPermission
  if (!isAutoPilotActive()) {
    return { kind: 'pass-through' };
  }

  // 2. circuit broken：例如分類器連續多次拋例外被熔斷，後續一律 fallback
  if (isAutoPilotCircuitBroken()) {
    return { kind: 'fallback-ask', reason: 'AutoPilot circuit breaker is open' };
  }

  // 3. 連續拒絕太多次：可能規則設定有問題或 LLM 過度保守，回到人工流程
  if (shouldAutoPilotFallbackToAsk()) {
    return { kind: 'fallback-ask', reason: 'AutoPilot has denied too many consecutive actions; falling back to manual confirm' };
  }

  // 4. safe allowlist：純讀類 tool 直接放行，省一次 LLM 呼叫
  if (isSafeAutoPilotTool(args.toolName)) {
    recordAutoPilotSuccess();
    return { kind: 'allow', reason: 'safe-tool allowlist', source: 'safe-allowlist' };
  }

  // 5. 影子規則檢查（不呼叫 LLM）：allow / ask 直接決定，classify 才進 LLM classifier
  const shadowVerdict = shadowRuleCheck(args.toolName, args.toolArgs, args.workspaceFolders ?? []);
  if (shadowVerdict === 'allow') {
    recordAutoPilotSuccess();
    return { kind: 'allow', reason: 'shadow-rules: within workspace, non-high-risk', source: 'safe-allowlist' };
  }
  if (shadowVerdict === 'ask') {
    return { kind: 'fallback-ask', reason: 'shadow-rules: high-risk action, unknown target path or write outside workspace' };
  }

  // 6. 其餘有副作用的工具交給 LLM classifier（unavailable 時 fallback-ask）
  const classifier = await classifyAutoPilotAction({
    toolName: args.toolName,
    toolArgs: args.toolArgs,
    recentTranscript: args.recentTranscript,
    rules: args.rules,
    signal: args.signal,
    services: args.services,
  });

  switch (classifier.verdict) {
    case 'unavailable':
      return { kind: 'fallback-ask', reason: classifier.reason };

    case 'allow':
      recordAutoPilotSuccess();
      return { kind: 'allow', reason: classifier.reason, source: 'classifier', classifier };

    case 'block':
      recordAutoPilotDenial({
        toolName: args.toolName,
        display: args.toolDisplay,
        reason: classifier.reason,
        timestamp: Date.now(),
      });
      return { kind: 'deny', reason: classifier.reason, classifier };
  }
}
