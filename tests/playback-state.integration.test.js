'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('playback state is acknowledged before the main window closes and restored on launch', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');

  assert.match(preload, /savePlaybackState: \(state\) => ipcRenderer\.invoke\('playback-state-save', state\)/);
  assert.match(main, /ipcMain\.handle\('playback-state-save'/);
  assert.match(main, /const playbackStatePath = path\.join\(app\.getPath\('userData'\), 'playback-state\.json'\)/);
  assert.match(main, /data\.users\[username\]\.lastPlayback = states\[username\]/);
  const playbackSave = main.split('async function savePlaybackStateToDatabase')[1].split('// Сохранение состояния воспроизведения')[0];
  assert.doesNotMatch(playbackSave, /enqueueDbWrite/);
  assert.match(playbackSave, /enqueuePlaybackWrite/);
  assert.match(playbackSave, /queue: queue \|\| previous\?\.queue/);
  assert.match(playbackSave, /originalQueue: originalQueue \|\| previous\?\.originalQueue/);
  assert.match(main, /await targetWindow\.webContents\.executeJavaScript\([\s\S]*?__getPlaybackSnapshotForExit/);
  assert.match(main, /if \(playbackState\) await savePlaybackStateToDatabase\(playbackState\)/);
  assert.match(renderer, /window\.__getPlaybackSnapshotForExit = \(\) => \{[\s\S]*?getPlaybackPositionSeconds\(\)[\s\S]*?queue: currentQueue,[\s\S]*?originalQueue,[\s\S]*?return \{[\s\S]*?queue: currentQueue,[\s\S]*?originalQueue/);
  assert.match(renderer, /currentQueue = uniqueTracks\(savedPlayback\.queue\)/);
  assert.match(renderer, /originalQueue = uniqueTracks\(savedPlayback\.originalQueue\)/);
  assert.match(renderer, /if \(!shouldPlay\) \{[\s\S]*?void persistPlaybackState\(true\)/);
  assert.match(renderer, /controller\.addListener\('playback_update'[\s\S]*?setPlaybackPositionSeconds\(positionMs \/ 1000/);
  assert.match(renderer, /loadEntity\(`spotify:track:\$\{spotifyTrackId\}`, false, Math\.floor\(Math\.max\(0, startPosition\)\)\)/);
  assert.match(renderer, /now - lastPlaybackSaveAt < 1000/);
  assert.match(renderer, /await playTrack\(savedPlayback\.track, Math\.max\(0, savedPlayback\.position\), false\)/);
});

test('Deezer and iTunes preview URLs are marked as previews and never used as full fallback streams', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  const deezerSearch = main.split('async function searchDeezerMultiple')[1].split('async function searchSoundcloudOriginal')[0];
  const itunesSearch = main.split('async function getITunesTopHits')[1].split('// Резервный источник №2')[0];
  const deezerChart = main.split('// 3. Deezer Chart')[1].split('// 4. iTunes')[0];
  const artistDeezerSearch = main.split("ipcMain.handle('get-artist-tracks'")[1].split("const allTracks =")[0];
  const fallbackStreams = renderer.split('const streams = [];')[1].split('let soundCloudSource = null;')[0];

  assert.match(deezerSearch, /url: item\.preview[\s\S]*?isPreview: true/);
  assert.match(itunesSearch, /url: item\.previewUrl[\s\S]*?isPreview: true/);
  assert.match(deezerChart, /url: item\.preview[\s\S]*?isPreview: true/);
  assert.match(artistDeezerSearch, /url: item\.preview[\s\S]*?isPreview: true/);
  assert.doesNotMatch(fallbackStreams, /track\.source === 'deezer'/);
});

test('SoundCloud widget errors trigger one fallback attempt for the current playback request', () => {
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  const widgetErrorHandler = renderer.split('async function handleSoundCloudWidgetError()')[1].split('function showAudioEffectsNotice')[0];

  assert.match(renderer, /widget\.bind\(SC\.Widget\.Events\.ERROR, \(\) => \{ void handleSoundCloudWidgetError\(\); \}\)/);
  assert.match(widgetErrorHandler, /currentTrack\?\.source !== 'soundcloud'/);
  assert.match(widgetErrorHandler, /widgetErrorFallbackRequestId === requestId/);
  assert.match(widgetErrorHandler, /playFallback\(failedTrack, requestId, startPosition, playbackDesiredPlaying\)/);
  assert.match(widgetErrorHandler, /showAudioEffectsNotice/);
});

test('imported SoundCloud tracks keep their source and exact URLs are tried before substitutions', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  const formattedSoundCloudTrack = main.split('function formatScItem')[1].split('async function findSoundCloudCandidates')[0];
  const playlistHydration = main.split('async function hydrateFullPlaylistTracks')[1].split("ipcMain.handle('soundcloud-get-playlist'")[0];
  const playbackFallback = renderer.split('async function playFallback')[1].split('async function handleSoundCloudWidgetError')[0];
  const trackRendering = renderer.split('function createTrackElement')[1].split('async function findFullVersion')[0];
  const queueSetup = renderer.split('function setPlaybackQueue')[1].split("if (shuffleBtn)")[0];
  const playTrack = renderer.split('async function playTrack')[1].split('function getBgFilterString')[0];

  assert.match(formattedSoundCloudTrack, /source: 'soundcloud'/);
  assert.match(playlistHydration, /fallbackQuery = `\$\{formatted\.searchArtist \|\| formatted\.author\}/);
  assert.match(renderer, /if \(!track\.source && isSoundCloudTrackUrl\(track\.url\)\) track = \{\s*\.\.\.track, source: 'soundcloud' \}/);
  assert.ok(playbackFallback.indexOf('getFallbackPlaybackSource(streamLookup, excludeUrl)') < playbackFallback.indexOf('findSoundCloudOriginal(cAuthor, cTitle)'));
  assert.match(playbackFallback, /if \(!soundCloudSource && isExactSoundCloudTrack\)[\s\S]*getFallbackPlaybackSource\(fallbackQuery, track\.url\)/);
  assert.match(main, /findSoundCloudCandidates\(query, 60\)/);
  assert.doesNotMatch(trackRendering, /document\.querySelectorAll\('\.track-card, \.track-item'\)/);
  assert.match(trackRendering, /playTrack\(itemData, 0, true, false, item\)/);
  assert.doesNotMatch(queueSetup, /persistPlaybackState/);
  assert.match(playTrack, /preferredElement\?\.isConnected/);
  assert.match(playTrack, /scheduleDatabaseSave\(\)/);
});

test('SoundCloud fallback resolves HLS transcodings and routes m3u8 streams through Hls.js', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  const fallbackSearch = main.split('async function findSoundCloudFallback')[1].split('// ==========================================')[0];

  assert.match(fallbackSearch, /getSoundCloudTranscodedStream\(track\.media\?\.transcodings, protocol\)/);
  assert.match(main, /soundcloud-get-fallback-playback-source/);
  assert.match(main, /resolveSoundCloudFallbackSource\(cleanQuery,[\s\S]*?\['progressive', 'hls'\]/);
  assert.match(main, /resolveSoundCloudFallbackSource\(cleanQuery,[\s\S]*?\['progressive'\]/);
  assert.match(preload, /getFallbackPlaybackSource: \(query, excludeUrl\) => ipcRenderer\.invoke\('soundcloud-get-fallback-playback-source'/);
  assert.match(renderer, /getFallbackPlaybackSource\(streamLookup, excludeUrl\)/);
  assert.match(renderer, /function isHlsStreamUrl\(url\)[\s\S]*endsWith\('\.m3u8'\)/);
  assert.match(renderer, /playHlsStream\(stream, \{ requestId, startPosition, autoPlay: requestWantsPlayback\(\) \}\)/);
});
