/**
 * ToDoIntegration — ToDo 系統與 Agent 執行流程的整合層
 * 
 * 職責：
 * 1. 在 ollama-chat.ts 中追蹤當前 ToDo 任務
 * 2. 將 Agent 的執行進度同步到 ToDoManager
 * 3. 管理任務完成回調
 */

import type { ToDoTask, ToDoTaskStatus } from './ToDoManager';

export interface ToDoExecutionContext {
  taskId: string;
  prompt: string;
  startTime: number;
  isRunning: boolean;
  accumulatedResponse: string;
}

export class ToDoIntegration {
  private _currentTask?: ToDoExecutionContext;
  private _onTaskUpdated?: (task: ToDoExecutionContext) => void;
  private _onTaskCompleted?: (task: ToDoExecutionContext, finalResponse: string) => void;

  /**
   * 開始執行 ToDo 任務
   */
  startTask(taskId: string, prompt: string): void {
    this._currentTask = {
      taskId,
      prompt,
      startTime: Date.now(),
      isRunning: true,
      accumulatedResponse: '',
    };
  }

  /**
   * 累積任務進度
   */
  appendResponse(text: string): void {
    if (this._currentTask) {
      this._currentTask.accumulatedResponse += text;
      this._onTaskUpdated?.(this._currentTask);
    }
  }

  /**
   * 完成任務
   */
  completeTask(): ToDoExecutionContext | undefined {
    if (this._currentTask) {
      const task = { ...this._currentTask, isRunning: false };
      this._onTaskCompleted?.(task, task.accumulatedResponse);
      this._currentTask = undefined;
      return task;
    }
    return undefined;
  }

  /**
   * 取消任務
   */
  cancelTask(): void {
    if (this._currentTask) {
      this._currentTask.isRunning = false;
    }
  }

  /**
   * 獲取當前任務
   */
  getCurrentTask(): ToDoExecutionContext | undefined {
    return this._currentTask;
  }

  /**
   * 檢查是否有進行中的 ToDo 任務
   */
  isTaskRunning(): boolean {
    return this._currentTask?.isRunning ?? false;
  }

  /**
   * 註冊監聽器
   */
  onTaskUpdated(callback: (task: ToDoExecutionContext) => void): void {
    this._onTaskUpdated = callback;
  }

  onTaskCompleted(callback: (task: ToDoExecutionContext, finalResponse: string) => void): void {
    this._onTaskCompleted = callback;
  }

  /**
   * 獲取執行時長（秒）
   */
  getElapsedSeconds(): number {
    if (!this._currentTask) return 0;
    return (Date.now() - this._currentTask.startTime) / 1000;
  }
}
