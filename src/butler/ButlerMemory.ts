import * as fs from 'fs';
import * as path from 'path';

/**
 * 管家的個性與記憶，存成 AmiClaw 共用記憶目錄中的 Markdown 檔：
 *  - butler-persona.md  個性（可直接編輯）＋ 學到的偏好（重要聯絡人 / 靜音 / 關鍵字 / 語氣）
 *  - butler-notes.md    管家的觀察摘要（只存摘要，不存訊息原文）
 * 因為放在共用記憶目錄，AmiClaw 的 Agent 會透過一般記憶檢索看到它們，使用者或 Agent 也能直接修改，
 * 管家下一輪就會讀到修改後的內容。純 fs，不依賴 vscode。
 */
export const PERSONA_FILE = 'butler-persona.md';
export const NOTES_FILE = 'butler-notes.md';

export type LearnKind = 'vip' | 'mute' | 'keyword' | 'style';
const HEADINGS: Record<LearnKind, string> = {
  vip: '## 重要聯絡人（優先通知）',
  mute: '## 靜音對象（不打擾）',
  keyword: '## 關注關鍵字',
  style: '## 語氣與習慣',
};
const KINDS = Object.keys(HEADINGS) as LearnKind[];
const MAX_PER_SECTION = 40;
const MAX_NOTES = 400;

export const DEFAULT_NAME = '小管家';
export const DEFAULT_WORDING = '稱呼使用者為「您」；語氣正式有禮；不使用表情符號；避免口頭禪與過度客套。';
const DEFAULT_PERSONA = `沈穩、細心、簡潔的個人管家。先講結論，再列重點；不確定就說不確定；不替使用者做決定，涉及對外發送一律先請使用者確認。使用繁體中文與正式敬語。`;

const today = () => new Date().toISOString().slice(0, 10);
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

export class ButlerMemory {
  constructor(private readonly dir: string) {}

  private get personaPath() { return path.join(this.dir, PERSONA_FILE); }
  private get notesPath() { return path.join(this.dir, NOTES_FILE); }

  private render(personality: string, data: Record<LearnKind, Entry[]>, name = DEFAULT_NAME, wording = DEFAULT_WORDING): string {
    const lines = ['---', 'type: preference', 'title: 管家個性與偏好', 'tags: [butler, persona]', `updated: ${today()}`, '---', '', '# 名稱', name.trim(), '', '# 稱呼與用詞', wording.trim(), '', '# 個性（可直接編輯）', personality.trim(), ''];
    for (const k of KINDS) {
      lines.push(HEADINGS[k]);
      for (const e of data[k]) { lines.push(`- ${e.value} ｜ ${e.count} ｜ ${e.last}`); }
      lines.push('');
    }
    return lines.join('\n');
  }

