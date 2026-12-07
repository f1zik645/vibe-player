'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildWorkerWAttachScript, attachWindowToDesktop, cleanPowerShellError } = require('../desktop-wallpaper');

test('WorkerW script accepts a numeric HWND and discovers alternative Windows desktop hosts', () => {
  assert.throws(() => buildWorkerWAttachScript('123; Remove-Item *'), /Invalid native window handle/);
  assert.throws(() => buildWorkerWAttachScript('0'), /Invalid native window handle/);
  const script = buildWorkerWAttachScript('123456');
  assert.match(script, /SHELLDLL_DefView/);
  assert.match(script, /SetParent\(\$target, \$worker\)/);
  assert.match(script, /GetShellWindow/);
  assert.match(script, /FindWindow\('WorkerW', \$null\)/);
  assert.match(script, /attempts = @\(@\{w=0; l=0\}, @\{w=13; l=1\}/);
  assert.doesNotMatch(script, /if \(\$progman -eq \[IntPtr\]::Zero\) \{ throw 'Windows desktop host was not found/);
  assert.match(script, /WAVELY_DESKTOP_ATTACHED/);
  assert.match(script, /GetSystemMetrics\(0\)/);
  assert.match(script, /GetSystemMetrics\(1\)/);
  assert.match(script, /MapWindowPoints/);
  assert.match(script, /IsWindowVisible/);
  assert.match(script, /GetParent\(\$target\)/);
  assert.match(script, /WAVELY_DESKTOP_ATTACHED:' \+ \$worker\.ToInt64\(\) \+ ':' \+ \$screenWidth \+ 'x' \+ \$screenHeight/);
  assert.doesNotMatch(script, /GetSystemMetrics\(78\)|GetSystemMetrics\(79\)/);
});

test('desktop attach returns a clear unsupported-platform result outside Windows', async () => {
  const result = await attachWindowToDesktop('123456', { platform: 'linux' });
  assert.equal(result.success, false);
  assert.match(result.error, /Windows/);
});

test('desktop attach passes an encoded script to PowerShell and expects explicit success marker', async () => {
  let captured = null;
  const fakeExecFile = (file, args, opts, callback) => {
    captured = { file, args, opts };
    callback(null, 'WAVELY_DESKTOP_ATTACHED:123456:1920x1080\n', '');
  };
  const result = await attachWindowToDesktop('123456', { platform: 'win32', execFile: fakeExecFile });
  assert.equal(result.success, true);
  assert.equal(result.verified, true);
  assert.equal(result.hostHandle, '123456');
  assert.equal(result.primarySize, '1920x1080');
  assert.equal(captured.file, 'powershell.exe');
  assert.ok(captured.args.includes('-EncodedCommand'));
  assert.equal(captured.opts.windowsHide, true);
  const encoded = captured.args[captured.args.indexOf('-EncodedCommand') + 1];
  const decoded = Buffer.from(encoded, 'base64').toString('utf16le');
  assert.match(decoded, /WAVELY_DESKTOP_ATTACHED/);
});

test('desktop attach reports PowerShell errors without claiming the wallpaper was installed', async () => {
  const fakeExecFile = (_file, _args, _opts, callback) => callback(new Error('denied'), '', 'access denied');
  const result = await attachWindowToDesktop('123456', { platform: 'win32', execFile: fakeExecFile });
  assert.equal(result.success, false);
  assert.match(result.error, /access denied/);
});


test('PowerShell CLIXML errors are reduced to a readable message', () => {
  const clixml = '<Objs Version="1.1.0.1"><S S="Error">Windows desktop host was not found._x000D__x000A_</S><S S="Error">At line:22 char:36</S></Objs>';
  assert.equal(cleanPowerShellError(clixml), 'Windows desktop host was not found.');
  assert.equal(cleanPowerShellError('WAVELY_DESKTOP_ERROR:WorkerW is unavailable'), 'WorkerW is unavailable');
});
