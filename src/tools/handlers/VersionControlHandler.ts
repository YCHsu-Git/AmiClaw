/**
 * VersionControlHandler — Git 版本控制處理器
 * 
 * 封裝所有 Git 相關工具：
 * - git_status、git_log、git_diff
 * - git_add、git_commit、git_push、git_pull
 * - git_branch、git_checkout、git_merge
 * - git_stash、git_reset
 */

import { ToolHandler, ToolCategory, type ToolMetadata, type ToolPermissionClassification, type ValidationResult, type ToolExecutionResult } from './ToolHandler';
import type { ToolExecutionContext } from '../providers/IToolProvider';

export class VersionControlHandler extends ToolHandler {
  private static readonly TOOL_NAMES = new Set([
    'git_status',
    'git_log',
    'git_diff',
    'git_commit',
  ]);

  get metadata(): ToolMetadata {
    return {
      name: 'VersionControlHandler',
      category: ToolCategory.VERSION_CONTROL,
      description: 'Git 版本控制操作（提交、推送、分支管理等）',
      dangerous: true,
      readOnly: false,
      estimatedCost: 'medium',
    };
  }

  get toolNames(): ReadonlySet<string> {
    return VersionControlHandler.TOOL_NAMES;
  }

  validate(name: string, args: Record<string, unknown>): ValidationResult {
    switch (name) {
      case 'git_commit':
        if (!args.message || typeof args.message !== 'string') {
          return { valid: false, error: '缺少必要參數：message (string)' };
        }
        return { valid: true };

      default:
        return { valid: true };
    }
  }

  classify(name: string, args: Record<string, unknown>): ToolPermissionClassification | null {
    // 修改操作需要版本控制寫入權限
    if (name === 'git_commit') {
      return {
        category: 'vcs_write',
        description: `Git 工作目錄修改：${name}`,
        requiresConfirmation: true,
      };
    }

    return null;  // 查詢操作無需權限
  }

  async execute(name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const startTime = Date.now();
    try {
      // 委派給原有的 GitProvider
      const result = await ctx.executeTool(name, args);
      return {
        success: !result.includes('❌'),
        output: result,
        metadata: {
          executionTimeMs: Date.now() - startTime,
        },
      };
    } catch (e) {
      return {
        success: false,
        output: `錯誤：${e instanceof Error ? e.message : String(e)}`,
        metadata: {
          executionTimeMs: Date.now() - startTime,
        },
      };
    }
  }

  summarize(name: string, args: Record<string, unknown>, result: ToolExecutionResult): string {
    if (!result.success) return `❌ ${name} 失敗`;

    switch (name) {
      case 'git_status':
        return `✅ Git 狀態：${result.output.split('\n')[0]}`;
      case 'git_commit':
        return `✅ 已提交：${String(args.message).slice(0, 50)}...`;
      case 'git_log':
        const commits = result.output.split('\n').filter(l => l.startsWith('commit')).length;
        return `✅ 日誌：${commits} 個提交`;
      default:
        return `✅ ${name}`;
    }
  }

  canRunInAutoPilot(name: string, args: Record<string, unknown>): boolean {
    // 查詢操作可自動執行
    if (['git_status', 'git_log', 'git_diff'].includes(name)) {
      return true;
    }
    // 所有修改操作都需要審批
    return false;
  }
}
