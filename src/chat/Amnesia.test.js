/**
 * Amnesia regression tests (phase C): token estimation, num_ctx, Chinese memory recall,
 * session-notes merge, microcompact, session isolation.
 * Run via: npm test   (requires `npm run compile` first — loads ../../out/*)
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('module');

// ── vscode stub：workspace = 暫存資料夾，設定讀取回傳預設值（可被 _cfg 覆蓋）──────────────
const WS = fs.mkdtempSync(path.join(os.tmpdir(), 'amiclaw-test-ws-'));
let _cfg = {};
const vscodeStub = {
  workspace: {
    workspaceFolders: [{ uri: { fsPath: WS } }],
    getConfiguration: () => ({ get: (k, d) => (k in _cfg ? _cfg[k] : d) }),
    getWorkspaceFolder: () => undefined,
    textDocuments: [],
  },
  window: { activeTextEditor: undefined, terminals: [] },
};
const _originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'vscode') return vscodeStub;
  return _originalLoad.apply(this, arguments);
};

const { estimateTokens } = require('../../out/providers/ProviderUtils');
const { getOllamaOptions, getConfiguredNumCtx } = require('../../out/providers/OllamaApiClient');
const { tokenizeQuery, findRelevantMemories } = require('../../out/memdir/findRelevantMemories');
const { executeExtractMemories } = require('../../out/services/extractMemories/extractMemories');
const notes = require('../../out/services/SessionNotes');
const { AgentExecutor } = require('../../out/chat/AgentExecutor');

test('estimateTokens: CJK and code are no longer underestimated', () => {
  // 舊版：ASCII 0.25 / CJK 1 → 100 個中文字只算 100 token、300 字元的 JSON 只算 75
  assert.ok(estimateTokens('中'.repeat(100)) >= 150, 'CJK should be ~1.5 token/char');
  assert.ok(estimateTokens('a'.repeat(300)) >= 100, 'ASCII should be ~3 chars/token');
  assert.equal(estimateTokens(''), 0);
});

test('num_ctx: configured value is sent as options, 0 disables the override', () => {
  _cfg = {};
  assert.equal(getConfiguredNumCtx(), 131072);
  assert.deepEqual(getOllamaOptions(), { options: { num_ctx: 131072 } });
  _cfg = { numCtx: 65536 };
  assert.deepEqual(getOllamaOptions(), { options: { num_ctx: 65536 } });
  _cfg = { numCtx: 0 };
  assert.deepEqual(getOllamaOptions(), {});
  _cfg = { numCtx: 100 }; // 低於下限視為不覆寫
  assert.deepEqual(getOllamaOptions(), {});
  _cfg = {};
});

test('tokenizeQuery: Chinese queries produce bigram tokens (old /\\W+/ split produced none)', () => {
  const t = tokenizeQuery('請幫我修改 WhatsApp 白名單設定');
  assert.ok(t.includes('白名'), 'bigram');
  assert.ok(t.includes('設定'), 'bigram');
  assert.ok(t.includes('whatsapp'), 'latin word');
  assert.ok(t.length > 5);
});

test('findRelevantMemories: Chinese recall works; MEMORY.md / session-notes are excluded; unrelated files are not injected', async () => {
  const dir = path.join(WS, '.amiclaw', 'memory');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'MEMORY.md'), '# Memory Index\n白名單 設定 everything\n');
  fs.writeFileSync(path.join(dir, 'session-notes.md'), '# Session Notes\n白名單 設定\n');
  fs.writeFileSync(path.join(dir, 'whatsapp.md'), '---\ntype: fact\n---\nWhatsApp 白名單預設只接受本人。');
  fs.writeFileSync(path.join(dir, 'unrelated.md'), '---\ntype: fact\n---\nCompletely different topic about cooking pasta.');
  const found = await findRelevantMemories('怎麼修改白名單設定', 5);
  const names = found.map(f => path.basename(f.path));
  assert.deepEqual(names, ['whatsapp.md']);
});

test('extractMemories: Chinese titles keep their memories (slug is no longer empty)', async () => {
  const caller = {
    extract: async () => [{
      type: 'preference', title: '繁體中文回覆偏好', slug: '繁體中文回覆偏好',
      body: '使用者偏好繁體中文。', oneLineHook: '偏好繁體中文', tags: ['語言'],
    }],
  };
  const res = await executeExtractMemories('[使用者]: 請用繁體中文回答', { caller, ignoreInterval: true });
  assert.ok(res && res.written.length === 1, 'memory was written');
  assert.ok(fs.existsSync(res.written[0]));
  const index = fs.readFileSync(path.join(WS, '.amiclaw', 'memory', 'MEMORY.md'), 'utf8');
  assert.match(index, /繁體中文回覆偏好/);
});

test('SessionNotes: LLM section survives structured updates; errors are de-duplicated and capped', () => {
  const carry = { taskGoal: 'goal', recentWorkLog: [], activeArtifacts: [], verifiedWork: [] };
  const base = notes.buildSessionNotes({ carryover: carry, taskDescription: 't', toolCallCount: 5, recentErrors: ['[a] boom'] }, '');
  const withLlm = notes.withLlmSection(base, 'LLM says hello');
  assert.equal(notes.extractLlmSection(withLlm), 'LLM says hello');
  // 結構化更新再跑一次：LLM 區段必須還在，Errors 不可重複累積
  const again = notes.buildSessionNotes({ carryover: carry, taskDescription: 't', toolCallCount: 10, recentErrors: ['[a] boom'] }, withLlm);
  assert.equal(notes.extractLlmSection(again), 'LLM says hello');
  assert.equal((again.match(/\[a\] boom/g) || []).length, 1, 'same error appears once');
  assert.ok(!again.includes('_（無）_\n- '), 'placeholder is not accumulated as content');
  // 反向：LLM 更新不可洗掉結構化區段
  const llm2 = notes.withLlmSection(again, 'second');
  assert.ok(llm2.includes('## Task') && llm2.includes('## Errors & Fixes'));
  assert.equal(notes.extractLlmSection(llm2), 'second');
});

function makeExecutor() {
  const posted = [];
  const callbacks = { postToWebview: (m) => posted.push(m), getActiveSessionId: () => 'A', log: () => {} };
  const services = { estimateTokens };
  const ex = new AgentExecutor(callbacks, services);
  return { ex, posted };
}

test('microcompact keeps the NEWEST tool results even when tool calls have no id (Ollama)', () => {
  const { ex } = makeExecutor();
  const msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'task' }];
  for (let i = 0; i < 8; i++) {
    // Ollama 沒有 tool call id → tool_call_id 退回工具名稱，同名工具共用同一個 key
    msgs.push({ role: 'assistant', content: null, tool_calls: [{ function: { name: 'read_file', arguments: '{}' } }] });
    msgs.push({ role: 'tool', content: `result-${i} ` + 'x'.repeat(50), tool_call_id: 'read_file' });
  }
  ex._activeMessages = msgs;
  const saved = ex._microcompact(5);
  assert.ok(saved > 0);
  const toolMsgs = msgs.filter(m => m.role === 'tool');
  const cleared = toolMsgs.filter(m => m.content === '[舊工具結果已清除]').length;
  assert.equal(cleared, 3, 'only the 3 oldest are cleared');
  assert.ok(toolMsgs[7].content.startsWith('result-7'), 'newest result is preserved');
  assert.ok(toolMsgs[3].content.startsWith('result-3'), 'the 5th newest is preserved');
});

test('session isolation: switching sessions mid-run does not redirect writes', () => {
  const { ex } = makeExecutor();
  ex._agentMessagesBySession = { A: [{ role: 'user', content: 'from A' }], B: [] };
  ex._activeMessages = ex._agentMessagesBySession.A;
  ex._runSessionId = 'A'; // handleAgent 開始時鎖定
  ex.switchSession('B');  // 使用者在執行中切到 B
  ex._agentMessages.push({ role: 'assistant', content: 'still A' });
  assert.equal(ex._agentMessagesBySession.B.length, 0, 'B must stay untouched');
  assert.equal(ex._agentMessagesBySession.A.length, 2, 'writes still go to A');
  ex._runSessionId = null; // 執行結束後，才回到「目前顯示中的 session」
  assert.strictEqual(ex._agentMessages, ex._agentMessagesBySession.B);
});

test('dropFallback keeps the summary anchor + ack and the system prompt (previously dropped oldest-first)', async () => {
  const { ex } = makeExecutor();
  ex._services.ollamaGetContextLength = async () => 0;
  _cfg = { autoSummarizeHistory: false, autoSummarizeThreshold: 500 };
  const big = 'z'.repeat(600);
  const msgs = [
    { role: 'system', content: 'SYSTEM PROMPT' },
    { role: 'user', content: '[自動摘要 — 先前 9 則對話重點]\nIMPORTANT EARLIER FACTS' },
    { role: 'assistant', content: '已了解先前對話的進度與重要資訊，繼續執行任務。' },
  ];
  for (let i = 0; i < 12; i++) {
    msgs.push({ role: i % 2 === 0 ? 'user' : 'assistant', content: `m${i} ` + big });
  }
  ex._activeMessages = msgs;
  await ex.autoSummarizeHistory('llama3', 'http://localhost:11434');
  const after = ex._agentMessages;
  assert.equal(after[0].content, 'SYSTEM PROMPT');
  assert.match(after[1].content, /IMPORTANT EARLIER FACTS/, 'summary anchor survives the fallback');
  assert.equal(after[2].role, 'assistant');
  assert.ok(after.length < msgs.length, 'older conversation was dropped');
  assert.ok(after.some(m => String(m.content).startsWith('m11 ')), 'newest message is kept');
  _cfg = {};
});
