// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
// ArtifactTypes — Data models for rendering artifacts in Webview.

/**
 * Supported artifact types for rendering in the Webview.
 * - 'markdown': Rendered as formatted Markdown (headings, lists, tables, code blocks)
 * - 'mermaid': Rendered as Mermaid diagram (flowchart, sequence, etc.)
 * - 'code': Rendered as syntax-highlighted source code with language-specific styling
 * - 'html': Raw HTML (with CSP restrictions in Webview)
 */
export type ArtifactType = 'markdown' | 'mermaid' | 'code' | 'html';

/**
 * Artifact metadata — describes a single artifact to be rendered in Webview.
 */
export interface Artifact {
  /** Unique artifact ID — typically UUID or hash-based to prevent duplicates. */
  id: string;

  /** Artifact type: markdown | mermaid | code | html */
  type: ArtifactType;

  /** Display title for the artifact (optional). */
  title?: string;

  /** The content to render — raw Markdown, Mermaid syntax, source code, or HTML. */
  content: string;

  /** For code artifacts: language identifier (ts, js, python, bash, etc.) */
  language?: string;

  /** Whether the artifact is user-editable in the Webview (default: false). */
  editable?: boolean;

  /** Optional: File path or resource URI associated with this artifact. */
  path?: string;

  /** Optional: Creation timestamp (ISO string). */
  createdAt?: string;

  /** Optional: Flag to auto-scroll to this artifact when rendered. */
  autofocus?: boolean;
}

/**
 * Message enhancement: Extend ChatMessage to include optional artifacts.
 * (Use this when sending artifacts through Webview messages.)
 */
export interface ArtifactMessage {
  type: 'artifact';
  artifact: Artifact;
}

/**
 * Artifact rendering options — controls how artifacts are displayed.
 */
export interface ArtifactRenderOptions {
  /** Theme: 'light' | 'dark' | 'auto' (default: 'auto') */
  theme?: 'light' | 'dark' | 'auto';

  /** Enable syntax highlighting for code blocks (default: true) */
  enableHighlighting?: boolean;

  /** Enable interactive features (copy, expand, etc.) (default: true) */
  enableInteractive?: boolean;

  /** Max height for artifact container in px (0 = unlimited, default: 600) */
  maxHeight?: number;

  /** Whether to lazy-load large artifacts (default: true) */
  lazyLoad?: boolean;
}
