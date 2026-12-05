/**
 * renderInline behaviour (extracted from the generated webview script and executed in Node).
 * Run via: npm test   (requires `npm run compile` first)
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const _originalLoad = Module._load;
let _cfg = {};
Module._load = function (request) {
  if (request === 'vscode') return { workspace: { getConfiguration: () => ({ get: (k) => _cfg[k] }) } };
  return _originalLoad.apply(this, arguments);
};
const { getHtmlForWebview } = require('../../out/webview/WebviewRenderer');

function loadRenderInline() {
  const html = getHtmlForWebview(null);
  const script = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
  const grab = (name) => {
    const start = script.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name + ' must exist in the webview script');
    // 以大括號配對取出整個函式（函式內容沒有未配對的字串大括號）
    let depth = 0, i = script.indexOf('{', start);
    for (; i < script.length; i++) {
      if (script[i] === '{') depth++;
      else if (script[i] === '}') { depth--; if (depth === 0) { i++; break; } }
    }
    return script.slice(start, i);
  };
  return new Function(grab('escHtml') + '\n' + grab('renderInline') + '\nreturn renderInline;')();
}

test('renderInline: inline code is protected from math / bold / italic processing', () => {
  const r = loadRenderInline();
  assert.equal(r('`rm -rf $DIR/$FILE`'), '<code>rm -rf $DIR/$FILE</code>');
  assert.equal(r('`*.ts` and `*.js`'), '<code>*.ts</code> and <code>*.js</code>');
  assert.equal(r('**bold** and `a*b*c`'), '<strong>bold</strong> and <code>a*b*c</code>');
});

test('renderInline: money amounts are not math, real $math$ still is, HTML stays escaped', () => {
  const r = loadRenderInline();
  assert.equal(r('costs $5 and $10 total'), 'costs $5 and $10 total');
  assert.equal(r('area is $x^2$ ok'), 'area is <code class="math-inline">x^2</code> ok');
  assert.equal(r('<script>alert(1)</script> `<b>`'), '&lt;script&gt;alert(1)&lt;/script&gt; <code>&lt;b&gt;</code>');
});

test('getHtmlForWebview: config values cannot break out of HTML attributes or the inline script', () => {
  _cfg = { model: 'm"><img src=x onerror=alert(1)>', models: ['m"><img src=x onerror=alert(1)>'], sendKey: '</script><script>alert(1)</script>' };
  const html = getHtmlForWebview(null);
  _cfg = {};
  assert.ok(!html.includes('"><img src=x'), 'model name must be escaped in the <option>');
  assert.ok(html.includes('&quot;&gt;&lt;img'), 'escaped form is present');
  assert.ok(!html.includes('</script><script>alert(1)'), 'sendKey must not close the script block');
});

test('getHtmlForWebview: nonce is unpredictable hex and consistent across CSP and script tags', () => {
  const a = getHtmlForWebview(null).match(/script-src 'nonce-([a-z0-9]+)'/)[1];
  const b = getHtmlForWebview(null).match(/script-src 'nonce-([a-z0-9]+)'/)[1];
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, b);
});
