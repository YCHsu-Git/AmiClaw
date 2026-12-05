const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('module');

const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'amiclaw-taskhist-'));
const vscodeStub = {
  workspace: {
    workspaceFolders: [{ uri: { fsPath: wsRoot } }],
    getConfiguration: () => ({ get: () => undefined }),
    getWorkspaceFolder: () => undefined,
  },
  window: { activeTextEditor: undefined },
};
const _originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') return vscodeStub;
  return _originalLoad.call(this, request, parent, isMain);
};

const th = require('../../out/services/TaskHistory');

const rec = (n, extra = {}) => ({ task: `task ${n}`, status: 'completed', summary: `done ${n}`, toolCalls: n, keyFiles: [], model: 'm', ...extra });

test('appendTaskRecord persists records under .amiclaw/memory and keeps only the newest MAX', async () => {
  await th.clearTaskHistory();
  for (let i = 1; i <= th.MAX_TASK_RECORDS + 3; i++) { void th.appendTaskRecord(rec(i)); }
  await th.appendTaskRecord(rec(99));
  const all = await th.loadTaskHistory();
  assert.equal(all.length, th.MAX_TASK_RECORDS);
  assert.equal(all[all.length - 1].task, 'task 99');
  assert.equal(all[0].task, 'task 5');
  assert.ok(fs.existsSync(path.join(wsRoot, '.amiclaw', 'memory', 'task-history.json')));
});

test('formatTaskHistoryForPrompt lists newest N oldest-first; display lists newest first', async () => {
  await th.clearTaskHistory();
  for (let i = 1; i <= 4; i++) { await th.appendTaskRecord(rec(i, { status: i === 2 ? 'error' : 'completed' })); }
  const records = await th.loadTaskHistory();
  const prompt = th.formatTaskHistoryForPrompt(records, 3).split('\n');
  assert.equal(prompt.length, 3);
  assert.ok(prompt[0].includes('task 2') && prompt[0].includes('❌'));
  assert.ok(prompt[2].includes('task 4'));
  const display = th.formatTaskHistoryForDisplay(records);
  assert.ok(display.indexOf('task 4') < display.indexOf('task 1'));
  assert.match(th.formatTaskHistoryForDisplay([]), /尚無/);
});

test('clearTaskHistory empties the store', async () => {
  await th.appendTaskRecord(rec(1));
  await th.clearTaskHistory();
  assert.deepEqual(await th.loadTaskHistory(), []);
});
