'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { createWallpaperBridge, sanitizeState } = require('../wallpaper-bridge');

const overlayRoot = path.join(__dirname, '..', 'wallpaper-engine-overlay');

test('sanitizeState clamps values and rejects unsafe image protocols', () => {
  const result = sanitizeState({
    track: { title: 'Трек', artist: 'Исполнитель', artwork: 'javascript:alert(1)' },
    lyrics: [{ time: -2, text: 'Строка' }, { time: 5, text: '  ' }, { time: 2, text: 'Вторая' }],
    playing: 1,
    positionSec: 1000,
    durationSec: 30,
    playbackRate: 99,
    layout: 'image-right',
    backgroundColor: '#ABCDEF',
    padding: 1000,
    visualUrl: 'https://example.com/character.png',
    animationMode: 'line',
    visualOffsetX: 60,
    visualOffsetY: -40,
    timingOffsetMs: 1250
  });
  assert.equal(result.track.artwork, '');
  assert.equal(result.playing, true);
  assert.equal(result.positionSec, 30);
  assert.equal(result.playbackRate, 4);
  assert.equal(result.layout, 'image-right');
  assert.equal(result.backgroundColor, '#ABCDEF');
  assert.equal(result.padding, 180);
  assert.equal(result.animationMode, 'line');
  assert.equal(result.visualOffsetX, 60);
  assert.equal(result.visualOffsetY, -40);
  assert.equal(result.timingOffsetMs, 500);
  assert.deepEqual(result.lyrics.map(line => line.text), ['Строка', 'Вторая']);
  assert.equal(result.lyrics[0].time, 0);
});

test('bridge serves health, state, and wallpaper HTML on loopback', async (t) => {
  const bridge = createWallpaperBridge({ rootDir: overlayRoot, firstPort: 0, lastPort: 0 });
  t.after(async () => { await bridge.stop(); });
  const started = await bridge.start();
  assert.equal(started.success, true);
  assert.match(started.url, /^http:\/\/127\.0\.0\.1:\d+\/api\/state$/);

  const healthResponse = await fetch(`http://127.0.0.1:${started.port}/health`);
  assert.equal(healthResponse.status, 200);
  const health = await healthResponse.json();
  assert.equal(health.ok, true);
  assert.equal(health.service, 'wavely-karaoke-wallpaper');

  bridge.updateState({ track: { title: 'Demo', artist: 'Unit test', artwork: '' }, lyrics: [{ time: 0, text: 'Привет мир' }], synced: true, playing: true, positionSec: 1, durationSec: 10 });
  const fileOriginResponse = await fetch(started.url, { headers: { Origin: 'null' } });
  assert.equal(fileOriginResponse.status, 200);
  assert.equal(fileOriginResponse.headers.get('access-control-allow-origin'), 'null');

  const localOriginResponse = await fetch(started.url, { headers: { Origin: 'http://localhost:3000' } });
  assert.equal(localOriginResponse.status, 200);

  const stateResponse = await fetch(started.url);
  const state = await stateResponse.json();
  assert.equal(state.track.title, 'Demo');
  assert.equal(state.lyrics[0].text, 'Привет мир');
  assert.equal(state.synced, true);
  assert.equal(state.lyricsVersion, 1);

  // Partial playback updates preserve the already-published lyric payload.
  bridge.updateState({ positionSec: 2, playing: false });
  const stateAfterPartialUpdate = await (await fetch(started.url)).json();
  assert.equal(stateAfterPartialUpdate.positionSec, 2);
  assert.equal(stateAfterPartialUpdate.lyrics[0].text, 'Привет мир');
  assert.equal(stateAfterPartialUpdate.lyricsVersion, 1);

  const htmlResponse = await fetch(started.previewUrl);
  assert.equal(htmlResponse.status, 200);
  assert.match(htmlResponse.headers.get('content-type'), /text\/html/);
  assert.match(await htmlResponse.text(), /Wavely.*Karaoke Wallpaper/);

  // Old instructions used /state as the wallpaper URL; it now shows the overlay, not JSON.
  const legacyStateRoute = await fetch(started.previewUrl + 'state');
  assert.equal(legacyStateRoute.status, 200);
  assert.match(legacyStateRoute.headers.get('content-type'), /text\/html/);
  assert.match(await legacyStateRoute.text(), /Wavely.*Karaoke Wallpaper/);
});

test('bridge blocks requests from unrelated web origins', async (t) => {
  const bridge = createWallpaperBridge({ rootDir: overlayRoot, firstPort: 0, lastPort: 0 });
  t.after(async () => { await bridge.stop(); });
  const started = await bridge.start();
  const response = await fetch(started.url, { headers: { Origin: 'https://untrusted.example' } });
  assert.equal(response.status, 403);
});


test('bridge serves selected local image through the private visual endpoint', async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wavely-wallpaper-test-'));
  t.after(async () => { await fs.rm(tempDir, { recursive: true, force: true }); });
  const imagePath = path.join(tempDir, 'test-image.png');
  const imageBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  await fs.writeFile(imagePath, imageBytes);
  const bridge = createWallpaperBridge({ rootDir: overlayRoot, firstPort: 0, lastPort: 0 });
  t.after(async () => { await bridge.stop(); });
  bridge.setVisualFile(imagePath);
  const started = await bridge.start();
  assert.equal(started.success, true);
  assert.equal(started.visualUrl, `http://127.0.0.1:${started.port}/visual`);
  const response = await fetch(started.visualUrl, { headers: { Origin: 'null' } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), imageBytes);
  bridge.updateState({ visualUrl: started.visualUrl });
  assert.equal(bridge.getState().visualUrl, started.visualUrl);
});
