'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('background controls update immediately, coalesce database writes, and cancel stale swaps', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  const dynamicToggle = renderer.split("dynamicBgToggle.addEventListener('change'")[1].split('});')[0];
  const backgroundSelection = renderer.split('function selectBackground(')[1].split('\nfunction loadBackgrounds')[0];
  const miniBackgroundSelection = renderer.split('function selectMiniBackground(')[1].split('\nasync function saveMiniBg')[0];
  const friendsRefresh = renderer.split('function startFriendsAutoRefresh()')[1].split('\nlet sampledBackgroundUrl')[0];

  assert.doesNotMatch(main, /disable-http-cache|disable-gpu-shader-disk-cache/);
  assert.doesNotMatch(dynamicToggle, /await syncSaveDB/);
  assert.match(dynamicToggle, /scheduleDatabaseSave\(\)/);
  assert.doesNotMatch(backgroundSelection, /await syncSaveDB|loadBackgrounds\(\)/);
  assert.match(backgroundSelection, /updateBackgroundGallerySelection/);
  assert.match(miniBackgroundSelection, /scheduleDatabaseSave\(\)/);
  assert.match(renderer, /function scheduleDatabaseSave\(delay = 180\)/);
  assert.match(renderer, /clearTimeout\(dynamicBgSwapTimer\)/);
  assert.match(renderer, /if \(swapToken !== dynamicBgSwapToken\) return/);
  assert.match(friendsRefresh, /document\.hidden \|\| !currentUser \|\| friendsRefreshInProgress/);
  assert.match(friendsRefresh, /}, 10000\)/);
});
