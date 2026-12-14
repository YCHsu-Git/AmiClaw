/**
 * SearchHandler — 搜索與分析處理器
 * 
 * 封裝所有搜索相關工具：
 * - search_workspace（全文搜索）
 * - search_regex（正則搜索）
 * - grep_file（檔案 grep）
 * - file_search（檔案查找）
 * - read_file_smart（智慧分頁讀取）
 */

import { ToolHandler, ToolCategory, type ToolMetadata, type ToolPermissionClassification, type ValidationResult, type ToolExecutionResult } from './ToolHandler';
import type { ToolExecutionContext } from '../providers/IToolProvider';

export class SearchHandler extends ToolHandler {
  private static readonly TOOL_NAMES = new Set([
    'search_workspace',
    'search_regex',
    'agentic_file_search',
  ]);

  get metadata(): ToolMetadata {
    return {
      name: 'SearchHandler',
      category: ToolCategory.SEARCH,
      description: '工作區搜索、正則表達式、檔案分析等',
      dangerous: false,
      readOnly: true,
      estimatedCost: 'medium',
    };
  }

  get toolNames(): ReadonlySet<string> {
    return SearchHandler.TOOL_NAMES;
  }

  validate(name: string, args: Record<string, unknown>): ValidationResult {
    switch (name) {
      case 'search_workspace':
        if (!args.query && typeof args.query !== 'string') {
          return { valid: false, error: '缺少必要參數：query (string)' };
        }
        return { valid: true };

      case 'search_regex':
        if (!args.pattern && typeof args.pattern !== 'string') {
          return { valid: false, error: '缺少必要參數：pattern (string)' };
        }
        if (args.flags && typeof args.flags !== 'string') {
          return { valid: false, error: 'flags 必須是字串' };
        }
        return { valid: true };

      case 'agentic_file_search':
        if (!args.query || typeof args.query !== 'string') {
          return { valid: false, error: '缺少必要參數：query (string)' };
        }
        return { valid: true };

      default:
        return { valid: true };
    }
  }

  classify(name: string, args: Record<string, unknown>): ToolPermissionClassification | null {
    // 搜索是唯讀操作，無需特殊權限
    return null;
  }

  async execute(name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const startTime = Date.now();
    try {
      // 委派給原有的 SearchProvider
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
        output: `搜索失敗：${e instanceof Error ? e.message : String(e)}`,
        metadata: {
          executionTimeMs: Date.now() - startTime,
        },
      };
    }
  }

  summarize(name: string, args: Record<string, unknown>, result: ToolExecutionResult): string {
    if (!result.success) return `❌ 搜索失敗：${result.output.slice(0, 50)}`;

    const lines = result.output.split('\n').filter(l => l.trim()).length;

    switch (name) {
      case 'search_workspace':
        return `✅ 搜索完成：找到 ${lines} 個結果`;
      case 'search_regex':
        return `✅ 正則搜索完成：${lines} 個匹配項`;
      default:
        return `✅ 搜索完成：${lines} 行結果`;
    }
  }

  canRunInAutoPilot(name: string, args: Record<string, unknown>): boolean {
    // 所有搜索操作都是唯讀且安全，可自動執行
    return true;
  }
}
