/**
 * FileSystemHandler — 文件系統操作處理器
 * 
 * 封裝所有文件系統相關工具：
 * - read_file、write_file、delete_file、list_files
 * - copy_file、move_file、rename_file
 * - create_directory、delete_directory
 * - file_stat、file_search
 */

import { ToolHandler, ToolCategory, type ToolMetadata, type ToolPermissionClassification, type ValidationResult, type ToolExecutionResult } from './ToolHandler';
import type { ToolExecutionContext } from '../providers/IToolProvider';

export class FileSystemHandler extends ToolHandler {
  private static readonly TOOL_NAMES = new Set([
    'read_file',
    'write_file',
    'delete_file',
    'list_dir',
    'copy_file',
    'move_file',
    'rename_file',
    'create_dir',
    'grep_file',
    'read_file_smart',
  ]);

  get metadata(): ToolMetadata {
    return {
      name: 'FileSystemHandler',
      category: ToolCategory.FILE_SYSTEM,
      description: '文件系統操作（讀取、寫入、刪除、複製、搜尋等）',
      dangerous: false,
      readOnly: false,
      estimatedCost: 'low',
    };
  }

  get toolNames(): ReadonlySet<string> {
    return FileSystemHandler.TOOL_NAMES;
  }

  validate(name: string, args: Record<string, unknown>): ValidationResult {
    // 基本參數檢查
    switch (name) {
      case 'read_file':
        if (!args.path || typeof args.path !== 'string') {
          return { valid: false, error: '缺少必要參數：path (string)' };
        }
        // 可選參數驗證
        if (args.startLine !== undefined && typeof args.startLine !== 'number') {
          return { valid: false, error: 'startLine 必須是數字' };
        }
        return { valid: true };

      case 'write_file':
        if (!args.path || typeof args.path !== 'string') {
          return { valid: false, error: '缺少必要參數：path' };
        }
        if (typeof args.content !== 'string') {
          return { valid: false, error: '缺少必要參數：content' };
        }
        return { valid: true };

      case 'delete_file':
        if (!args.path || typeof args.path !== 'string') {
          return { valid: false, error: '缺少必要參數：path' };
        }
        return { valid: true };

      case 'copy_file':
      case 'move_file':
      case 'rename_file':
        // 欄位名稱須與 ToolRegistry schema 一致（src / dest）
        if (!args.src || typeof args.src !== 'string' || !args.dest || typeof args.dest !== 'string') {
          return { valid: false, error: '缺少必要參數：src (string), dest (string)' };
        }
        return { valid: true };

      default:
        return { valid: true };  // 其他工具預設通過
    }
  }

  classify(name: string, args: Record<string, unknown>): ToolPermissionClassification | null {
    // 寫入操作需要檔案編輯權限
    if (['write_file', 'delete_file', 'move_file', 'copy_file', 'rename_file', 'create_dir'].includes(name)) {
      return {
        category: 'write',
        description: `檔案系統寫入操作：${name}`,
        requiresConfirmation: true,
      };
    }

    return null;  // 讀取操作無需權限變更
  }

  async execute(name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    // 因為實現涉及文件系統操作的複雜邏輯，這裡先提供框架
    // 實際實現由原有的 FileSystemProvider 提供

    const startTime = Date.now();
    try {
      // 委派給原有的 FileSystemProvider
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
    if (!result.success) return `❌ ${name} 失敗：${result.output.slice(0, 100)}`;

    switch (name) {
      case 'read_file':
        const lines = result.output.split('\n').length;
        return `✅ 讀取檔案：${lines} 行`;
      case 'write_file':
        return `✅ 寫入檔案：${result.output.slice(0, 100)}...`;
      case 'list_dir':
        const files = result.output.split('\n').filter(l => l.trim()).length;
        return `✅ 列出檔案：${files} 個項目`;
      default:
        return `✅ ${name}: ${result.output.slice(0, 100)}...`;
    }
  }

  canRunInAutoPilot(name: string, args: Record<string, unknown>): boolean {
    // 讀取操作可自動執行
    if (['read_file', 'list_dir', 'read_file_smart', 'grep_file'].includes(name)) {
      return true;
    }
    // 寫入、刪除操作需要審批
    return false;
  }
}
