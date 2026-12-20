import * as vscode from 'vscode';

/**
 * 判斷哪些整合「有在使用」。沒用到的整合，其工具說明不放進系統提示、其工具定義也不送給模型，
 * 以節省 token。需要時模型仍可用 search_tools 找到工具；設定一填好，下一次請求就會自動納入。
 */
export interface IntegrationFlags { jira: boolean; jenkins: boolean; whatsapp: boolean }

let flags: IntegrationFlags = { jira: true, jenkins: true, whatsapp: true }; // 尚未偵測前保守地全開

const hasSet = (cfg: vscode.WorkspaceConfiguration, key: string): boolean => {
  const i = cfg.inspect<unknown>(key);
  const v = i?.workspaceFolderValue ?? i?.workspaceValue ?? i?.globalValue;
  return v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);
};

export async function refreshIntegrationFlags(): Promise<IntegrationFlags> {
  const cfg = vscode.workspace.getConfiguration('amiAiClaw');
  let cmds: string[] = [];
  try { cmds = await vscode.commands.getCommands(true); } catch { /* ignore */ }
  const jenkinsCmd = cfg.get<string>('jenkinsBuildCommand', '');
  flags = {
    jira: hasSet(cfg, 'jiraBaseUrl') || hasSet(cfg, 'jiraPat') || !!vscode.extensions.getExtension('atlassian.atlascode'),
    jenkins: hasSet(cfg, 'jenkinsUrl') || hasSet(cfg, 'jenkinsToken') || (!!jenkinsCmd && cmds.includes(jenkinsCmd)),
    whatsapp: hasSet(cfg, 'whatsappAccessToken') || hasSet(cfg, 'waAgentAllowedSenders') || hasSet(cfg, 'waAgentModel'),
  };
  return flags;
}
export function getIntegrationFlags(): IntegrationFlags { return flags; }

/** 依旗標移除不使用的整合工具定義。 */
export function filterToolsByIntegration<T extends { function?: { name?: string } }>(tools: T[]): T[] {
  const f = flags;
  return tools.filter(t => {
    const n = t.function?.name ?? '';
    if (!f.jira && /^(jira_|bb_|rovo_)/.test(n)) { return false; }
    if (!f.jenkins && /^jenkins_/.test(n)) { return false; }
    if (!f.whatsapp && /^whatsapp_/.test(n)) { return false; }
    return true;
  });
}

/** 依旗標移除系統提示「工具總覽」中的整合區段（以「### 」標題為界）。 */
export function trimOverview(overview: string): string {
  const f = flags;
  const drop: string[] = [];
  if (!f.jira) { drop.push('🎫 Jira / Atlassian'); }
  if (!f.jenkins) { drop.push('🛠️ Jenkins'); }
  if (!f.whatsapp) { drop.push('💬 WhatsApp'); }
  if (!drop.length) { return overview; }
  const parts = overview.split(/\n(?=### )/);
  return parts.filter(p => !drop.some(d => p.startsWith('### ' + d))).join('\n');
}
