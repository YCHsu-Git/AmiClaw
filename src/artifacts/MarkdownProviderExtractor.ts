/**
 * MarkdownProviderExtractor — 增強型 Markdown 上傳
 * 
 * 功能：
 * 1. 掃描 Markdown 內容中的 Provider 資源引用（Jira Key、Confluence links 等）
 * 2. 生成結構化的 Artifact 列表，包含資源元數據
 * 3. 支援異步資源獲取（由 ollama-chat.ts 協調）
 * 
 * 支援的 Provider 資源：
 * - Jira Issue Key：PROJ-123、UOEM2-3476（正則：[A-Z][A-Z0-9]*-\d+）
 * - Confluence：[@confluence](url) 或 [confluence:page-id]
 * - Bitbucket：[@bitbucket](url) 或 [bb:PR-123]
 */

import type { Artifact } from './ArtifactTypes';

export interface ProviderResourceRef {
  type: 'jira' | 'confluence' | 'bitbucket' | 'unknown';
  identifier: string;  // Issue Key、Page ID、PR ID 等
  context: string;     // 原始 Markdown 中的行或句子
  position: { line: number; column: number };
}

export interface EnhancedMarkdownResult {
  originalContent: string;
  extractedResources: ProviderResourceRef[];
  artifacts: Artifact[];
  summary: string;
}

/**
 * 掃描 Markdown 內容，提取 Provider 資源引用。
 * 
 * @param content Markdown 文件內容
 * @param filename 檔名（用於 artifact title）
 * @returns 提取結果
 */
export function extractProviderResources(content: string, filename: string): EnhancedMarkdownResult {
  const lines = content.split('\n');
  const resources: ProviderResourceRef[] = [];
  const artifacts: Artifact[] = [];

  // 正則：Jira Issue Key（如 PROJ-123、UOEM2-3476）
  const jiraKeyRegex = /\b([A-Z][A-Z0-9]*-\d+)\b/g;

  // 正則：Confluence 引用（@confluence(url) 或 [confluence:page-id]）
  const confluenceRegex = /(?:\[@confluence\]\(([^\)]+)\)|(?:\[confluence:([^\]]+)\]))/gi;

  // 正則：Bitbucket 引用（@bitbucket(url) 或 [bb:PR-123]）
  const bitbucketRegex = /(?:\[@bitbucket\]\(([^\)]+)\)|(?:\[bb:([^\]]+)\]))/gi;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    let match;

    // 掃描 Jira Key
    while ((match = jiraKeyRegex.exec(line)) !== null) {
      const issueKey = match[1];
      resources.push({
        type: 'jira',
        identifier: issueKey,
        context: line.trim(),
        position: { line: lineIdx + 1, column: match.index },
      });
    }

    // 掃描 Confluence 引用
    while ((match = confluenceRegex.exec(line)) !== null) {
      const url = match[1] || '';
      const pageId = match[2] || '';
      resources.push({
        type: 'confluence',
        identifier: pageId || url,
        context: line.trim(),
        position: { line: lineIdx + 1, column: match.index },
      });
    }

    // 掃描 Bitbucket 引用
    while ((match = bitbucketRegex.exec(line)) !== null) {
      const url = match[1] || '';
      const prId = match[2] || '';
      resources.push({
        type: 'bitbucket',
        identifier: prId || url,
        context: line.trim(),
        position: { line: lineIdx + 1, column: match.index },
      });
    }
  }

  // 為每個資源建立 Artifact 容器
  // 實際內容由 ollama-chat.ts 透過 jira_fetch / confluence_fetch 等工具異步填充
  for (const resource of resources) {
    const artifactId = `provider-resource-${resource.type}-${resource.identifier}-${Date.now()}`;
    const artifact: Artifact = {
      id: artifactId,
      type: 'html',  // 初始為 HTML 容器，渲染後為具體內容
      title: `${resource.type.toUpperCase()}: ${resource.identifier}`,
      content: `
        <div class="provider-resource-placeholder" data-resource-type="${resource.type}" data-identifier="${resource.identifier}">
          <div class="loading-spinner">⏳ 正在載入 ${resource.type.toUpperCase()} 資源...</div>
          <div class="resource-context"><small>${escapeHtml(resource.context)}</small></div>
        </div>
      `,
      editable: false,
      path: filename,
      createdAt: new Date().toISOString(),
    };
    artifacts.push(artifact);
  }

  // 生成摘要
  const summary = `檔案「${filename}」包含 ${resources.length} 個 Provider 資源（${
    Array.from(new Set(resources.map(r => r.type))).join(', ')
  }）`;

  return {
    originalContent: content,
    extractedResources: resources,
    artifacts,
    summary,
  };
}

/**
 * 為提取的資源生成工具呼叫提示。
 * Agent 可以根據這些提示自動呼叫 jira_fetch、confluence_fetch 等工具。
 */
export function generateResourceFetchPrompt(result: EnhancedMarkdownResult): string {
  const groupedByType = new Map<string, string[]>();

  for (const resource of result.extractedResources) {
    if (!groupedByType.has(resource.type)) {
      groupedByType.set(resource.type, []);
    }
    groupedByType.get(resource.type)!.push(resource.identifier);
  }

  const prompts: string[] = ['已偵測以下 Provider 資源，請逐一取得詳細資訊：'];

  if (groupedByType.has('jira')) {
    prompts.push(
      '\n**Jira Issues**（使用 jira_fetch）：\n' +
      groupedByType.get('jira')!.map(key => `- ${key}`).join('\n')
    );
  }

  if (groupedByType.has('confluence')) {
    prompts.push(
      '\n**Confluence Pages**（使用 confluence_fetch）：\n' +
      groupedByType.get('confluence')!.map(id => `- ${id}`).join('\n')
    );
  }

  if (groupedByType.has('bitbucket')) {
    prompts.push(
      '\n**Bitbucket PRs**（使用 bitbucket_fetch）：\n' +
      groupedByType.get('bitbucket')!.map(id => `- ${id}`).join('\n')
    );
  }

  return prompts.join('\n');
}

/**
 * XSS 防護：轉義 HTML 特殊字符。
 */
function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  };
  return text.replace(/[&<>"']/g, char => map[char]);
}