  private parse(): { personality: string; name: string; wording: string; data: Record<LearnKind, Entry[]> } {
    const data = { vip: [], mute: [], keyword: [], style: [] } as Record<LearnKind, Entry[]>;
    let raw = '';
    try { raw = fs.readFileSync(this.personaPath, 'utf8'); } catch { return { personality: DEFAULT_PERSONA, name: DEFAULT_NAME, wording: DEFAULT_WORDING, data }; }
    const body = raw.replace(/^---[\s\S]*?---\s*/, '');
    const sec = (title: string, dflt: string) => {
      const m = body.match(new RegExp('# ' + title + '\\s*\\n([\\s\\S]*?)(?=\\n#|\\s*$)'));
      return m && norm(m[1]) ? m[1].trim() : dflt;
    };
    const name = norm(sec('名稱', DEFAULT_NAME)).slice(0, 30);
    const wording = sec('稱呼與用詞', DEFAULT_WORDING);
    const pm = body.match(/# 個性（可直接編輯）\s*([\s\S]*?)(?=\n## |\s*$)/);
    const personality = norm(pm?.[1] ?? '') ? (pm as RegExpMatchArray)[1].trim() : DEFAULT_PERSONA;
    let cur: LearnKind | undefined;
    for (const line of body.split(/\r?\n/)) {
      const k = KINDS.find(x => line.trim() === HEADINGS[x]);
      if (k) { cur = k; continue; }
      if (line.startsWith('#')) { cur = undefined; continue; }
      if (!cur) { continue; }
      const m = line.match(/^-\s+(.+?)(?:\s*｜\s*(\d+)\s*｜\s*(\S+))?\s*$/);
      if (m) { data[cur].push({ value: norm(m[1]), count: Number(m[2] ?? 1), last: m[3] ?? today() }); }
    }
    return { personality, name, wording, data };
  }

  ensureSeed(): void {
    fs.mkdirSync(this.dir, { recursive: true });
    if (!fs.existsSync(this.personaPath)) {
      fs.writeFileSync(this.personaPath, this.render(DEFAULT_PERSONA, { vip: [], mute: [], keyword: [], style: [] }), 'utf8');
    }
  }

  /** 記下一個偏好：重複出現會累加次數（越常出現越重要），超出上限時淘汰最少、最舊的。 */
  learn(kind: LearnKind, value: string): void {
    const v = norm(value).slice(0, 80);
    if (!v) { return; }
    this.ensureSeed();
    const { personality, name, wording, data } = this.parse();
    // vip 與 mute 互斥：新學到的覆蓋舊的
    if (kind === 'vip') { data.mute = data.mute.filter(e => e.value.toLowerCase() !== v.toLowerCase()); }
    if (kind === 'mute') { data.vip = data.vip.filter(e => e.value.toLowerCase() !== v.toLowerCase()); }
    const list = data[kind];
    const hit = list.find(e => e.value.toLowerCase() === v.toLowerCase());
    if (hit) { hit.count += 1; hit.last = today(); } else { list.push({ value: v, count: 1, last: today() }); }
    list.sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
    data[kind] = list.slice(0, MAX_PER_SECTION);
    fs.writeFileSync(this.personaPath, this.render(personality, data, name, wording), 'utf8');
  }

  /** 直接設定名稱 / 用詞 / 個性（供指令使用；也可以直接編輯檔案）。 */
  setProfile(p: { name?: string; wording?: string; personality?: string }): void {
    this.ensureSeed();
    const cur = this.parse();
    fs.writeFileSync(this.personaPath, this.render(p.personality?.trim() || cur.personality, cur.data, p.name?.trim() || cur.name, p.wording?.trim() || cur.wording), 'utf8');
  }

  get filePath(): string { return this.personaPath; }

  /** 每次都重新讀檔，使用者或 Agent 直接改檔案也會立刻生效。 */
  read(): { name: string; wording: string; personality: string; vip: string[]; mute: string[]; keyword: string[]; style: string[] } {
    const { personality, name, wording, data } = this.parse();
    const v = (k: LearnKind) => data[k].map(e => e.value);
    return { name, wording, personality, vip: v('vip'), mute: v('mute'), keyword: v('keyword'), style: v('style') };
  }

  /** 組成給模型的「個性與偏好」提示片段（含最近觀察摘要）。 */
  promptSection(recentN = 12): string {
    const p = this.read();
    const parts = [`【你的名字】${p.name}`, `【稱呼與用詞】${p.wording}`, `【管家個性】${p.personality}`];
    if (p.vip.length) { parts.push(`【重要聯絡人】${p.vip.join('、')}`); }
    if (p.mute.length) { parts.push(`【靜音對象】${p.mute.join('、')}`); }
    if (p.keyword.length) { parts.push(`【關注關鍵字】${p.keyword.join('、')}`); }
    if (p.style.length) { parts.push(`【語氣與習慣】${p.style.join('；')}`); }
    const notes = this.recentNotes(recentN);
    if (notes.length) { parts.push('【近期觀察（摘要）】\n' + notes.join('\n')); }
    return parts.join('\n');
  }

  addNote(tag: string, summary: string, now = new Date()): void {
    const s = norm(summary).slice(0, 300);
    if (!s) { return; }
    fs.mkdirSync(this.dir, { recursive: true });
    const stamp = now.toISOString().slice(0, 16).replace('T', ' ');
    let lines: string[] = [];
    try { lines = fs.readFileSync(this.notesPath, 'utf8').split(/\r?\n/).filter(l => l.startsWith('- ')); } catch { /* 新檔 */ }
    lines.push(`- ${stamp} [${tag}] ${s}`);
    if (lines.length > MAX_NOTES) { lines = lines.slice(-MAX_NOTES); }
    const head = ['---', 'type: context', 'title: 管家觀察摘要', 'tags: [butler, notes]', `updated: ${today()}`, '---', '', '# 管家觀察摘要（僅摘要，不含訊息原文）', ''];
    fs.writeFileSync(this.notesPath, head.concat(lines, ['']).join('\n'), 'utf8');
  }

  recentNotes(n: number): string[] {
    try { return fs.readFileSync(this.notesPath, 'utf8').split(/\r?\n/).filter(l => l.startsWith('- ')).slice(-n); } catch { return []; }
  }
}

interface Entry { value: string; count: number; last: string }
