/**
 * ExecutionHandler — 命令執行環境處理器
 * 
 * 封裝所有命令執行相關工具：
 * - run_command（shell commands）
 * - run_python（Python 執行）
 * - run_in_background（後台執行）
 * - bg_task_wait、bg_task_kill（後台管理）
 */

import { ToolHandler, ToolCategory, type ToolMetadata, type ToolPermissionClassification, type ValidationResult, type ToolExecutionResult } from './ToolHandler';
import type { ToolExecutionContext } from '../providers/IToolProvider';

export class ExecutionHandler extends ToolHandler {
  private static readonly TOOL_NAMES = new Set([
    'run_command',
    'run_python',
    'run_terminal',
    'run_in_background',
    'bg_task_status',
    'bg_task_read',
    'bg_task_kill',
  ]);

  get metadata(): ToolMetadata {
    return {
      name: 'ExecutionHandler',
      category: ToolCategory.EXECUTION,
      description: '命令執行環境（Shell、Python、後台任務等）',
      dangerous: true,
      readOnly: false,
      estimatedCost: 'high',
    };
  }

  get toolNames(): ReadonlySet<string> {
    return ExecutionHandler.TOOL_NAMES;
  }

  validate(name: string, args: Record<string, unknown>): ValidationResult {
    switch (name) {
      case 'run_command':
      case 'run_python':
        if (!args.command && !args.code) {
          return { valid: false, error: '缺少必要參數：command 或 code' };
        }
        // 可選參數檢查
        if (args.timeout !== undefined && typeof args.timeout !== 'number') {
          return { valid: false, error: 'timeout 必須是數字' };
        }
        return { valid: true };

      case 'run_terminal':
        if (!args.command) {
          return { valid: false, error: '缺少必要參數：command' };
        }
        return { valid: true };

      case 'run_in_background':
        if (!args.command) {
          return { valid: false, error: '缺少必要參數：command' };
        }
        return { valid: true };

      case 'bg_task_status':
        // task_id 省略 = 列出全部任務
        return { valid: true };

      case 'bg_task_read':
      case 'bg_task_kill':
        if (!args.task_id) {
          return { valid: false, error: '缺少必要參數：task_id' };
        }
        return { valid: true };

      default:
        return { valid: true };
    }
  }

  classify(name: string, args: Record<string, unknown>): ToolPermissionClassification | null {
    // 所有執行操作都需要命令執行權限
    return {
      category: 'execution',
      description: `命令執行操作：${name} - 執行命令可能對系統造成影響`,
      requiresConfirmation: !['bg_task_status', 'bg_task_read'].includes(name),
    };
  }

  async execute(name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const startTime = Date.now();
    try {
      // 委派給原有的 ProcessProvider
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
        output: `執行錯誤：${e instanceof Error ? e.message : String(e)}`,
        metadata: {
          executionTimeMs: Date.now() - startTime,
        },
      };
    }
  }

  summarize(name: string, args: Record<string, unknown>, result: ToolExecutionResult): string {
    if (!result.success) return `❌ 執行失敗：${result.output.slice(0, 100)}`;

    const output = result.output;
    const lines = output.split('\n').length;
    const preview = output.slice(0, 80);

    switch (name) {
      case 'run_command':
      case 'run_terminal':
        return `✅ 命令執行完成（${result.metadata?.executionTimeMs}ms）：${preview}...`;
      case 'run_python':
        return `✅ Python 執行完成（${result.metadata?.executionTimeMs}ms）：${preview}...`;
      case 'run_in_background':
        return `✅ 後台任務已啟動：${result.output.slice(0, 50)}...`;
      case 'bg_task_wait':
        return `✅ 後台任務已完成`;
      default:
        return `✅ ${name}: ${preview}...`;
    }
  }

  canRunInAutoPilot(name: string, args: Record<string, unknown>): boolean {
    // 執行類操作通常不應自動執行（除非是專門批准的工具）
    // 後台任務查詢可以自動進行
    return ['bg_task_status', 'bg_task_read'].includes(name);
  }
}
