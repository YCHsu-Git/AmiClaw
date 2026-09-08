/**
 * ToolHandler 模組導出與整合
 */

import { DevOpsHandler } from './DevOpsHandler';
import { ExecutionHandler } from './ExecutionHandler';
import { FileSystemHandler } from './FileSystemHandler';
import { SearchHandler } from './SearchHandler';
import { ToolHandlerRegistry } from './ToolHandlerRegistry';
import { VersionControlHandler } from './VersionControlHandler';

export { ToolHandler, ToolCategory } from './ToolHandler';
export type { ToolMetadata, ToolPermissionClassification, ValidationResult, ToolExecutionResult } from './ToolHandler';

export { ToolHandlerRegistry, getGlobalToolHandlerRegistry } from './ToolHandlerRegistry';

export { FileSystemHandler } from './FileSystemHandler';
export { VersionControlHandler } from './VersionControlHandler';
export { ExecutionHandler } from './ExecutionHandler';
export { SearchHandler } from './SearchHandler';
export { DevOpsHandler } from './DevOpsHandler';

/**
 * 快速初始化所有核心處理器
 * 
 * @returns 已註冊所有五個核心模組的 ToolHandlerRegistry
 */
export function initializeCoreHandlers(): ToolHandlerRegistry {
  const registry = new ToolHandlerRegistry();

  registry.register(new FileSystemHandler());
  registry.register(new VersionControlHandler());
  registry.register(new ExecutionHandler());
  registry.register(new SearchHandler());
  registry.register(new DevOpsHandler());

  return registry;
}
