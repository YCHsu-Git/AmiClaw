/**
 * DevOpsHandler — DevOps 工具整合處理器
 * 
 * 封裝所有 DevOps 相關工具：
 * - jira_fetch、jira_search、jira_create、jira_transition
 * - bitbucket_fetch、bb_create_pr
 * - jenkins_status、jenkins_trigger
 * - confluence_fetch、confluence_update
 */

import { ToolHandler, ToolCategory, type ToolMetadata, type ToolPermissionClassification, type ValidationResult, type ToolExecutionResult } from './ToolHandler';
import type { ToolExecutionContext } from '../providers/IToolProvider';

export class DevOpsHandler extends ToolHandler {
  private static readonly TOOL_NAMES = new Set([
    'jira_fetch',
    'jira_search',
    'jira_create',
    'jira_transition',
    'jira_open',
    'jira_log_time',
    'jira_attachment_download',
    'bb_create_pr',
    'jenkins_status',
    'jenkins_build',
    'rovo_ask',
  ]);

  get metadata(): ToolMetadata {
    return {
      name: 'DevOpsHandler',
      category: ToolCategory.DEVOPS,
      description: 'DevOps 工具整合（Jira、Bitbucket、Jenkins、Confluence）',
      dangerous: true,
      readOnly: false,
      estimatedCost: 'high',
    };
  }

  get toolNames(): ReadonlySet<string> {
    return DevOpsHandler.TOOL_NAMES;
  }

  validate(name: string, args: Record<string, unknown>): ValidationResult {
    switch (name) {
      case 'jira_fetch':
      case 'jira_open':
        if (!args.key || typeof args.key !== 'string') {
          return { valid: false, error: '缺少必要參數：key' };
        }
        return { valid: true };

      case 'jira_search':
        if (!args.jql && !args.project && !args.assignee && !args.reporter && !args.status && !args.text) {
          return { valid: false, error: '請提供 jql 或至少一個搜尋條件' };
        }
        return { valid: true };

      case 'jira_create':
        if (!args.summary || typeof args.summary !== 'string') {
          return { valid: false, error: '缺少必要參數：summary' };
        }
        return { valid: true };

      case 'jira_transition':
        if (!args.issue_key || !args.transition) {
          return { valid: false, error: '缺少必要參數：issue_key, transition' };
        }
        return { valid: true };

      default:
        return { valid: true };
    }
  }

  classify(name: string, args: Record<string, unknown>): ToolPermissionClassification | null {
    // 建立、修改、轉移 Issue 需要権限
    if (['jira_create', 'jira_transition', 'jira_log_time'].includes(name)) {
      return {
        category: 'jira_write',
        description: `Jira Issue 修改操作：${name} - 將修改專案中的 Issue`,
        requiresConfirmation: true,
      };
    }

    // 建立 PR 需要権限
    if (name === 'bb_create_pr') {
      return {
        category: 'vcs_pr',
        description: `建立 Bitbucket Pull Request - 將推送分支至遠端倉庫`,
        requiresConfirmation: true,
      };
    }

    // 觸發 Jenkins job 需要権限
    if (name === 'jenkins_build') {
      return {
        category: 'ci_trigger',
        description: '觸發 Jenkins 工作，將在 CI 伺服器上執行',
        requiresConfirmation: true,
      };
    }

    return null;  // 查詢操作無需權限
  }

  async execute(name: string, args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const startTime = Date.now();
    try {
      // 委派給原有的 AtlassianProvider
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
        output: `DevOps 操作失敗：${e instanceof Error ? e.message : String(e)}`,
        metadata: {
          executionTimeMs: Date.now() - startTime,
        },
      };
    }
  }

  summarize(name: string, args: Record<string, unknown>, result: ToolExecutionResult): string {
    if (!result.success) return `❌ ${name} 失敗`;

    switch (name) {
      case 'jira_fetch':
        return `✅ 取得 Issue：${String(args.key)}`;
      case 'jira_search':
        const matches = result.output.split('\n').length;
        return `✅ Jira 搜索完成：${matches} 個結果`;
      case 'jira_create':
        return `✅ 已建立 Issue：${result.output.slice(0, 50)}...`;
      case 'jenkins_status':
        return `✅ Jenkins 狀態：${result.output.split('\n')[0]}`;
      default:
        return `✅ ${name} 完成`;
    }
  }

  canRunInAutoPilot(name: string, args: Record<string, unknown>): boolean {
    // 只有查詢操作可自動執行
    if (['jira_fetch', 'jira_search', 'jenkins_status', 'confluence_fetch', 'rovo_ask'].includes(name)) {
      return true;
    }
    // 所有修改操作都需要審批
    return false;
  }
}
