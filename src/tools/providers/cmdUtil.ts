// Copyright (c) 2026 YCHsu. All rights reserved.
// Licensed under the MIT License.

/**
 * 判斷 exec 的失敗是否代表「找不到這個執行檔」（用來在 py / python / python3 之間依序回退）。
 *
 * exec 預設經過 shell：缺少 `py` 時不會得到 ENOENT，而是 shell 的結束碼
 * （Windows cmd = 9009、POSIX sh = 127）與「is not recognized / command not found」訊息。
 * 舊版只檢查 ENOENT，沒有 `py` launcher 的 Windows 上所有 Python 工具都直接失敗而不會試 `python`。
 */
export function isCommandNotFound(err: unknown, stderr?: string | Buffer): boolean {
  if (!err) { return false; }
  const e = err as { code?: string | number; message?: string };
  if (e.code === 'ENOENT' || e.code === 127 || e.code === 9009) { return true; }
  const text = `${String(stderr ?? '')} ${String(e.message ?? '')}`;
  return /is not recognized as an internal or external command|command not found|不是內部或外部命令/i.test(text);
}
