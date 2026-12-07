'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

for (const relativePath of ['index.html', 'wallpaper-engine-overlay/index.html']) {
  test(`${relativePath}: inline JavaScript parses without syntax errors`, () => {
    const html = fs.readFileSync(path.join(root, relativePath), 'utf8');
    const scriptTag = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    let match;
    let inlineIndex = 0;
    while ((match = scriptTag.exec(html))) {
      if (/\bsrc\s*=/.test(match[1])) continue;
      inlineIndex += 1;
      assert.doesNotThrow(
        () => new vm.Script(match[2], { filename: `${relativePath}#inline-${inlineIndex}` }),
        `inline script ${inlineIndex} should parse`
      );
    }
    assert.ok(inlineIndex > 0, 'expected at least one inline script to validate');
  });
}

test('renderer uses the loaded visual utility without redeclaring its global lexical binding', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const visualUtils = fs.readFileSync(path.join(root, 'visual-utils.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  const visualUtilsScript = html.indexOf('<script src="visual-utils.js">');
  const rendererScript = html.indexOf('<script src="renderer.js">');

  assert.ok(visualUtilsScript >= 0 && rendererScript > visualUtilsScript, 'visual-utils.js must load before renderer.js');
  assert.doesNotThrow(() => new vm.Script(`${visualUtils}\n${renderer}`, { filename: 'index.html external scripts' }));
});

test('player controls appear once inside the player bar instead of leaking into the page', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  assert.equal((html.match(/class="right-controls"/g) || []).length, 1);
  for (const id of ['lyricsBtn', 'queueBtn', 'speedBtn', 'speedPopover', 'miniPlayerBtn', 'volumeRange']) {
    assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `${id} must have one instance`);
  }
});

test('Spotify layout exposes one library, now-playing panel, and persistent player artwork', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  for (const id of [
    'spotifyLibraryList',
    'spotifyHomeRecentTracks',
    'spotifyNowPlayingPanel',
    'spotifyQueuePreview',
    'spotifyBackBtn',
    'spotifyForwardBtn',
    'playerTrackThumb'
  ]) {
    assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `${id} must have one instance`);
  }
});

test('registration screen provides an accessible FAQ and privacy dialog', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  assert.match(html, /id="privacyFaqOpenBtn"[^>]*>FAQ и конфиденциальность/);
  assert.match(html, /<dialog id="privacyFaqDialog"[^>]*aria-labelledby="privacyFaqTitle"/);
  assert.match(html, /id="privacyFaqCloseBtn"/);
  assert.match(html, /<summary>Что отправляется в интернет\?<\/summary>/);
});

test('Spotify topbar adapts to its center column and theme changes use reduced-motion-aware view transitions', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');

  assert.match(html, /@media \(max-width: 680px\) and \(min-width: 621px\)[\s\S]*?spotify-navigation-controls > \.spotify-icon-button[\s\S]*?display: none;/);
  assert.match(html, /container-name: spotify-main/);
  assert.match(html, /@container spotify-main \(max-width: 680px\)/);
  assert.match(html, /body\[data-ui-style="spotify"\] #playerScreen \{[\s\S]*?top: 32px;/);
  assert.match(html, /::view-transition-new\(root\)[\s\S]*?uiStyleNewReveal/);
  assert.match(renderer, /document\.startViewTransition/);
  assert.match(renderer, /prefers-reduced-motion: reduce/);
});
