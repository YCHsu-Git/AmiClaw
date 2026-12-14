/**
 * TeamContextStore — teamscontext.md 的時間戳記與附加寫入。
 *
 * 抽出動機（見 ClaudeToDo.md §19.5 異味 6）：
 *   discussion / agent / manager 三個 mode 各有一份「讀既有 → 加分隔線 → 寫」的持久化邏輯。
 *   三者 entry 格式與 UI 訊息不同（留各 mode），唯一可安全共用的是時間戳記 + 附加寫入。
 *
 * ⚠️ 既有行為差異已忠實保留：
 *   - discussion / manager 使用 **掃描時的記憶體快取**（傳入 existingContent，空字串=新檔不加分隔線）。
 *   - agent 於寫入當下 **重新讀檔**（省略 existingContent）：讀到就加分隔線（即使內容為空），讀不到則為空。
 */
import * as vscode from 'vscode';

/** teamscontext.md 紀錄時間戳記（`YYYY-MM-DD HH:MM:SS`）。 */
export function teamContextTimestamp(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * 把一筆 entry 附加到 teamscontext.md（既有內容 + 分隔線 + 新 entry）。
 *
 * @param ctxPath teamscontext.md 的絕對路徑
 * @param entryMarkdown 已組裝好的 entry（含標題與內文，格式由呼叫端負責）
 * @param existingContent 既有內容快取；傳入時：非空才加分隔線（discussion / manager）。
 *   省略（undefined）時改從磁碟重新讀取（agent）：讀到就加分隔線，讀不到（新檔）則為空。
 */
export async function appendTeamContext(
  ctxPath: string,
  entryMarkdown: string,
  existingContent?: string
): Promise<void> {
  // 一律在寫入當下重新讀檔：先前 discussion / manager 用「掃描時的記憶體快取」，
  // 討論進行期間使用者（或其他程序）對 teamscontext.md 的編輯會被舊內容整個覆蓋。
  // 磁碟讀不到時才退回呼叫端提供的快取。
  let existing = '';
  try {
    existing = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(ctxPath))).toString('utf-8').trim();
  } catch {
    existing = (existingContent ?? '').trim();
  }
  let combined = (existing ? `${existing}\n\n---\n\n` : '') + entryMarkdown;
  // 檔案只增不減會讓每次掃描都把越來越大的紀錄塞進所有 worker：超過上限時丟掉最舊的區段
  const MAX_FILE_CHARS = 200_000;
  if (combined.length > MAX_FILE_CHARS) {
    const sections = combined.split('\n\n---\n\n');
    while (sections.length > 1 && sections.join('\n\n---\n\n').length > MAX_FILE_CHARS) { sections.shift(); }
    combined = sections.join('\n\n---\n\n');
  }
  await vscode.workspace.fs.writeFile(vscode.Uri.file(ctxPath), Buffer.from(combined, 'utf-8'));
}
