/** 指令／程式碼風險掃描：只做「警告」，不取代使用者核准。純函式，方便測試。 */
export interface RiskFinding { level: 'danger' | 'caution'; reason: string }

const RULES: { re: RegExp; level: 'danger' | 'caution'; reason: string }[] = [
  { re: /\brm\s+(-[a-z]*r[a-z]*f?|-[a-z]*f[a-z]*r)[a-z]*\s+(\/|~|\$HOME|\*|\.\.?)(\s|$)/i, level: 'danger', reason: '遞迴強制刪除根目錄、家目錄或整個目前目錄' },
  { re: /\b(del|rd|rmdir)\b[^\n]*\/s\b[^\n]*(c:\\|%userprofile%|\*)/i, level: 'danger', reason: '遞迴刪除整個磁碟或使用者目錄' },
  { re: /Remove-Item[^\n]*-Recurse[^\n]*(C:\\|\$HOME|~|\*)/i, level: 'danger', reason: '遞迴刪除整個磁碟或使用者目錄' },
  { re: /\b(curl|wget|iwr|Invoke-WebRequest|irm)\b[^\n|]*\|\s*(sudo\s+)?(ba|z)?sh\b|\|\s*(iex|Invoke-Expression)\b/i, level: 'danger', reason: '下載後直接執行（遠端程式碼）' },
  { re: /\b(mkfs|fdisk|diskpart|format\s+[a-z]:)\b|dd\s+[^\n]*of=\/dev\//i, level: 'danger', reason: '格式化或直接覆寫磁碟' },
  { re: /:\(\)\s*\{\s*:\|:&\s*\};:/, level: 'danger', reason: 'Fork 炸彈' },
  { re: /(\.ssh\/|id_rsa|id_ed25519|\.aws\/credentials|\.npmrc|\.git-credentials|\.env\b|secrets?\.json|Login Data|Cookies)/i, level: 'danger', reason: '存取金鑰、憑證或瀏覽器登入資料' },
  { re: /\b(nc|ncat|netcat)\b[^\n]*(-e|-c)\b|\/dev\/tcp\/|bash\s+-i\s*>&/i, level: 'danger', reason: '反向 shell 特徵' },
  { re: /(curl|wget|Invoke-WebRequest|iwr|requests\.post|urllib)[^\n]*(-d|--data|--upload-file|-T|-F|-Method\s+Post)[^\n]*(@|\.ssh|\.env|passwd|credentials)/i, level: 'danger', reason: '疑似把本機檔案上傳到外部' },
  { re: /base64\s+(-d|--decode)[^\n]*\|\s*(ba|z)?sh|FromBase64String[^\n]*(iex|Invoke-Expression)/i, level: 'danger', reason: '解碼後執行（常見混淆手法）' },
  { re: /(crontab|schtasks|reg\s+add[^\n]*\\Run|launchctl|systemctl\s+enable|\.bashrc|\.profile|Startup\\)/i, level: 'caution', reason: '設定開機或排程自動執行（持久化）' },
  { re: /\b(chmod\s+(-R\s+)?7{3}|chown\s+-R|sudo|runas|Set-ExecutionPolicy|setx\s)/i, level: 'caution', reason: '提升權限或變更系統權限／環境' },
  { re: /\b(curl|wget|Invoke-WebRequest|iwr|ssh|scp|ftp|git\s+(clone|push)|pip\s+install|npm\s+(i|install)|requests\.|urllib|socket\.)/i, level: 'caution', reason: '會使用網路' },
  { re: /\b(rm|del|rmdir|Remove-Item|shutil\.rmtree|os\.remove|unlink)\b/i, level: 'caution', reason: '會刪除檔案' },
  { re: /(\bsubprocess\b|os\.system|\beval\(|\bexec\()/i, level: 'caution', reason: '程式內再執行其他指令' },
];

export function scanRisk(text: string): RiskFinding[] {
  const out: RiskFinding[] = [];
  for (const r of RULES) { if (r.re.test(text) && !out.some(o => o.reason === r.reason)) { out.push({ level: r.level, reason: r.reason }); } }
  return out;
}

export function usesNetwork(text: string): boolean { return scanRisk(text).some(f => f.reason === '會使用網路'); }

/** 產生放在核准視窗最前面的警告文字；沒有風險則回傳空字串。 */
export function riskBanner(text: string): string {
  const f = scanRisk(text);
  const danger = f.filter(x => x.level === 'danger');
  if (danger.length) { return `【警告：疑似惡意或高風險行為】\n${danger.map(x => '- ' + x.reason).join('\n')}\n除非您確定要這麼做，否則請拒絕。\n\n`; }
  const caution = f.filter(x => x.level === 'caution');
  return caution.length ? `【注意】${caution.map(x => x.reason).join('、')}\n\n` : '';
}
