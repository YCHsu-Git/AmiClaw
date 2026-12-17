import * as fs from 'fs';
import * as path from 'path';

/**
 * 檔案還原點：Agent 每次修改、刪除、搬移檔案「之前」先備份原內容，之後可整批或單檔還原。
 * 還原本身也會先備份現況（「還原前」還原點），所以還原也能反悔。
 * 純 Node fs（不依賴 vscode），方便測試。注意：只涵蓋檔案工具；shell 指令造成的變更無法追蹤。
 */
export interface CheckpointEntry {
  path: string;          // 絕對路徑
  existed: boolean;      // 修改前是否存在（false = Agent 新建的檔案，還原時刪除）
  isDir: boolean;
  blob?: string;         // 備份位置（相對於 run 目錄）
  skipped?: string;      // 沒有備份的原因（太大等）
}
export interface CheckpointRun { id: string; ts: number; label: string; entries: CheckpointEntry[] }

export interface CheckpointOptions { maxRuns?: number; maxFileBytes?: number; maxRunBytes?: number; idleGapMs?: number }

export class FileCheckpointStore {
  private current?: CheckpointRun;
  private currentBytes = 0;
  private lastTrackAt = 0;
  private readonly seen = new Set<string>();
  private readonly o: Required<CheckpointOptions>;

  constructor(private readonly baseDir: string, opts: CheckpointOptions = {}) {
    this.o = { maxRuns: 30, maxFileBytes: 20 * 1024 * 1024, maxRunBytes: 200 * 1024 * 1024, idleGapMs: 10 * 60_000, ...opts };
    fs.mkdirSync(baseDir, { recursive: true });
  }

  /** 開始新的一組還原點（通常對應一次 Agent 任務）。沒有任何變更的空組不會留下。 */
  beginRun(label: string): void {
    this.finalize();
    const ts = Date.now();
    this.current = { id: `${ts}-${Math.random().toString(36).slice(2, 6)}`, ts, label: label.replace(/\s+/g, ' ').trim().slice(0, 80) || '(未命名)', entries: [] };
    this.currentBytes = 0;
    this.seen.clear();
  }

  private runDir(id: string): string { return path.join(this.baseDir, id); }

  private finalize(): void {
    if (this.current && this.current.entries.length === 0) { fs.rmSync(this.runDir(this.current.id), { recursive: true, force: true }); }
    this.current = undefined;
  }

  private save(run: CheckpointRun): void {
    fs.mkdirSync(this.runDir(run.id), { recursive: true });
    fs.writeFileSync(path.join(this.runDir(run.id), 'manifest.json'), JSON.stringify(run), 'utf8');
  }

  private static sizeOf(p: string): number {
    const st = fs.statSync(p);
    if (!st.isDirectory()) { return st.size; }
    let total = 0;
    for (const e of fs.readdirSync(p)) { total += FileCheckpointStore.sizeOf(path.join(p, e)); }
    return total;
  }

  /** 在修改 absPath 之前呼叫。同一組內同一路徑只備份第一次（最原始的內容）。 */
  track(absPath: string): void {
    const now = Date.now();
    if (!this.current || now - this.lastTrackAt > this.o.idleGapMs) { this.beginRun(this.current?.label ?? 'Agent 修改'); }
    this.lastTrackAt = now;
    const run = this.current as CheckpointRun;
    const key = path.resolve(absPath);
    if (this.seen.has(key)) { return; }
    this.seen.add(key);

    const entry: CheckpointEntry = { path: key, existed: false, isDir: false };
    if (fs.existsSync(key)) {
      entry.existed = true;
      try {
        entry.isDir = fs.statSync(key).isDirectory();
        const size = FileCheckpointStore.sizeOf(key);
        if (size > this.o.maxFileBytes || this.currentBytes + size > this.o.maxRunBytes) {
          entry.skipped = `太大（${Math.round(size / 1048576)} MB），未備份`;
        } else {
          const blob = path.join('blobs', String(run.entries.length));
          fs.mkdirSync(path.join(this.runDir(run.id), 'blobs'), { recursive: true });
          fs.cpSync(key, path.join(this.runDir(run.id), blob), { recursive: true });
          entry.blob = blob;
          this.currentBytes += size;
        }
      } catch (e) { entry.skipped = `備份失敗：${e instanceof Error ? e.message : String(e)}`; }
    }
    run.entries.push(entry);
    this.save(run);
    this.prune();
  }

  listRuns(): CheckpointRun[] {
    const out: CheckpointRun[] = [];
    for (const d of fs.existsSync(this.baseDir) ? fs.readdirSync(this.baseDir) : []) {
      try { out.push(JSON.parse(fs.readFileSync(path.join(this.baseDir, d, 'manifest.json'), 'utf8')) as CheckpointRun); } catch { /* 損毀的略過 */ }
    }
    return out.sort((a, b) => b.ts - a.ts);
  }

  private prune(): void {
    const runs = this.listRuns();
    for (const r of runs.slice(this.o.maxRuns)) {
      if (r.id !== this.current?.id) { fs.rmSync(this.runDir(r.id), { recursive: true, force: true }); }
    }
  }

  /** 還原指定組（可只還原部分路徑）。會先把「現況」備份成新的一組，讓還原也能反悔。 */
  restore(runId: string, only?: string[]): { restored: string[]; failed: { path: string; reason: string }[]; undoRunId?: string } {
    const run = this.listRuns().find(r => r.id === runId);
    if (!run) { return { restored: [], failed: [{ path: '', reason: '找不到這組還原點' }] }; }
    const wanted = only ? new Set(only.map(p => path.resolve(p))) : undefined;
    const targets = run.entries.filter(e => !wanted || wanted.has(e.path));
    this.beginRun(`還原前的自動備份（${run.label}）`);
    const undoRunId = this.current?.id;
    const restored: string[] = [];
    const failed: { path: string; reason: string }[] = [];
    for (const e of targets) {
      try {
        if (e.existed && !e.blob) { failed.push({ path: e.path, reason: e.skipped ?? '沒有備份' }); continue; }
        this.track(e.path);                                   // 先備份現況
        if (e.existed && e.blob) {
          fs.rmSync(e.path, { recursive: true, force: true });
          fs.mkdirSync(path.dirname(e.path), { recursive: true });
          fs.cpSync(path.join(this.runDir(run.id), e.blob), e.path, { recursive: true });
        } else {
          fs.rmSync(e.path, { recursive: true, force: true }); // Agent 新建的檔案：刪除
        }
        restored.push(e.path);
      } catch (err) { failed.push({ path: e.path, reason: err instanceof Error ? err.message : String(err) }); }
    }
    const hadChanges = (this.current?.entries.length ?? 0) > 0;
    this.finalize();
    return { restored, failed, undoRunId: hadChanges ? undoRunId : undefined };
  }
}

let store: FileCheckpointStore | undefined;
export function setFileCheckpoints(s: FileCheckpointStore | undefined): void { store = s; }
export function getFileCheckpoints(): FileCheckpointStore | undefined { return store; }
/** 供工具使用：失敗不得影響原本的操作 */
export function trackBeforeWrite(absPath: string): void { try { store?.track(absPath); } catch { /* 備份失敗不阻擋工具 */ } }
