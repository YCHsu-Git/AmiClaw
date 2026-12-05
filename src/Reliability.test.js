/**
 * Reliability regression tests (phase D): stream abort / connection drop, ndjson multibyte framing,
 * permission queueing, workflow run-id validation, compare guard.
 * Run via: npm test   (requires `npm run compile` first — loads ../out/*)
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const Module = require('module');

const vscodeStub = {
  workspace: {
    workspaceFolders: [],
    getConfiguration: () => ({ get: (k, d) => d }),
  },
  window: { activeTextEditor: undefined },
};
const _originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'vscode') return vscodeStub;
  return _originalLoad.apply(this, arguments);
};

const { NdjsonReader } = require('../out/integrations/waIpc');
const wf = require('../out/services/WorkflowEngine');
const ollama = require('../out/providers/OllamaApiClient');
const { ToolPolicies } = require('../out/tools/ToolPolicies');

function listen(handler) {
  return new Promise(resolve => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}
const withTimeout = (p, ms, label) => Promise.race([
  p,
  new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT: ' + label)), ms)),
]);

test('NdjsonReader: multibyte characters split across chunks are not corrupted', () => {
  const buf = Buffer.from(JSON.stringify({ t: '中文訊息😀' }) + '\n', 'utf8');
  const reader = new NdjsonReader();
  const got = [];
  // 把 buffer 切在「中」的第 2 個位元組中間
  const cut = buf.indexOf(Buffer.from('中', 'utf8')) + 1;
  reader.feed(buf.subarray(0, cut), m => got.push(m));
  reader.feed(buf.subarray(cut), m => got.push(m));
  assert.deepEqual(got, [{ t: '中文訊息😀' }]);
});

test('WorkflowEngine: run ids are validated and completion requires every step without failures', () => {
  assert.equal(wf.isValidRunId('run-abc123'), true);
  for (const bad of ['../../etc/passwd', 'a/b', 'a\\b', '', 'x'.repeat(200), 'run id', undefined, 42]) {
    assert.equal(wf.isValidRunId(bad), false, String(bad));
  }
  const run = (results) => ({ runId: 'r', workflowName: 'w', status: 'running', currentStep: 0, totalSteps: 3, stepResults: results });
  const ok = (i) => ({ stepIndex: i, status: 'completed', summary: '', completedAt: '' });
  assert.equal(wf.isRunFinished(run([ok(0), ok(1), ok(2)])), true);
  assert.equal(wf.isRunFinished(run([ok(0), ok(1)])), false, 'missing step');
  assert.equal(wf.isRunFinished(run([ok(0), ok(1), { stepIndex: 2, status: 'failed', summary: '', completedAt: '' }])), false, 'last step failed is NOT finished');
  assert.equal(wf.isRunFinished(run([ok(0), { stepIndex: 1, status: 'skipped', summary: '', completedAt: '' }, ok(2)])), true);
});

test('attachAbort: aborting the signal destroys an in-flight request immediately', async () => {
  const { server, url } = await listen((req, res) => { res.writeHead(200); res.write('partial'); /* never ends */ });
  try {
    const ctl = new AbortController();
    const req = http.request(url, res => { res.on('data', () => {}); });
    ollama.attachAbort(req, ctl.signal);
    const failed = new Promise(resolve => req.on('error', e => resolve(e.message)));
    req.end();
    setTimeout(() => ctl.abort(), 80);
    assert.equal(await withTimeout(failed, 3000, 'abort'), '已取消');
  } finally { server.closeAllConnections?.(); server.close(); }
});

test('ollamaChatCallStream: Stop (AbortSignal) rejects promptly instead of waiting for the generation to finish', async () => {
  const { server, url } = await listen((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const t = setInterval(() => res.write(JSON.stringify({ message: { content: 'x' } }) + '\n'), 30);
    req.on('close', () => clearInterval(t));
  });
  try {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 150);
    await assert.rejects(
      withTimeout(ollama.ollamaChatCallStream(url, 'llama3', [{ role: 'user', content: 'hi' }], [], undefined, undefined, undefined, ctl.signal), 3000, 'chat abort'),
      /已取消/,
    );
  } finally { server.closeAllConnections?.(); server.close(); }
});

test('ollamaChatStream / ollamaGenerateStream: a dropped connection rejects (used to hang forever)', async () => {
  const { server, url } = await listen((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(JSON.stringify({ message: { content: 'par' }, response: 'par' }) + '\n');
    setTimeout(() => req.socket.destroy(), 80); // 中途斷線：沒有 end 事件
  });
  try {
    await assert.rejects(withTimeout(ollama.ollamaChatStream(url, 'llama3', [{ role: 'user', content: 'hi' }], () => {}), 3000, 'chatStream hang'), /連線中斷|socket|aborted|ECONNRESET/i);
    await assert.rejects(withTimeout(ollama.ollamaGenerateStream(url, 'llama3', 'hi', () => {}), 3000, 'generateStream hang'), /連線中斷|socket|aborted|ECONNRESET/i);
  } finally { server.closeAllConnections?.(); server.close(); }
});

test('ollama: streamed tool_calls from several chunks are accumulated, not overwritten', async () => {
  const { server, url } = await listen((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(JSON.stringify({ message: { tool_calls: [{ function: { name: 'read_file', arguments: { path: 'a' } } }] } }) + '\n');
    res.write(JSON.stringify({ message: { tool_calls: [{ function: { name: 'list_dir', arguments: { path: '.' } } }] } }) + '\n');
    res.end(JSON.stringify({ done: true }) + '\n');
  });
  try {
    const r = await withTimeout(ollama.ollamaChatCallStream(url, 'llama3', [{ role: 'user', content: 'hi' }], [{}]), 3000, 'toolcalls');
    assert.deepEqual(r.tool_calls.map(t => t.function.name), ['read_file', 'list_dir']);
  } finally { server.closeAllConnections?.(); server.close(); }
});

test('ToolPolicies: concurrent permission requests are queued, none is lost', async () => {
  const posted = [];
  const policies = new ToolPolicies({
    postToWebview: m => posted.push(m),
    isWaAgentMode: () => false,
    log: () => {},
  });
  const p1 = policies.requestPermission('run', 'first', 'run_command');
  const p2 = policies.requestPermission('run', 'second', 'run_command');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(posted.length, 1, 'only one dialog at a time');
  assert.equal(posted[0].description, 'first');
  policies.resolvePending(true);
  assert.equal(await p1, true);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(posted.length, 2, 'second dialog is shown after the first is answered');
  assert.equal(posted[1].description, 'second');
  policies.resolvePending(false);
  assert.equal(await p2, false, 'second promise resolves with its own answer (used to hang forever)');
});
