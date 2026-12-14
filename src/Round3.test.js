/**
 * Round-3 regression tests: refusal detector word boundaries, [APPROVED] negation, ReDoS guard,
 * SSRF address classification, audit masking, Team scan helpers.
 * Run via: npm test   (requires `npm run compile` first — loads ../out/*)
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const vscodeStub = {
  workspace: { workspaceFolders: [], getConfiguration: () => ({ get: (k, d) => d }) },
  window: { activeTextEditor: undefined },
};
const _originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'vscode') return vscodeStub;
  return _originalLoad.apply(this, arguments);
};

const { detectRefusal, detectChoice, isRefusalResponse } = require('../out/chat/RefusalDetector');
const { isApproved } = require('../out/team/TeamShared');
const { looksCatastrophic } = require('../out/tools/providers/SearchProvider');
const { isPrivateAddress } = require('../out/tools/providers/netGuard');
const { isCommandNotFound } = require('../out/tools/providers/cmdUtil');
const { summarizeToolArgsForAudit } = require('../out/tools/ToolAuditLog');

test('RefusalDetector: ordinary summaries are not flagged (word boundaries, overlapping patterns)', () => {
  // "should include" 先前命中 "should i"
  assert.equal(detectChoice('The report should include a build section and run the tests afterwards.').isChoice, false);
  // 「按照以下步驟」與「以下步驟」先前各計一次分
  const steps = '按照以下步驟，我已完成修改並建立了測試。以下步驟為摘要：1. 修改 2. 執行 3. 驗證';
  assert.equal(isRefusalResponse(steps), false);
  assert.equal(isRefusalResponse('I truncated the file, then ran it. Everything works.'), false);
});

test('RefusalDetector: real refusals are still caught, and a whitelist word does not exempt them', () => {
  const real = '我無法直接存取你的檔案，我目前的權限僅限於讀取。你可以在終端機執行以下指令，請執行以下步驟。';
  assert.equal(isRefusalResponse(real), true);
  // 先前只要出現「已成功」就整段豁免
  assert.equal(isRefusalResponse('已成功。' + real), true);
  assert.equal(detectChoice('Shall I proceed to run the build and deploy?').isChoice, true);
});

test('isApproved: negated [APPROVED] is not an approval', () => {
  assert.equal(isApproved('Looks good.\n[APPROVED]'), true);
  assert.equal(isApproved('Needs work (do not output [APPROVED]).'), false);
  assert.equal(isApproved('不輸出 [APPROVED]，請修改第二段'), false);
  assert.equal(isApproved('not [APPROVED] yet'), false);
  assert.equal(isApproved('no approval here'), false);
});

test('looksCatastrophic: nested quantifiers are rejected, ordinary patterns are not', () => {
  for (const bad of ['(a+)+$', '(.*)*x', '(\\w+\\s*)+', '(a|a)+']) assert.equal(looksCatastrophic(bad), true, bad);
  for (const ok of ['foo.*bar', '(abc)+', '\\bfunction\\s+(\\w+)\\s*\\(', 'a{2,3}', '^import .* from']) assert.equal(looksCatastrophic(ok), false, ok);
});

test('isPrivateAddress: loopback / LAN / metadata are private, public addresses are not', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.5', '172.31.255.1', '192.168.1.10', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '100.64.0.1']) {
    assert.equal(isPrivateAddress(a), true, a);
  }
  for (const a of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isPrivateAddress(a), false, a);
});

test('isCommandNotFound: shell exit codes / messages count (ENOENT alone never happens through a shell)', () => {
  assert.equal(isCommandNotFound({ code: 'ENOENT' }), true);
  assert.equal(isCommandNotFound({ code: 9009 }), true);
  assert.equal(isCommandNotFound({ code: 127 }), true);
  assert.equal(isCommandNotFound({ code: 1 }, "'py' is not recognized as an internal or external command"), true);
  assert.equal(isCommandNotFound({ code: 1 }, 'Traceback (most recent call last): ModuleNotFoundError'), false);
  assert.equal(isCommandNotFound(null), false);
});

test('audit log: sensitive argument values are masked', () => {
  const s = summarizeToolArgsForAudit({ url: 'http://x', headers: { Authorization: 'Bearer abc', Accept: 'x' }, access_token: 'EAAB123', nested: { password: 'p' } });
  assert.ok(!/abc|EAAB123|"p"/.test(s), s);
  assert.ok(s.includes('http://x'));
  assert.ok(s.includes('***'));
});
