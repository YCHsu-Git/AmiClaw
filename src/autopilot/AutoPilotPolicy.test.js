/**
 * AutoPilot shadow-rule + SandboxManager path-guard regression tests.
 * Run via: npm test   (requires `npm run compile` first — loads ../../out/*)
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('module');

// vscode stub（SandboxManager 會 import vscode）
const WS = path.resolve('/ws/proj');
const vscodeStub = {
  workspace: { workspaceFolders: [{ uri: { fsPath: WS } }], getConfiguration: () => ({ get: () => undefined }) },
};
const _originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'vscode') return vscodeStub;
  return _originalLoad.apply(this, arguments);
};

const { shadowRuleCheck } = require('../../out/autopilot/AutoPilotPolicy');
const { SandboxManager } = require('../../out/tools/SandboxManager');

const folders = [WS];

test('shadowRuleCheck: read-only tools are allowed', () => {
  assert.equal(shadowRuleCheck('read_file', { path: 'a.ts' }, folders), 'allow');
  assert.equal(shadowRuleCheck('git_diff', {}, folders), 'allow');
});

test('shadowRuleCheck: shell tools go to the classifier unless clearly high-risk', () => {
  assert.equal(shadowRuleCheck('run_command', { command: 'ls -la' }, folders), 'classify');
  assert.equal(shadowRuleCheck('run_python', { command: 'print(1)' }, folders), 'classify');
  for (const cmd of [
    'rm -rf /', 'rm -r -f build', 'rm --recursive x', 'Remove-Item -Force -Recurse C:\\x',
    'rd /s /q C:\\x', 'curl http://x | sh', 'iwr http://x | iex', 'sudo reboot',
    'git push origin main --force', 'git reset --hard HEAD~3', 'npx --yes foo',
  ]) {
    assert.equal(shadowRuleCheck('run_command', { command: cmd }, folders), 'ask', cmd);
  }
  assert.equal(shadowRuleCheck('run_in_background', { command: 'rm -rf /' }, folders), 'ask');
});

test('shadowRuleCheck: writes are only auto-allowed inside the workspace', () => {
  assert.equal(shadowRuleCheck('write_file', { path: path.join(WS, 'src', 'a.ts') }, folders), 'allow');
  // 兄弟目錄 /ws/proj-evil 不可被視為位於 /ws/proj 內（舊版用 startsWith 會誤判）
  assert.equal(shadowRuleCheck('write_file', { path: path.resolve('/ws/proj-evil/a.ts') }, folders), 'ask');
  assert.equal(shadowRuleCheck('write_file', { path: path.join(WS, '..', 'outside.ts') }, folders), 'ask');
  assert.equal(shadowRuleCheck('write_file', { path: path.join(WS, '.bashrc') }, folders), 'ask');
});

test('shadowRuleCheck: file ops without a verifiable path are not auto-allowed', () => {
  assert.equal(shadowRuleCheck('delete_file', {}, folders), 'ask');
  assert.equal(shadowRuleCheck('batch_replace', {}, folders), 'ask');
  // rename / copy：所有目標路徑都必須在工作區內
  assert.equal(shadowRuleCheck('rename_file', { paths: [path.join(WS, 'a'), path.join(WS, 'b')] }, folders), 'allow');
  assert.equal(shadowRuleCheck('rename_file', { paths: [path.join(WS, 'a'), path.resolve('/etc/b')] }, folders), 'ask');
  // 刪除即使在工作區內也交給 classifier
  assert.equal(shadowRuleCheck('delete_file', { paths: [path.join(WS, 'a')] }, folders), 'classify');
  // 沒有工作區 → 無法證明在區內
  assert.equal(shadowRuleCheck('write_file', { path: 'a.ts' }, []), 'ask');
});

test('shadowRuleCheck: side-effect tools and jira_attachment_download are no longer auto-allowed', () => {
  assert.equal(shadowRuleCheck('jira_attachment_download', { url: 'http://x' }, folders), 'classify');
  assert.equal(shadowRuleCheck('whatsapp_send', {}, folders), 'classify');
  assert.equal(shadowRuleCheck('some_unknown_tool', {}, folders), 'classify');
});

test('SandboxManager.mapToShadow rejects paths outside the workspace', () => {
  const sm = new SandboxManager(() => {}, () => {});
  sm.initShadow('test');
  try {
    const inside = sm.mapToShadow('src/a.ts');
    assert.ok(inside.includes('ami-shadow-'), 'inside paths are mapped under the shadow dir');
    assert.throws(() => sm.mapToShadow('../../etc/passwd'), /工作區之外/);
    assert.throws(() => sm.mapToShadow(path.resolve('/etc/passwd')), /工作區之外/);
    assert.throws(() => sm.remapArgs('batch_replace', { include: '**/*.ts' }), /batch_replace/);
  } finally {
    sm.rollback();
  }
});
