/**
 * ToolHandler — 統一工具處理器基類
 * 
 * 提供標準化的方法簽名與生命週期管理：
 * - validate() — 參數驗證
 * - classify() — 工具分類與權限檢查
 * - execute() — 核心執行邏輯
 * - summarize() — 結果摘要（用於上下文壓縮）
 * - audit() — 審計信息記錄
 */

import type { ToolExecutionContext } from '../providers/IToolProvider';

export enum ToolCategory {
  FILE_SYSTEM = 'file_system',
  VERSION_CONTROL = 'version_control',
  EXECUTION = 'execution',
  SEARCH = 'search',
  DEVOPS = 'devops',
  NETWORK = 'network',
  IDE = 'ide',
  INTEGRATION = 'integration',
  COMPUTER_USE = 'computer_use',
}

export interface ToolMetadata {
  name: string;
  category: ToolCategory;
  description: string;
  dangerous: boolean;  // 是否需要特別權限
  readOnly: boolean;   // 是否唯讀
  estimatedCost?: 'low' | 'medium' | 'high';  // 執行成本預估
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  normalized?: Record<string, unknown>;  // 驗證後的標準化參數
}

/** Handler 對工具副作用的描述；實際授權仍由 ToolPolicies 與既有 Provider 負責。 */
export interface ToolPermissionClassification {
  category: string;
  description: string;
  requiresConfirmation: boolean;
}

export interface ToolExecutionResult {
  success: boolean;
  output: string;
  metadata?: {
    executionTimeMs?: number;
    bytesProcessed?: number;
    itemsAffected?: number;
  };
}

/**
 * 統一工具處理器基類
 * 
 * 子類應實現具體的工具邏輯，同時遵守統一的驗證與審計流程。
 */
export abstract class ToolHandler {
  abstract get metadata(): ToolMetadata;
  abstract get toolNames(): ReadonlySet<string>;

  /**
   * 驗證工具參數的有效性
   * 
   * @returns ValidationResult — valid=true 表示參數合法，normalized 為標準化結果
   */
  abstract validate(name: string, args: Record<string, unknown>): ValidationResult;

  /**
   * 分類工具並確定所需的權限
   * 
  * @returns 工具副作用與確認需求；沒有額外副作用時回傳 null
   */
  abstract classify(name: string, args: Record<string, unknown>): ToolPermissionClassification | null;

  /**
   * 核心執行邏輯
   */
  abstract execute(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult>;

  /**
   * 結果摘要（用於 context compaction）
   * 
   * 將冗長的工具結果壓縮為簡短的摘要，
   * 可被 LLM 用於後續決策。
   * 
   * @param name 工具名稱
   * @param args 原始參數
   * @param result 執行結果
   * @returns 摘要文本
   */
  summarize(name: string, args: Record<string, unknown>, result: ToolExecutionResult): string {
    // 預設實現：回傳成功/失敗狀態 + 前 200 字
    const status = result.success ? '✅ 成功' : '❌ 失敗';
    const content = result.output.length > 200 ? result.output.slice(0, 200) + '...' : result.output;
    return `${status}: ${content}`;
  }

  /**
   * 審計信息
   * 
   * @returns 審計摘要（工具名、參數摘要、結果狀態）
   */
  audit(name: string, args: Record<string, unknown>, result: ToolExecutionResult): string {
    const argsStr = JSON.stringify(args).slice(0, 100);
    return `${name}(${argsStr}...) → ${result.success ? 'OK' : 'FAIL'}`;
  }

  /**
   * 工具是否可在 AutoPilot 模式下執行
   */
  canRunInAutoPilot(name: string, args: Record<string, unknown>): boolean {
    const meta = this.metadata;
    // 預設：唯讀工具可自動執行，危險工具需要額外檢查
    return meta.readOnly || !meta.dangerous;
  }
}
