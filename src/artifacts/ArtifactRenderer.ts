// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.
// ArtifactRenderer — Markdown, Mermaid, and code rendering engine for Webview.

import { Artifact, ArtifactRenderOptions } from './ArtifactTypes';

/**
 * Escapes HTML special characters to prevent XSS.
 */
function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  };
  return text.replace(/[&<>"']/g, char => map[char]);
}

/**
 * Simple Markdown to HTML converter (minimal safe subset).
 * Supports: headings, bold, italic, code blocks, inline code, lists, links.
 */
export function renderMarkdown(md: string, _opts?: ArtifactRenderOptions): string {
  let html = md
    // Escape HTML first to prevent injection
    .split('\n')
    .map(line => {
      // Headings
      if (line.match(/^#{1,6}\s/)) {
        const level = line.match(/^#+/)![0].length;
        const text = line.slice(level + 1).trim();
        return `<h${level}>${escapeHtml(text)}</h${level}>`;
      }
      // Horizontal rule
      if (line.match(/^(-{3,}|\*{3,}|_{3,})$/)) {
        return '<hr style="border:none;border-top:1px solid rgba(128,128,128,0.2);margin:12px 0">';
      }
      // Bold and italic
      let processed = escapeHtml(line);
      processed = processed.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      processed = processed.replace(/\*(.+?)\*/g, '<em>$1</em>');
      processed = processed.replace(/__(.+?)__/g, '<strong>$1</strong>');
      processed = processed.replace(/_(.+?)_/g, '<em>$1</em>');
      // Inline code
      processed = processed.replace(/`([^`]+)`/g, '<code style="background:rgba(128,128,128,0.1);padding:2px 6px;border-radius:3px;font-family:monospace;font-size:0.9em;">$1</code>');
      // Links
      // 只允許 http(s) / mailto 連結：先前 href 直接帶入，`[x](javascript:...)` 會變成可執行的連結
      processed = processed.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m: string, label: string, href: string) =>
        /^(https?:\/\/|mailto:)/i.test(href.trim().replace(/&amp;/g, '&'))
          ? `<a href="${href.replace(/"/g, '&quot;')}" style="color:var(--vscode-textLink-foreground,#4fc1ff);">${label}</a>`
          : label);
      return `<p>${processed}</p>`;
    })
    .join('\n');

  // Code blocks
  html = html.replace(/```([a-z0-9]*)\n([\s\S]*?)```/gm, (_match, lang, code) => {
    const highlighted = escapeHtml(code.trim());
    return `<pre style="background:rgba(0,0,0,0.2);padding:10px 12px;border-radius:6px;overflow-x:auto;border:1px solid rgba(128,128,128,0.12);margin:8px 0;"><code style="font-family:Consolas,'Courier New',monospace;font-size:0.85em;">${highlighted}</code></pre>`;
  });

  // Tables (simple support)
  html = html.replace(/^\|(.+)\|$/gm, (_match) => {
    // Very basic: just wrap in <table> — full parsing is complex
    return `<table style="border-collapse:collapse;margin:8px 0;width:100%;"><tr><td>${escapeHtml(_match)}</td></tr></table>`;
  });

  // Blockquotes
  html = html.replace(/^&gt; (.*)$/gm, '<blockquote style="border-left:3px solid rgba(128,128,128,0.3);padding-left:12px;margin:8px 0;opacity:0.85;">$1</blockquote>');

  // Unordered lists
  html = html.replace(/^[-*]\s+(.*)$/gm, '<li style="margin-left:20px;">$1</li>');
  html = html.replace(/(<li[^>]*>.*<\/li>)/s, '<ul style="margin:8px 0;">$1</ul>');

  // Ordered lists
  html = html.replace(/^\d+\.\s+(.*)$/gm, '<li style="margin-left:20px;">$1</li>');

  return `<div style="line-height:1.6;word-wrap:break-word;">${html}</div>`;
}

/**
 * Renders Mermaid syntax as an embedded diagram container.
 * (Actual rendering delegated to mermaid.js runtime in Webview.)
 */
export function renderMermaid(mermaidSyntax: string, _opts?: ArtifactRenderOptions): string {
  const escaped = escapeHtml(mermaidSyntax);
  return `
    <div class="mermaid" style="display:flex;justify-content:center;padding:16px;background:rgba(128,128,128,0.04);border-radius:8px;border:1px solid rgba(128,128,128,0.12);overflow:auto;">
      <pre style="margin:0;font-size:0.75em;white-space:pre-wrap;word-break:break-all;opacity:0.7;">${escaped}</pre>
      <script async type="module">
        import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.esm.min.mjs';
        mermaid.initialize({ startOnLoad: true, theme: 'default' });
        mermaid.contentLoaded();
      </script>
    </div>
  `;
}

