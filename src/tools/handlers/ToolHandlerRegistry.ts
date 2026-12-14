/**
 * ToolHandlerRegistry — 工具處理器註冊中心
 * 
 * 職責：
 * - 註冊 / 查詢 ToolHandler
 * - 快速的 O(1) 工具查詢（工具名 → 處理器）
 * - 分類統計與元數據查詢
 * - 工具發現與搜索
 */

import { ToolCategory, type ToolHandler, type ToolMetadata } from './ToolHandler';

export class ToolHandlerRegistry {
  private _handlers = new Map<ToolHandler, Set<string>>();  // handler → tool names
  private _dispatch = new Map<string, ToolHandler>();  // tool name → handler (O(1) lookup)
  private _byCategory = new Map<ToolCategory, ToolHandler[]>();  // category → handlers

  /**
   * 註冊一個工具處理器
   */
  register(handler: ToolHandler): void {
    const toolNames = handler.toolNames;
    this._handlers.set(handler, new Set(toolNames));

    for (const name of toolNames) {
      if (this._dispatch.has(name)) {
        console.warn(`⚠️ ToolHandler: 工具名 "${name}" 已被註冊，將被覆蓋`);
      }
      this._dispatch.set(name, handler);
    }

    // 更新分類索引
    const category = handler.metadata.category;
    if (!this._byCategory.has(category)) {
      this._byCategory.set(category, []);
    }
    if (!this._byCategory.get(category)!.includes(handler)) {
      this._byCategory.get(category)!.push(handler);
    }
  }

  /**
   * 查詢工具處理器
   * 
   * @param name 工具名稱
   * @returns ToolHandler 或 undefined
   */
  getHandler(name: string): ToolHandler | undefined {
    return this._dispatch.get(name);
  }

  /**
   * 查詢特定分類的所有處理器
   */
  getHandlersByCategory(category: ToolCategory): ToolHandler[] {
    return this._byCategory.get(category) ?? [];
  }

  /**
   * 獲取所有註冊的工具名稱
   */
  getAllToolNames(): string[] {
    return Array.from(this._dispatch.keys());
  }

  /**
   * 獲取所有工具的元數據
   */
  getToolMetadata(name: string): ToolMetadata | undefined {
    const handler = this._dispatch.get(name);
    return handler?.metadata;
  }

  /**
   * 按分類查詢工具
   */
  getToolsByCategory(category: ToolCategory): string[] {
    const handlers = this._byCategory.get(category);
    if (!handlers) return [];
    
    const tools = new Set<string>();
    for (const handler of handlers) {
      for (const name of handler.toolNames) {
        tools.add(name);
      }
    }
    return Array.from(tools);
  }

  /**
   * 搜索工具（按名稱或描述匹配）
   */
  search(query: string): Array<{ name: string; metadata: ToolMetadata }> {
    const results: Array<{ name: string; metadata: ToolMetadata }> = [];
    const lowerQuery = query.toLowerCase();

    for (const [name, handler] of this._dispatch) {
      const meta = handler.metadata;
      if (name.toLowerCase().includes(lowerQuery) || 
          meta.description.toLowerCase().includes(lowerQuery)) {
        results.push({ name, metadata: meta });
      }
    }

    return results;
  }

  /**
   * 獲取統計信息
   */
  getStats(): {
    totalTools: number;
    toolsByCategory: Record<string, number>;
    dangerousTools: number;
    readOnlyTools: number;
  } {
    let dangerousCount = 0;
    let readOnlyCount = 0;
    const byCategory: Record<string, number> = {};

    for (const [name, handler] of this._dispatch) {
      const meta = handler.metadata;
      if (meta.dangerous) dangerousCount++;
      if (meta.readOnly) readOnlyCount++;

      const cat = meta.category;
      byCategory[cat] = (byCategory[cat] ?? 0) + 1;
    }

    return {
      totalTools: this._dispatch.size,
      toolsByCategory: byCategory,
      dangerousTools: dangerousCount,
      readOnlyTools: readOnlyCount,
    };
  }

  /**
   * 驗證工具名是否已註冊
   */
  has(name: string): boolean {
    return this._dispatch.has(name);
  }

  /**
   * 清空所有註冊
   */
  clear(): void {
    this._handlers.clear();
    this._dispatch.clear();
    this._byCategory.clear();
  }
}

// 全局單例
let _globalRegistry: ToolHandlerRegistry | undefined;

export function getGlobalToolHandlerRegistry(): ToolHandlerRegistry {
  if (!_globalRegistry) {
    _globalRegistry = new ToolHandlerRegistry();
  }
  return _globalRegistry;
}
