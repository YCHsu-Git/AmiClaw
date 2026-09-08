// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
// Shared chat protocol types — imported by ollama-chat.ts and all provider modules.

/**
 * Artifact: Structured content for rendering in Webview (Markdown, Mermaid, code, etc).
 */
export interface Artifact {
  id: string;
  type: 'markdown' | 'mermaid' | 'code' | 'html';
  title?: string;
  content: string;
  language?: string;  // For code artifacts
  editable?: boolean;
  path?: string;
  createdAt?: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  thinking?: string;
  tool_calls?: Array<{ id?: string; function: { name: string; arguments: Record<string, unknown> | string } }>;
  tool_call_id?: string;
  images?: string[];
  artifacts?: Artifact[];  // Optional artifacts attached to this message
  truncated?: boolean;
}

export type ThinkingLevel = 'off' | 'low' | 'medium' | 'high' | 'max';