/**
 * Simple syntax highlighting for common languages.
 */
function highlightCode(code: string, language: string): string {
  const escaped = escapeHtml(code);

  // Keywords by language
  const keywords: Record<string, RegExp> = {
    ts: /\b(interface|type|class|function|const|let|var|import|export|async|await|return|if|else|for|while)\b/g,
    js: /\b(function|const|let|var|import|export|async|await|return|if|else|for|while)\b/g,
    python: /\b(def|class|import|from|if|else|for|while|return|async|await)\b/g,
    bash: /\b(if|then|else|fi|for|while|do|done|function)\b/g,
  };

  let highlighted = escaped;
  const kwRegex = keywords[language] || keywords.ts;
  if (kwRegex) {
    highlighted = highlighted.replace(kwRegex, '<span style="color:#569cd6;">$1</span>');
  }

  // Strings
  highlighted = highlighted.replace(/(['"])([^'"]*)\1/g, '<span style="color:#ce9178;">$1$2$1</span>');

  // Comments
  highlighted = highlighted.replace(/\/\/(.*)$/gm, '<span style="color:#6a9955;">\/\/$1</span>');

  // Numbers
  highlighted = highlighted.replace(/\b(\d+)\b/g, '<span style="color:#b5cea8;">$1</span>');

  return highlighted;
}

/**
 * Renders source code with optional syntax highlighting.
 */
export function renderCode(code: string, language: string = 'text', opts?: ArtifactRenderOptions): string {
  const highlighted = opts?.enableHighlighting !== false ? highlightCode(code, language) : escapeHtml(code);
  const lang = language || 'text';
  return `
    <div style="position:relative;background:rgba(0,0,0,0.15);border:1px solid rgba(128,128,128,0.12);border-radius:6px;overflow:hidden;">
      <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 10px;background:rgba(128,128,128,0.08);border-bottom:1px solid rgba(128,128,128,0.1);font-size:11px;color:rgba(128,128,128,0.8);">
        <span>${escapeHtml(lang)}</span>
        <button class="copy-btn" data-copy="${escapeHtml(code).replace(/"/g, '&quot;')}" style="background:none;border:none;padding:2px 6px;cursor:pointer;color:inherit;opacity:0.6;border-radius:3px;">📋</button>
      </div>
      <pre style="margin:0;padding:10px 12px;overflow-x:auto;font-family:Consolas,'Courier New',monospace;font-size:0.85em;line-height:1.5;"><code>${highlighted}</code></pre>
    </div>
  `;
}

/**
 * Main artifact renderer — dispatches to appropriate renderer based on type.
 */
export function renderArtifact(artifact: Artifact, opts?: ArtifactRenderOptions): string {
  const wrapper = `
    <div class="artifact-container" data-artifact-id="${artifact.id}" style="margin:12px 0;padding:12px;background:rgba(128,128,128,0.04);border:1px solid rgba(128,128,128,0.12);border-radius:8px;overflow:auto;${opts?.maxHeight ? `max-height:${opts.maxHeight}px;` : ''}">
      ${artifact.title ? `<div style="font-weight:700;font-size:0.95em;margin-bottom:8px;padding-bottom:6px;border-bottom:1px solid rgba(128,128,128,0.1);">${escapeHtml(artifact.title)}</div>` : ''}
      <div class="artifact-content">
        ${
          artifact.type === 'markdown'
            ? renderMarkdown(artifact.content, opts)
            : artifact.type === 'mermaid'
            ? renderMermaid(artifact.content, opts)
            : artifact.type === 'code'
            ? renderCode(artifact.content, artifact.language || 'text', opts)
            : `<div>${escapeHtml(artifact.content)}</div>`
        }
      </div>
      ${
        artifact.editable
          ? `<div style="margin-top:8px;padding-top:8px;border-top:1px solid rgba(128,128,128,0.1);"><button style="padding:4px 8px;font-size:11px;background:rgba(128,128,128,0.15);border:1px solid rgba(128,128,128,0.25);border-radius:3px;cursor:pointer;" onclick="alert('Edit mode not yet implemented')">✏️ Edit</button></div>`
          : ''
      }
    </div>
  `;
  return wrapper;
}

/**
 * Batch render multiple artifacts.
 */
export function renderArtifacts(artifacts: Artifact[], opts?: ArtifactRenderOptions): string {
  return artifacts.map(artifact => renderArtifact(artifact, opts)).join('\n');
}
