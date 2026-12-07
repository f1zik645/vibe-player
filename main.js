const { attachWindowToDesktop } = require('./desktop-wallpaper');
const { createWallpaperBridge } = require('./wallpaper-bridge');
const embeddedLyricsUtils = require('./lyrics-utils');
const { app, BrowserWindow, ipcMain, Menu, globalShortcut, screen, session, clipboard, dialog, shell } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');
const { db, ref, set, onValue, push, remove, update } = require('./firebase');
const { initDiscordRPC, updateDiscordPresence, clearDiscordPresence } = require('./discord-rpc');
const { hashPassword, verifyPassword, migrateLegacyPassword } = require('./auth');
const { rankSearchResults, getSearchResultKey } = require('./search-utils');
// Поместите это в самом начале main.js, сразу после require(...)
process.on('unhandledRejection', (reason, promise) => {
    console.error('⚠️ Перехвачено необработанное отклонение промиса:', reason);
});

const activeRooms = new Map();

function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let result = '';
    for (let i = 0; i < 6; i++) result += chars.charAt(Math.floor(Math.random() * chars.length));
    return result;
}

function generatePlaylistCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let result = '';
    for (let i = 0; i < 6; i++) result += chars.charAt(Math.floor(Math.random() * chars.length));
    return result;
}

// Встроенный модуль парсинга и поиска текстов (без дополнительных JS-файлов).
const { createLyricsService } = require('./lyrics-service');
const lyricsService = createLyricsService();

// Localhost-only data bridge for the optional Wallpaper Engine/web-wallpaper overlay.
const EMBEDDED_WALLPAPER_OVERLAY_HTML = "<!doctype html>\n<html lang=\"ru\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n<meta name=\"color-scheme\" content=\"dark\">\n<title>Wavely · Karaoke Wallpaper</title>\n<style>\n:root{color-scheme:dark;--bg:#080910;--ink:#f8f9ff;--muted:rgba(246,247,255,.34);--accent:#a9b9ff;--accent-shadow:rgba(0,0,0,.28);--wallpaper-padding:64px;--motion-blur:5px}\n*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:var(--bg);color:var(--ink);font-family:Inter,\"Segoe UI\",system-ui,-apple-system,sans-serif}body{user-select:none;-webkit-font-smoothing:antialiased}\n#app{position:relative;width:100%;height:100%;display:grid;grid-template-columns:minmax(0,.92fr) minmax(0,1.08fr);grid-template-areas:\"visual lyrics\";gap:clamp(20px,3vw,72px);padding:clamp(18px,3.2vw,var(--wallpaper-padding));background:var(--bg);overflow:hidden;isolation:isolate}\n#app.image-right{grid-template-columns:minmax(0,1.08fr) minmax(0,.92fr);grid-template-areas:\"lyrics visual\"}\n#app.text-only{grid-template-columns:minmax(0,1fr);grid-template-areas:\"lyrics\"}\n.visual-pane{grid-area:visual;position:relative;min-width:0;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;pointer-events:none}\n.visual-pane:before{content:\"\";position:absolute;inset:8%;border-radius:50%;background:radial-gradient(ellipse,rgba(110,124,200,.18),transparent 68%);filter:blur(26px)}\n#visual{position:relative;display:block;max-width:100%;max-height:94%;width:auto;height:auto;object-fit:contain;opacity:0;transform:translate3d(var(--visual-x,0%),calc(var(--visual-y,0%) + 12px),0) scale(.97);filter:drop-shadow(0 26px 48px rgba(0,0,0,.32));transition:opacity .45s ease,transform .6s cubic-bezier(.2,.75,.2,1)}\n#visual.loaded{opacity:1;transform:translate3d(var(--visual-x,0%),var(--visual-y,0%),0) scale(1)}\n.lyrics-pane{grid-area:lyrics;position:relative;min-width:0;min-height:0;display:flex;flex-direction:column;justify-content:center;overflow:hidden;padding:0;mask-image:linear-gradient(transparent 0%,black 13%,black 87%,transparent 100%);-webkit-mask-image:linear-gradient(transparent 0%,black 13%,black 87%,transparent 100%)}\n#trackMeta{position:absolute;top:clamp(14px,3vh,32px);left:var(--wallpaper-padding);right:var(--wallpaper-padding);z-index:2;opacity:.68;font-size:clamp(11px,.8vw,16px);font-weight:650;letter-spacing:.07em;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n#lyrics{width:100%;height:100%;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-start;will-change:scroll-position;contain:layout paint}\n.lyric-line{width:100%;flex:none;text-align:left;font-size:clamp(25px,3vw,65px);line-height:1.15;font-weight:780;letter-spacing:-.045em;padding:.32em 0;opacity:.22;color:var(--muted);transform:translate3d(0,9px,0) scale(.988);filter:blur(1.6px);transition:opacity .28s ease,color .28s ease,transform .32s cubic-bezier(.2,.8,.2,1),filter .28s ease;overflow-wrap:anywhere}\n.lyric-line.active{opacity:1;color:var(--ink);transform:translate3d(0,0,0) scale(1);filter:blur(0)}\n.lyric-line.entering{animation:lineEnter .44s cubic-bezier(.16,1,.3,1) both}\n.word{display:inline-block;white-space:pre;opacity:.32;transform:translate3d(0,.12em,0);filter:blur(.3px);transition:opacity .18s ease,color .18s ease,transform .2s cubic-bezier(.2,.8,.2,1),filter .2s ease}\n.lyric-line.active .word.sung{opacity:1;color:var(--ink);transform:translate3d(0,0,0);filter:blur(0)}\n.lyric-line.active .word.current{opacity:1;color:var(--accent);transform:translate3d(0,-.025em,0);filter:blur(0);text-shadow:0 0 28px var(--accent-shadow)}\n.lyric-line.active .word.upcoming{opacity:.45;color:var(--muted);filter:blur(.55px)}\n.plain-text{margin:auto;white-space:pre-wrap;overflow:hidden;text-overflow:ellipsis;font-size:clamp(20px,2vw,38px);line-height:1.5;font-weight:650;max-height:72%;color:var(--ink)}\n#emptyState{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:32px;font-size:clamp(15px,1.3vw,24px);color:rgba(255,255,255,.46);letter-spacing:.02em}\n#connectionState{position:absolute;right:20px;bottom:15px;z-index:8;font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:rgba(255,255,255,.4);opacity:0;transition:opacity .3s ease;pointer-events:none}\n#connectionState.visible{opacity:1}\n@keyframes lineEnter{0%{opacity:0;transform:translate3d(0,20px,0) scale(.975);filter:blur(var(--motion-blur))}65%{opacity:1;filter:blur(.4px)}100%{opacity:1;transform:translate3d(0,0,0) scale(1);filter:blur(0)}}\n@media(max-width:900px){#app,#app.image-right{grid-template-columns:1fr;grid-template-rows:minmax(0,.75fr) minmax(0,1.25fr);grid-template-areas:\"visual\" \"lyrics\";gap:12px;padding:20px}#app.text-only{grid-template-rows:minmax(0,1fr)}.visual-pane{min-height:0}.visual-pane:before{inset:10% 24%}#visual{max-height:100%;max-width:80%}.lyrics-pane{padding:8px 18px 20px}#trackMeta{position:static;margin:0 18px 14px}.lyric-line{font-size:clamp(24px,5.4vw,44px)}}\n@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;filter:none!important}}\n/* Native desktop-layer mode: per-pixel transparency allows the existing Windows\n   wallpaper to remain visible under lyrics/artwork. Web/Wallpaper Engine preview\n   keeps its configurable solid background by default. */\nhtml.desktop-overlay,html.desktop-overlay body{background:transparent!important;background-color:transparent!important}\nhtml.desktop-overlay #app{background:transparent!important;background-color:transparent!important}\n</style>\n</head>\n<body>\n<main id=\"app\" class=\"image-left\">\n  <section class=\"visual-pane\" aria-hidden=\"true\"><img id=\"visual\" alt=\"\" decoding=\"async\" referrerpolicy=\"no-referrer\"></section>\n  <section class=\"lyrics-pane\" aria-label=\"Синхронизированный текст песни\">\n    <div id=\"trackMeta\"></div>\n    <div id=\"lyrics\"></div>\n    <div id=\"emptyState\">Открой Wavely и включи караоке</div>\n  </section>\n  <div id=\"connectionState\">Wavely connected</div>\n</main>\n<script>\n(() => {\n  'use strict';\n  const desktopOverlayMode = new URLSearchParams(location.search).get('desktop') === '1';\n  if (desktopOverlayMode) document.documentElement.classList.add('desktop-overlay');\n  const PORTS = Array.from({length:10}, (_, i) => 48621 + i);\n  const app = document.getElementById('app');\n  const visual = document.getElementById('visual');\n  const lyricsEl = document.getElementById('lyrics');\n  const metaEl = document.getElementById('trackMeta');\n  const emptyEl = document.getElementById('emptyState');\n  const connectionEl = document.getElementById('connectionState');\n  const state = { track:null, lyrics:[], plainText:'', synced:false, playing:false, positionSec:0, durationSec:0, playbackRate:1, timingOffsetMs:90, updatedAt:Date.now(), layout:'image-left', backgroundColor:'#080910', padding:64, visualOffsetX:0, visualOffsetY:0, visualUrl:'' };\n  let bridgeBase = '';\n  let lastLyricsKey = '';\n  let lastVisualSettingsKey = '';\n  let lyricNodes = [];\n  let lastActiveLine = -1;\n  let lastActiveWord = -1;\n  let scrollTarget = 0;\n  let lastVisualUrl = '';\n  let lastConnectionAt = 0;\n  let lastBridgeScanAt = 0;\n  let stateRequestInFlight = false;\n  let disconnectedAt = 0;\n  let clearedForDisconnect = false;\n  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));\n  function clearStaleStateAfterDisconnect() {\n    if (!disconnectedAt) disconnectedAt = Date.now();\n    if (clearedForDisconnect || Date.now() - disconnectedAt <= 2500) return;\n    clearedForDisconnect = true;\n    Object.assign(state, { track:null, lyrics:[], plainText:'', synced:false, playing:false, positionSec:0, durationSec:0 });\n    lastLyricsKey = '';\n    lastVisualSettingsKey = '';\n    lastVisualUrl = '';\n    lyricsEl.replaceChildren();\n    metaEl.textContent = '';\n    visual.removeAttribute('src');\n    visual.classList.remove('loaded');\n    app.classList.add('text-only');\n    emptyEl.textContent = 'Открой Wavely, чтобы продолжить';\n    emptyEl.style.display = 'grid';\n  }\n  const safeColor = value => /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : '#080910';\n  function contrastPalette(hex) {\n    const match = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));\n    const rgb = match ? [0,2,4].map(i => parseInt(match[1].slice(i,i+2),16)) : [8,9,16];\n    const linear = rgb.map(c => { const v=c/255; return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4); });\n    const lum = .2126*linear[0]+.7152*linear[1]+.0722*linear[2];\n    return lum>.42 ? {ink:'#15171c',muted:'rgba(21,23,28,.48)',accent:'#3049b8',shadow:'rgba(0,0,0,.16)'} : {ink:'#f8f9ff',muted:'rgba(248,249,255,.42)',accent:'#b9c6ff',shadow:'rgba(0,0,0,.28)'};\n  }\n  function positionNow() {\n    const elapsed = state.playing ? Math.max(0, Date.now() - state.updatedAt) / 1000 * clamp(Number(state.playbackRate) || 1, .25, 4) : 0;\n    return clamp((Number(state.positionSec) || 0) + elapsed - (clamp(Number(state.timingOffsetMs) || 0, 0, 500) / 1000), 0, state.durationSec > 0 ? state.durationSec : 86400);\n  }\n  function splitWords(text) {\n    return String(text || '').split(/(\\s+)/u).filter(Boolean);\n  }\n  function makeLine(line, index) {\n    const el = document.createElement('div');\n    el.className = 'lyric-line';\n    el.dataset.index = String(index);\n    if (state.animationMode === 'line') { el.textContent = String(line.text || ''); return el; }\n    for (const piece of splitWords(line.text)) {\n      if (/^\\s+$/u.test(piece)) el.appendChild(document.createTextNode(piece));\n      else {\n        const word = document.createElement('span');\n        word.className = 'word upcoming';\n        word.textContent = piece;\n        el.appendChild(word);\n      }\n    }\n    return el;\n  }\n  function rebuildLyrics() {\n    const key = `${state.lyricsVersion || 0}:${state.synced}:${state.animationMode}`;\n    if (key === lastLyricsKey) return;\n    lastLyricsKey = key;\n    lastActiveLine = -1;\n    lastActiveWord = -1;\n    lyricNodes = [];\n    lyricsEl.replaceChildren();\n    if (state.synced && state.lyrics.length) {\n      const fragment = document.createDocumentFragment();\n      state.lyrics.forEach((line, i) => {\n        const node = makeLine(line, i);\n        lyricNodes.push(node);\n        fragment.appendChild(node);\n      });\n      lyricsEl.appendChild(fragment);\n    } else if (state.plainText.trim()) {\n      const note = document.createElement('div');\n      note.className = 'lyrics-status';\n      note.style.cssText = 'padding:0 0 16px;color:rgba(255,255,255,.45);font-size:clamp(12px,1vw,18px);';\n      note.textContent = 'Текст не отслеживается';\n      const plain = document.createElement('div');\n      plain.className = 'plain-text';\n      plain.textContent = state.plainText;\n      lyricsEl.append(note, plain);\n    }\n  }\n  function activeIndexAt(time) {\n    let low = 0, high = state.lyrics.length - 1, active = -1;\n    while (low <= high) {\n      const mid = (low + high) >> 1;\n      if (state.lyrics[mid].time <= time) { active = mid; low = mid + 1; }\n      else high = mid - 1;\n    }\n    return active;\n  }\n  function wordIndexAt(index, time) {\n    const line = state.lyrics[index];\n    const node = lyricNodes[index];\n    const words = node ? node.querySelectorAll('.word') : [];\n    if (!line || !words.length) return -1;\n    const next = state.lyrics[index + 1];\n    const gap = next ? Math.max(.12, next.time - line.time) : words.length * .42 + .25;\n    // LRC обычно содержит только строковые таймкоды. Разбивка слов — визуальная оценка,\n    // а не заявка на точную фонемную/словную разметку.\n    const estimated = clamp(words.length * .42 + .16, .65, 7.5);\n    const duration = clamp(gap, .12, estimated);\n    const progress = clamp((time - line.time) / duration, 0, .99999);\n    return Math.floor(progress * words.length);\n  }\n  function centerOn(index) {\n    const node = lyricNodes[index];\n    if (!node) return;\n    scrollTarget = Math.max(0, node.offsetTop - (lyricsEl.clientHeight - node.offsetHeight) / 2);\n  }\n  function frame() {\n    const time = positionNow();\n    if (state.synced && state.lyrics.length) {\n      const index = activeIndexAt(time);\n      if (index !== lastActiveLine) {\n        if (lyricNodes[lastActiveLine]) lyricNodes[lastActiveLine].classList.remove('active');\n        lastActiveLine = index;\n        lastActiveWord = -1;\n        if (lyricNodes[index]) {\n          lyricNodes[index].classList.add('active');\n          lyricNodes[index].classList.remove('entering');\n          void lyricNodes[index].offsetWidth;\n          lyricNodes[index].classList.add('entering');\n          centerOn(index);\n        }\n      }\n      const wordIndex = index >= 0 ? wordIndexAt(index, time) : -1;\n      if (wordIndex !== lastActiveWord) {\n        const node = lyricNodes[index];\n        if (node) {\n          const words = node.querySelectorAll('.word');\n          words.forEach((word, i) => {\n            word.classList.toggle('sung', i < wordIndex);\n            word.classList.toggle('current', i === wordIndex);\n            word.classList.toggle('upcoming', i > wordIndex);\n          });\n        }\n        lastActiveWord = wordIndex;\n      }\n      const diff = scrollTarget - lyricsEl.scrollTop;\n      if (Math.abs(diff) > .5) lyricsEl.scrollTop += diff * .19;\n      else if (diff) lyricsEl.scrollTop = scrollTarget;\n    }\n    requestAnimationFrame(frame);\n  }\n  async function requestState() {\n    if (stateRequestInFlight) return;\n    stateRequestInFlight = true;\n    try {\n    if (!bridgeBase) {\n      lastBridgeScanAt = Date.now();\n      for (const port of PORTS) {\n        try {\n          const response = await fetch(`http://127.0.0.1:${port}/health`, { cache:'no-store' });\n          if (response.ok) { const health = await response.json(); if (health.ok && health.service === 'wavely-karaoke-wallpaper') { bridgeBase = `http://127.0.0.1:${port}`; break; } }\n        } catch {}\n      }\n    }\n    if (!bridgeBase) {\n      if (!disconnectedAt) disconnectedAt = Date.now();\n      connectionEl.textContent = 'Wavely не подключён';\n      connectionEl.classList.add('visible');\n      clearStaleStateAfterDisconnect();\n      return;\n    }\n    try {\n      const response = await fetch(`${bridgeBase}/api/state`, { cache:'no-store' });\n      if (!response.ok) throw new Error('offline');\n      const incoming = await response.json();\n      Object.assign(state, incoming);\n      lastConnectionAt = Date.now();\n      disconnectedAt = 0;\n      clearedForDisconnect = false;\n      connectionEl.textContent = 'Wavely connected';\n      connectionEl.classList.remove('visible');\n      applyVisualSettings();\n      rebuildLyrics();\n    } catch {\n      bridgeBase = '';\n      if (!disconnectedAt) disconnectedAt = Date.now();\n      connectionEl.textContent = 'Ожидание Wavely';\n      connectionEl.classList.add('visible');\n      // When Wavely exits, remove stale lyrics/artwork instead of leaving its last frame stuck.\n      clearStaleStateAfterDisconnect();\n    }\n    } finally {\n      stateRequestInFlight = false;\n    }\n  }\n  function applyVisualSettings() {\n    const color = safeColor(state.backgroundColor);\n    const padding = clamp(Number(state.padding) || 64, 12, 180);\n    const src = state.visualUrl || state.track?.artwork || '';\n    const visualSettingsKey = `${color}:${padding}:${state.layout}:${state.visualOffsetX}:${state.visualOffsetY}:${src}`;\n    if (visualSettingsKey !== lastVisualSettingsKey) {\n      lastVisualSettingsKey = visualSettingsKey;\n      const palette = contrastPalette(color);\n      document.documentElement.style.setProperty('--bg', color);\n      document.documentElement.style.setProperty('--ink', palette.ink);\n      document.documentElement.style.setProperty('--muted', palette.muted);\n      document.documentElement.style.setProperty('--accent', palette.accent);\n      document.documentElement.style.setProperty('--accent-shadow', palette.shadow);\n      document.documentElement.style.setProperty('--wallpaper-padding', `${padding}px`);\n      visual.style.setProperty('--visual-x', `${clamp(Number(state.visualOffsetX) || 0, -100, 100)}%`);\n      visual.style.setProperty('--visual-y', `${clamp(Number(state.visualOffsetY) || 0, -100, 100)}%`);\n      app.classList.toggle('image-right', state.layout === 'image-right');\n      app.classList.toggle('text-only', !src);\n    }\n    if (src !== lastVisualUrl) {\n      lastVisualUrl = src;\n      visual.classList.remove('loaded');\n      if (src) {\n        visual.onload = () => visual.classList.add('loaded');\n        visual.onerror = () => { visual.classList.remove('loaded'); app.classList.add('text-only'); };\n        visual.src = src;\n      } else visual.removeAttribute('src');\n    }\n    const title = state.track?.title || '';\n    const artist = state.track?.artist || '';\n    const metaText = title && artist ? `${artist}  /  ${title}` : (title || artist);\n    if (metaEl.textContent !== metaText) metaEl.textContent = metaText;\n    const hasLyrics = Boolean(state.synced && state.lyrics?.length) || Boolean(String(state.plainText || '').trim());\n    const shouldShowEmpty = !state.track || !hasLyrics;\n    emptyEl.style.display = shouldShowEmpty ? 'grid' : 'none';\n    if (!state.track) emptyEl.textContent = 'Открой Wavely и включи караоке';\n    else if (!hasLyrics) emptyEl.textContent = 'Текст не найден';\n  }\n  setInterval(() => {\n    if (bridgeBase || Date.now() - lastBridgeScanAt >= 1800) requestState();\n  }, 200);\n  requestState();\n  requestAnimationFrame(frame);\n  document.addEventListener('visibilitychange', () => { if (!document.hidden) requestState(); });\n})();\n</script>\n</body>\n</html>\n";

const wallpaperBridge = createWallpaperBridge({
    rootDir: path.join(app.getPath('userData'), 'WavelyWallpaperProject'),
    overlayHtml: EMBEDDED_WALLPAPER_OVERLAY_HTML,
    firstPort: 48621,
    lastPort: 48630
});
let wallpaperPreviewWindow = null;
let wallpaperDesktopWindow = null;
let wallpaperDesktopInstallInProgress = false;
let wallpaperDesktopRepairTimer = null;
let wallpaperDesktopRepairInProgress = false;
const wallpaperProjectFolder = () => path.join(app.getPath('userData'), 'WavelyWallpaperProject');
const wallpaperAssetFolder = () => path.join(wallpaperProjectFolder(), 'assets');
const wallpaperVisualConfigPath = () => path.join(wallpaperProjectFolder(), 'selected-visual.json');
const WALLPAPER_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']);

function scheduleWallpaperDesktopRepair() {
    if (!wallpaperDesktopWindow || wallpaperDesktopWindow.isDestroyed()) return;
    clearTimeout(wallpaperDesktopRepairTimer);
    wallpaperDesktopRepairTimer = setTimeout(async () => {
        wallpaperDesktopRepairTimer = null;
        if (!wallpaperDesktopWindow || wallpaperDesktopWindow.isDestroyed()) return;
        if (wallpaperDesktopInstallInProgress || wallpaperDesktopRepairInProgress) {
            scheduleWallpaperDesktopRepair();
            return;
        }

        wallpaperDesktopRepairInProgress = true;
        try {
            const nativeHandle = wallpaperDesktopWindow.getNativeWindowHandle();
            const hwnd = nativeHandle.length >= 8
                ? nativeHandle.readBigUInt64LE(0).toString()
                : String(nativeHandle.readUInt32LE(0));
            const attached = await attachWindowToDesktop(hwnd);
            if (!attached.success || !attached.verified) {
                console.warn('[Karaoke Wallpaper] Не удалось восстановить слой рабочего стола:', attached.error || 'Windows не подтвердил привязку.');
                return;
            }
            if (wallpaperDesktopWindow && !wallpaperDesktopWindow.isDestroyed()) {
                wallpaperDesktopWindow.showInactive();
            }
        } catch (error) {
            console.error('[Karaoke Wallpaper] Ошибка восстановления слоя рабочего стола:', error);
        } finally {
            wallpaperDesktopRepairInProgress = false;
        }
    }, 350);
}

async function restoreKaraokeWallpaperVisual() {
    try {
        const config = JSON.parse(await fs.promises.readFile(wallpaperVisualConfigPath(), 'utf8'));
        const filePath = path.resolve(String(config?.filePath || ''));
        const assetRoot = path.resolve(wallpaperAssetFolder()) + path.sep;
        const extension = path.extname(filePath).toLowerCase();
        if (!filePath.startsWith(assetRoot) || !WALLPAPER_IMAGE_EXTENSIONS.has(extension)) return;
        await fs.promises.access(filePath, fs.constants.R_OK);
        wallpaperBridge.setVisualFile(filePath);
    } catch { /* Нет ранее выбранного изображения — это нормально. */ }
}

async function openKaraokeWallpaperPreviewWindow(previewUrl) {
    if (wallpaperPreviewWindow && !wallpaperPreviewWindow.isDestroyed()) {
        wallpaperPreviewWindow.show();
        if (wallpaperPreviewWindow.isFocusable?.() !== false) wallpaperPreviewWindow.focus();
        return { success: true, alreadyOpen: true, previewUrl };
    }

    const preview = new BrowserWindow({
        width: 1180, height: 760, minWidth: 760, minHeight: 520,
        title: 'Wavely · Karaoke Overlay',
        backgroundColor: '#080910', show: false, autoHideMenuBar: true,
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    wallpaperPreviewWindow = preview;
    preview.on('closed', () => { if (wallpaperPreviewWindow === preview) wallpaperPreviewWindow = null; });
    try {
        await preview.loadURL(previewUrl);
        if (!preview.isDestroyed()) preview.show();
        return { success: true, previewUrl };
    } catch (error) {
        if (!preview.isDestroyed()) preview.destroy();
        if (wallpaperPreviewWindow === preview) wallpaperPreviewWindow = null;
        return { success: false, error: `Не удалось открыть предпросмотр: ${error?.message || 'ошибка загрузки'}` };
    }
}

ipcMain.handle('fetch-lyrics', async (_event, artist, title, durationMs = 0, metadata = {}) => {
    try {
        return await lyricsService.fetchLyrics({
            artist,
            title,
            durationMs,
            album: metadata && typeof metadata.album === 'string' ? metadata.album : ''
        });
    } catch (error) {
        console.error('[Lyrics] Ошибка получения текста:', error?.message || error);
        return { lyrics: null, synced: false, error: 'service_unavailable', cached: false, warnings: [] };
    }
});

// Старый renderer/API может вызывать этот канал отдельно; сохраняем совместимость.
ipcMain.handle('fetch-lyrics-fallback', async (_event, artist, title, durationMs = 0) => {
    try {
        const result = await lyricsService.fetchLyrics({ artist, title, durationMs });
        return result?.lyrics ? result : null;
    } catch (error) {
        console.warn('[Lyrics] Резервный поиск не удался:', error?.message || error);
        return null;
    }
});

// Only the trusted main renderer may publish state or control the wallpaper bridge.
ipcMain.handle('karaoke-wallpaper-start', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
        return { success: false, error: 'Недоверенный источник запроса.' };
    }
    const result = await wallpaperBridge.start();
    if (!result.success) return result;

    // Export a real filesystem copy so Wallpaper Engine can import it even when
    // Wavely is packaged into app.asar.
    const projectFolder = path.join(app.getPath('userData'), 'WavelyWallpaperProject');
    let htmlPath = path.join(projectFolder, 'index.html');
    let folderPath = projectFolder;
    try {
        await fs.promises.mkdir(projectFolder, { recursive: true });
        await fs.promises.writeFile(htmlPath, EMBEDDED_WALLPAPER_OVERLAY_HTML, 'utf8');
    } catch (error) {
        console.warn('[Karaoke Wallpaper] Не удалось экспортировать HTML в userData:', error?.message || error);
    }
    return { ...result, htmlPath, folderPath };
});

ipcMain.handle('karaoke-wallpaper-open-preview', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
        return { success: false, error: 'Недоверенный источник запроса.' };
    }
    const started = await wallpaperBridge.start();
    if (!started.success) return started;
    return openKaraokeWallpaperPreviewWindow(started.previewUrl);
});

ipcMain.handle('karaoke-wallpaper-install-desktop', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
        return { success: false, error: 'Недоверенный источник запроса.' };
    }
    if (process.platform !== 'win32') {
        return { success: false, error: 'Установка под иконки рабочего стола поддерживается сейчас в Windows. Открой предпросмотр вместо этого режима.' };
    }
    if (wallpaperDesktopInstallInProgress) {
        return { success: false, error: 'Установка уже выполняется.' };
    }
    if (wallpaperDesktopWindow && !wallpaperDesktopWindow.isDestroyed()) {
        return { success: true, alreadyInstalled: true, mode: 'native-desktop' };
    }

    wallpaperDesktopInstallInProgress = true;
    try {
        const started = await wallpaperBridge.start();
        if (!started.success) return started;

        // Wallpaper mode is deliberately restricted to the primary display.
        // Never union display bounds: that would make a virtual-screen-sized
        // window spanning every monitor and behaving like an ordinary app window.
        const primaryDisplay = screen.getPrimaryDisplay();
        const bounds = primaryDisplay.bounds;

        wallpaperDesktopWindow = new BrowserWindow({
            x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
            title: 'Wavely Desktop Karaoke Wallpaper',
            frame: false,
            // A wallpaper is a non-interactive composition layer over the
            // current Windows wallpaper; preserve the user's existing background.
            transparent: true,
            backgroundColor: '#00000000',
            show: false,
            focusable: false,
            skipTaskbar: true,
            resizable: false,
            movable: false,
            minimizable: false,
            maximizable: false,
            hasShadow: false,
            autoHideMenuBar: true,
            webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
        });
        wallpaperDesktopWindow.setIgnoreMouseEvents(true);
        wallpaperDesktopWindow.on('closed', () => { wallpaperDesktopWindow = null; });

        const desktopOverlayUrl = new URL(started.previewUrl);
        desktopOverlayUrl.searchParams.set('desktop', '1');
        await wallpaperDesktopWindow.loadURL(desktopOverlayUrl.toString());
        const nativeHandle = wallpaperDesktopWindow.getNativeWindowHandle();
        const hwnd = nativeHandle.length >= 8
            ? nativeHandle.readBigUInt64LE(0).toString()
            : String(nativeHandle.readUInt32LE(0));
        const attached = await attachWindowToDesktop(hwnd);
        // Require explicit confirmation that Windows found a screen-sized,
        // visible desktop host and that the HWND remained visible after parenting.
        if (!attached.success || !attached.verified) {
            if (wallpaperDesktopWindow && !wallpaperDesktopWindow.isDestroyed()) wallpaperDesktopWindow.destroy();
            wallpaperDesktopWindow = null;

            // A failed desktop install must not masquerade as an installed
            // wallpaper by opening a floating preview window.
            const reason = String(attached.error || 'Windows не подтвердил видимость слоя WorkerW.').replace(/[\r\n]+/g, ' ').trim();
            return {
                success: false,
                previewOpened: false,
                mode: 'desktop-install-failed',
                error: `Не удалось разместить под значками: ${reason}.`
            };
        }
        if (wallpaperDesktopWindow && !wallpaperDesktopWindow.isDestroyed()) wallpaperDesktopWindow.showInactive();
        // Once the wallpaper layer was attached, close any ordinary preview so
        // it cannot remain floating above the desktop layer.
        if (wallpaperPreviewWindow && !wallpaperPreviewWindow.isDestroyed()) {
            try { wallpaperPreviewWindow.close(); } catch {}
            wallpaperPreviewWindow = null;
        }
        return {
            success: true,
            mode: 'native-desktop',
            alreadyInstalled: false,
            message: `Караоке-обои подключены к слою рабочего стола на основном мониторе (${attached.primarySize || `${bounds.width}x${bounds.height}`}). Окно прозрачно и пропускает клики; исходные обои Windows остаются видимыми.`,
            verified: true
        };
    } catch (error) {
        if (wallpaperDesktopWindow && !wallpaperDesktopWindow.isDestroyed()) {
            try { wallpaperDesktopWindow.destroy(); } catch {}
        }
        wallpaperDesktopWindow = null;
        return { success: false, error: `Не удалось установить караоке-обои: ${error?.message || 'неизвестная ошибка'}` };
    } finally {
        wallpaperDesktopInstallInProgress = false;
    }
});

ipcMain.handle('karaoke-wallpaper-show-project', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
    const projectFolder = wallpaperProjectFolder();
    try {
        await fs.promises.mkdir(projectFolder, { recursive: true });
        const htmlPath = path.join(projectFolder, 'index.html');
        await fs.promises.writeFile(htmlPath, EMBEDDED_WALLPAPER_OVERLAY_HTML, 'utf8');
        shell.showItemInFolder(htmlPath);
        return true;
    } catch (error) {
        console.warn('[Karaoke Wallpaper] Не удалось открыть папку:', error?.message || error);
        return false;
    }
});

ipcMain.handle('karaoke-wallpaper-pick-visual', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return { success: false, error: 'Недоверенный источник запроса.' };
    const picked = await dialog.showOpenDialog(mainWindow, {
        title: 'Выбери изображение для караоке',
        properties: ['openFile'],
        filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] }]
    });
    if (picked.canceled || !picked.filePaths?.[0]) return { success: false, canceled: true };
    const sourcePath = picked.filePaths[0];
    const extension = path.extname(sourcePath).toLowerCase();
    if (!WALLPAPER_IMAGE_EXTENSIONS.has(extension)) return { success: false, error: 'Выбери PNG, JPG, WEBP, GIF или AVIF.' };
    try {
        const stat = await fs.promises.stat(sourcePath);
        if (!stat.isFile() || stat.size <= 0 || stat.size > 20 * 1024 * 1024) return { success: false, error: 'Размер картинки должен быть не больше 20 МБ.' };
        const assetsFolder = wallpaperAssetFolder();
        await fs.promises.mkdir(assetsFolder, { recursive: true });
        for (const ext of WALLPAPER_IMAGE_EXTENSIONS) {
            const oldPath = path.join(assetsFolder, `custom-visual${ext}`);
            if (path.resolve(oldPath) !== path.resolve(sourcePath)) await fs.promises.rm(oldPath, { force: true }).catch(() => {});
        }
        const destination = path.join(assetsFolder, `custom-visual${extension}`);
        if (path.resolve(sourcePath) !== path.resolve(destination)) await fs.promises.copyFile(sourcePath, destination);
        await fs.promises.writeFile(wallpaperVisualConfigPath(), JSON.stringify({ filePath: destination }), 'utf8');
        wallpaperBridge.setVisualFile(destination);
        const started = await wallpaperBridge.start();
        const displayUrl = pathToFileURL(destination).href;
        return { success: true, displayUrl, wallpaperUrl: started.success ? started.visualUrl : '', filename: path.basename(sourcePath), bridgeStarted: Boolean(started.success), error: started.success ? '' : started.error };
    } catch (error) {
        console.warn('[Karaoke Wallpaper] Не удалось загрузить изображение:', error?.message || error);
        return { success: false, error: `Не удалось загрузить изображение: ${error?.message || 'ошибка файла'}` };
    }
});

ipcMain.handle('karaoke-wallpaper-clear-visual', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
    wallpaperBridge.setVisualFile(null);
    await fs.promises.rm(wallpaperVisualConfigPath(), { force: true }).catch(() => {});
    return true;
});

ipcMain.handle('karaoke-wallpaper-stop', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
    if (wallpaperDesktopWindow && !wallpaperDesktopWindow.isDestroyed()) { try { wallpaperDesktopWindow.destroy(); } catch {} }
    wallpaperDesktopWindow = null;
    await wallpaperBridge.stop();
    if (wallpaperPreviewWindow && !wallpaperPreviewWindow.isDestroyed()) { wallpaperPreviewWindow.close(); wallpaperPreviewWindow = null; }
    return true;
});

ipcMain.on('karaoke-wallpaper-state', (event, state) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
    wallpaperBridge.updateState(state);
});

ipcMain.handle('karaoke-wallpaper-copy', (event, value) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
    clipboard.writeText(String(value || '').slice(0, 2000));
    return true;
});

// Обработчик для изменения скорости внутри iframe SoundCloud
ipcMain.handle('set-widget-playback-rate', async (event, rate) => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;

    const frames = mainWindow.webContents.mainFrame.frames;
    const scFrame = frames.find(f => f.url.includes('soundcloud.com'));
    if (!scFrame) return false;

    // Скрипт, который сам ждет появления <video> или <audio> и меняет скорость
    const code = `
        (function() {
            return new Promise((resolve) => {
                let attempts = 0;
                const maxAttempts = 50; // ~5 секунд
                const timer = setInterval(() => {
                    const media = document.querySelector('video, audio');
                    if (media) {
                        clearInterval(timer);
                        media.playbackRate = ${rate};
                        resolve(true);
                    } else if (++attempts >= maxAttempts) {
                        clearInterval(timer);
                        resolve(false);
                    }
                }, 100);
            });
        })();
    `;

    try {
        // userGesture: true снимает некоторые ограничения на выполнение в iframe
        const result = await scFrame.executeJavaScript(code, true);
        return result === true;
    } catch (err) {
        console.error('[Speed] Ошибка в iframe:', err);
        return false;
    }
});
ipcMain.handle('create-game-room', async (event, playerName) => {
    const roomId = generateRoomCode();
    const roomData = { id: roomId, host: playerName, hostId: event.sender.id, guest: null, guestId: null, status: 'waiting', players: { [playerName]: { score: 0, ready: false } }, createdAt: Date.now() };
    await set(ref(db, `rooms/${roomId}`), roomData);
    activeRooms.set(roomId, roomData);
    onValue(ref(db, `rooms/${roomId}`), (snapshot) => {
        const data = snapshot.val();
        if (data) { activeRooms.set(roomId, data); if (event.sender && !event.sender.isDestroyed()) event.sender.send('room-updated', data); }
    });
    return { roomId, roomData };
});

ipcMain.handle('join-game-room', async (event, roomId, playerName) => {
    const roomRef = ref(db, `rooms/${roomId}`);
    const snapshot = await new Promise((resolve) => onValue(roomRef, (snap) => resolve(snap.val()), { onlyOnce: true }));
    if (!snapshot) return { error: 'Комната не найдена' };
    if (snapshot.status !== 'waiting') return { error: 'Комната уже занята' };
    await update(roomRef, { guest: playerName, guestId: event.sender.id, status: 'ready', [`players/${playerName}`]: { score: 0, ready: false } });
    onValue(roomRef, (roomSnapshot) => {
        const data = roomSnapshot.val();
        if (data) { activeRooms.set(roomId, data); if (event.sender && !event.sender.isDestroyed()) event.sender.send('room-updated', data); }
    });
    return { success: true, room: snapshot };
});

ipcMain.handle('update-game-status', async (event, roomId, status, data) => { await update(ref(db, `rooms/${roomId}`), { status, ...data }); return { success: true }; });
ipcMain.handle('update-player-score', async (event, roomId, playerName, score) => { await update(ref(db, `rooms/${roomId}/players/${playerName}`), { score }); return { success: true }; });
ipcMain.handle('delete-game-room', async (event, roomId) => { await remove(ref(db, `rooms/${roomId}`)); activeRooms.delete(roomId); return { success: true }; });
ipcMain.handle('get-game-rooms', async () => {
    const snapshot = await new Promise((resolve) => onValue(ref(db, 'rooms'), (snap) => resolve(snap.val()), { onlyOnce: true }));
    if (!snapshot) return [];
    return Object.values(snapshot).filter(room => room.status === 'waiting');
});

ipcMain.handle('share-playlist', async (_event, playlistData) => {
    try {
        if (!playlistData || typeof playlistData.name !== 'string' || !Array.isArray(playlistData.tracks)) return { success: false, error: 'Некорректные данные' };
        const code = generatePlaylistCode();
        await set(ref(db, `shared_playlists/${code}`), { code, name: playlistData.name, tracks: playlistData.tracks, createdBy: playlistData.createdBy || 'Unknown', createdAt: Date.now(), downloads: 0 });
        return { success: true, code };
    } catch (error) { return { success: false, error: error.message }; }
});

ipcMain.handle('get-shared-playlist', async (_event, code) => {
    try {
        const cleanCode = String(code || '').trim().toUpperCase();
        if (!/^[A-HJ-NP-Z2-9]{6}$/.test(cleanCode)) return { error: 'Плейлист не найден.' };
        const snapshot = await new Promise((resolve) => onValue(ref(db, `shared_playlists/${cleanCode}`), snap => resolve(snap.val()), { onlyOnce: true }));
        if (!snapshot) return { error: 'Плейлист не найден.' };
        await update(ref(db, `shared_playlists/${cleanCode}`), { downloads: (snapshot.downloads || 0) + 1 });
        return { success: true, name: snapshot.name, tracks: snapshot.tracks, createdBy: snapshot.createdBy };
    } catch (error) { return { error: error.message }; }
});

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const dbPath = path.join(app.getPath('userData'), 'db_vibe.json');
const playbackStatePath = path.join(app.getPath('userData'), 'playback-state.json');
let dbWriteQueue = Promise.resolve();
let playbackWriteQueue = Promise.resolve();
let playbackStatesCache = null;
function enqueueDbWrite(operation) {
    const pending = dbWriteQueue.then(operation);
    dbWriteQueue = pending.catch(() => {});
    return pending;
}

function enqueuePlaybackWrite(operation) {
    const pending = playbackWriteQueue.then(operation);
    playbackWriteQueue = pending.catch(() => {});
    return pending;
}

async function loadPlaybackStates() {
    if (playbackStatesCache) return playbackStatesCache;
    try {
        const parsed = JSON.parse(await fs.promises.readFile(playbackStatePath, 'utf8'));
        playbackStatesCache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        playbackStatesCache = {};
    }
    return playbackStatesCache;
}

async function writePlaybackStates(states) {
    const temporaryPath = `${playbackStatePath}.tmp`;
    await fs.promises.writeFile(temporaryPath, JSON.stringify(states));
    await fs.promises.rename(temporaryPath, playbackStatePath);
}

async function writeDatabase(serialized) {
    const temporaryPath = `${dbPath}.tmp`;
    await fs.promises.writeFile(temporaryPath, serialized);
    await fs.promises.rename(temporaryPath, dbPath);
}

// Обработчики базы данных
ipcMain.handle('db-save', async (event, data) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        !data.users || typeof data.users !== 'object' || Array.isArray(data.users)) return false;
    try {
        const serialized = JSON.stringify(data);
        await enqueueDbWrite(() => writeDatabase(serialized));
        return true; 
    } catch (error) {
        console.error('Не удалось сохранить базу данных:', error);
        return false; 
    } 
});

ipcMain.handle('db-load', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return {};
    try {
        const data = await enqueueDbWrite(async () => JSON.parse(await fs.promises.readFile(dbPath, 'utf8')));
        if (data?.users && typeof data.users === 'object') {
            try {
                await enqueuePlaybackWrite(async () => {
                    const states = await loadPlaybackStates();
                    let hasRemovedUsers = false;
                    for (const username of Object.keys(states)) {
                        if (!data.users[username]) {
                            delete states[username];
                            hasRemovedUsers = true;
                        } else {
                            data.users[username].lastPlayback = states[username];
                        }
                    }
                    if (hasRemovedUsers) await writePlaybackStates(states);
                });
            } catch (error) {
                console.error('Не удалось загрузить сохранённые позиции:', error);
            }
        }
        return data;
    } catch (error) {
        if (error.code !== 'ENOENT') console.error('Не удалось загрузить базу данных:', error);
        return {};
    }
});

ipcMain.handle('auth-create-password-hash', async (event, password) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
        return { success: false, error: 'invalid_request' };
    }
    try {
        return { success: true, credential: await hashPassword(password) };
    } catch (error) {
        console.error('Не удалось создать пароль учётной записи:', error);
        return { success: false, error: 'invalid_password' };
    }
});

ipcMain.handle('auth-verify-password', async (event, username, password) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents ||
        typeof username !== 'string' || !username.trim() ||
        typeof password !== 'string' || password.length > 1024) {
        return { success: false, error: 'invalid_request' };
    }

    try {
        return await enqueueDbWrite(async () => {
            let data;
            try {
                data = JSON.parse(await fs.promises.readFile(dbPath, 'utf8'));
            } catch (error) {
                if (error.code === 'ENOENT') return { success: false, error: 'account_not_found' };
                throw error;
            }

            const user = data?.users?.[username];
            if (!user || typeof user !== 'object') return { success: false, error: 'account_not_found' };

            if (user.passwordAlgorithm === 'scrypt') {
                const valid = await verifyPassword(password, user);
                return valid
                    ? { success: true, credential: { passwordAlgorithm: user.passwordAlgorithm, passwordSalt: user.passwordSalt, passwordHash: user.passwordHash } }
                    : { success: false, error: 'invalid_credentials' };
            }

            const credential = await migrateLegacyPassword(user, password);
            if (!credential) return { success: false, error: 'invalid_credentials' };
            await writeDatabase(JSON.stringify(data));
            return { success: true, credential };
        });
    } catch (error) {
        console.error('Не удалось проверить пароль учётной записи:', error);
        return { success: false, error: 'storage_error' };
    }
});

async function fetchFreshClientId() {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 1500);
        const res = await fetch('https://soundcloud.com', { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: controller.signal });
        clearTimeout(timeoutId);
        if (!res.ok) return activeClientId;
        const html = await res.text();
        const scriptMatches = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^\"]+\.js)"/g)].map(m => m[1]);
        for (let i = scriptMatches.length - 1; i >= Math.max(0, scriptMatches.length - 3); i--) {
            try {
                const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 1000);
                const jsRes = await fetch(scriptMatches[i], { signal: ctrl.signal });
                clearTimeout(tm);
                const match = (await jsRes.text()).match(/client_id["']?\s*[:=]\s*["']([a-zA-Z0-9]{32})["']/);
                if (match && match[1]) { activeClientId = match[1]; return activeClientId; }
            } catch {}
        }
    } catch {}
    return activeClientId;
}
async function fetchScApi(endpointUrl) {
    const sep = endpointUrl.includes('?') ? '&' : '?';
    let url = `${endpointUrl}${sep}client_id=${activeClientId}`;
    try {
        let res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' } });
        let data = res.ok ? await res.json() : null;

        // Если 401/403 ИЛИ данные пустые (протух ключ) — обновляем ключ
        if (res.status === 401 || res.status === 403 || !data || (data.collection && data.collection.length === 0)) {
            await fetchFreshClientId();
            res = await fetch(`${endpointUrl}${sep}client_id=${activeClientId}`, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' } });
            data = res.ok ? await res.json() : null;
        }
        return data;
    } catch { return null; }
}

function cleanTitle(title) {
    if (!title) return 'Без названия';
    return title.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s*\[.*?\]\s*/g, ' ').replace(/\s*-\s*(Original|Remix|Edit|Version|Mix|Radio|Club|Extended|Acoustic|Instrumental|Live|Cover|Remaster|Re-?master|Deluxe|Bonus|Explicit|Clean).*$/i, '').replace(/\s+/g, ' ').trim();
}

function isOriginalSpotifyVersion(title) {
    return !/\b(?:remix(?:es)?|radio(?:\s+(?:edit|version))?|live|acoustic|cover|instrumental|extended\s+mix)\b/i.test(String(title || ''));
}

// HLS или progressive — годится для iframe-виджета, но НЕ для Web Audio.
function hasAnySoundCloudTranscoding(track) {
    return track?.media?.transcodings?.some(t => ['hls', 'progressive'].includes(t?.format?.protocol)) === true;
}
// Только progressive — единственный формат, который <audio> + Web Audio умеют играть.
function hasProgressiveSoundCloudTranscoding(track) {
    return track?.media?.transcodings?.some(t => t?.format?.protocol === 'progressive') === true;
}

function getScTrackMetadata(item) {
    const metadata = {};
    if (item.genre) metadata.genre = item.genre;
    const tags = [...String(item.tag_list || '').matchAll(/"([^"]+)"|#([^\s]+)/g)].map(match => (match[1] || match[2] || '').replace(/^#/, '').trim()).filter(Boolean);
    if (tags.length) metadata.tags = tags;
    return metadata;
}

function formatScItem(item) {
    if (!item) return null;
    if (!item.permalink_url && !item.id) return null;

    let artwork = item.artwork_url || item.user?.avatar_url || null;
    if (artwork && typeof artwork === 'string') {
        artwork = artwork.replace('-large', '-t500x500').replace('-badge', '-t500x500').replace('-small', '-t500x500');
    }
    
    const isPlaylist = item.kind === 'playlist' || Array.isArray(item.tracks) || String(item.permalink_url || '').includes('/sets/');
    
    return {
        id: item.id || item.permalink_url, 
        title: String(item.title || 'Без названия').trim(),
        searchTitle: String(item.title || 'Без названия'),
        searchArtist: String(item.publisher_metadata?.artist || item.metadata_artist || item.user?.username || 'SoundCloud'),
        // Keep the uploader for display, but pass provider-supplied artist metadata
        // to lyrics search when it differs from the account username.
        lyricsTitle: String(item.title || 'Без названия'),
        lyricsArtist: String(item.publisher_metadata?.artist || item.metadata_artist || item.user?.username || 'SoundCloud'),
        author: item.user?.username || 'SoundCloud',
        url: item.permalink_url || `https://soundcloud.com/track/${item.id}`, 
        artwork, 
        source: 'soundcloud',
        type: isPlaylist ? 'playlists' : 'tracks',
        ...(isPlaylist ? {} : { 
            lyricsTitle: String(item.title || 'Без названия'),
            duration: Number(item.duration) || 0, 
            playable: item.playable !== false && item.streamable !== false && hasAnySoundCloudTranscoding(item), 
            hasPlayableTranscoding: hasAnySoundCloudTranscoding(item), 
            hasProgressive: hasProgressiveSoundCloudTranscoding(item) 
        }),
        ...getScTrackMetadata(item)
    };
}


async function findSoundCloudCandidates(query, minScore = 48) {
    const data = await fetchScApi(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&limit=10`);
    const candidates = (data?.collection || []).filter(track => track?.id && track.permalink_url);
    return rankSearchResults(candidates, query, minScore);
}

async function getSoundCloudTranscodedStream(transcodings, protocol) {
    for (const transcoding of transcodings || []) {
        if (transcoding?.format?.protocol !== protocol || !transcoding.url) continue;
        const data = await fetchScApi(transcoding.url);
        if (typeof data?.url === 'string' && /^https?:\/\//i.test(data.url)) return data.url;
    }
    return null;
}

async function getExactSoundCloudStream(trackUrl, protocols = ['progressive']) {
    let parsed;
    try { parsed = new URL(String(trackUrl || '')); } catch { return null; }
    const host = parsed.hostname.toLowerCase();
    if (!(host === 'soundcloud.com' || host === 'www.soundcloud.com' || host.endsWith('.soundcloud.com'))) return null;
    if (!/^\/(?!search(?:\/|$)|sets(?:\/|$))[^/]+\/[^/]+/.test(parsed.pathname)) return null;

    const resolved = await fetchScApi(`https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(parsed.href)}`);
    if (!resolved?.id || !resolved?.media?.transcodings?.length || resolved.playable === false || resolved.streamable === false) return null;
    for (const protocol of protocols) {
        const streamUrl = await getSoundCloudTranscodedStream(resolved.media.transcodings, protocol);
        if (streamUrl) return { streamUrl, protocol, track: resolved };
    }
    return null;
}

async function findSoundCloudFallback(query, excludeUrl, protocols = ['progressive']) {
    const candidates = (await findSoundCloudCandidates(query, 60))
        .filter(track => track.streamable !== false && track.playable !== false && track.permalink_url !== excludeUrl && isOriginalSpotifyVersion(track.title));

    for (const protocol of protocols) {
        for (const track of candidates.slice(0, 5)) {
            const streamUrl = await getSoundCloudTranscodedStream(track.media?.transcodings, protocol);
            if (streamUrl) return { streamUrl, protocol, track };
        }
    }
    return null;
}

async function resolveSoundCloudFallbackSource(query, excludeUrl, protocols) {
    if (/^https?:\/\/(?:www\.)?soundcloud\.com\//i.test(query)) {
        const exact = await getExactSoundCloudStream(query, protocols);
        return exact ? { url: exact.streamUrl, protocol: exact.protocol } : null;
    }

    const match = await findSoundCloudFallback(query, excludeUrl, protocols);
    return match ? { url: match.streamUrl, protocol: match.protocol } : null;
}
// ==========================================
// УПРАВЛЕНИЕ ОКНОМ (Простое и надежное)
// ==========================================
// Управление безрамочным окном (сворачивание)
ipcMain.on('window-minimize', () => { 
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.minimize(); 
    }
});
// Закрытие запускает анимацию в renderer; повторный IPC принимается только после её окончания.
ipcMain.on('window-close', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
    if (mainWindowCloseAllowed) {
        mainWindow.close();
        return;
    }
    if (!mainWindowCloseAnimationRunning) {
        beginMainWindowCloseAnimation();
        return;
    }

    // На этом канале renderer сообщает об окончании, повторно вызывая windowClose().
    // Проверяем флаг в странице, чтобы случайный повторный клик не обрывал анимацию.
    try {
        const isFinished = await mainWindow.webContents.executeJavaScript(
            'window.__windowCloseAnimationDone === true', true
        );
        if (isFinished) finishMainWindowCloseAnimation();
    } catch { /* Таймер ниже закроет окно, если renderer уже недоступен. */ }
});


let normalBounds = null;
let customWindowMaximized = false;
let windowBoundsAnimationToken = 0;
let windowBoundsAnimationInProgress = false;
let closeSnapshotDataUrl = '';
let closeSnapshotTimer = null;
let closeSnapshotInFlight = false;
let closeOverlay = null;
let closeOverlayPoll = null;

function sendMaximizedState(isMaximized) {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('window-maximized-status', Boolean(isMaximized));
    }
}

// Универсальное «спасение» окна: возвращает видимость, чинит bounds и
// принудительно перерисовывает прозрачное окно (иначе Windows DWM оставляет его невидимым).
function ensureMainWindowVisible() {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();

    const bounds = mainWindow.getBounds();
    const displays = screen.getAllDisplays();
    const onScreen = displays.some(d => {
        const wa = d.workArea;
        return bounds.x + bounds.width  > wa.x &&
               bounds.x                 < wa.x + wa.width &&
               bounds.y + bounds.height > wa.y &&
               bounds.y                 < wa.y + wa.height;
    });

    let target = bounds;
    if (!onScreen || bounds.width < 60 || bounds.height < 60) {
        const wa = screen.getPrimaryDisplay().workArea;
        const width  = Math.max(900, Math.min(1400, bounds.width  || 1200));
        const height = Math.max(600, Math.min(900,  bounds.height || 800));
        target = {
            x: wa.x + Math.round((wa.width  - width)  / 2),
            y: wa.y + Math.round((wa.height - height) / 2),
            width, height
        };
    }

    // 1) Возвращаем корректные bounds
    try { mainWindow.setBounds(target, false); } catch {}

    // 2) Форсируем repaint прозрачного окна: 1px-нудж + opacity-нудж.
    try {
        mainWindow.setBounds({ ...target, width: target.width + 1, height: target.height + 1 }, false);
        setTimeout(() => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            try { mainWindow.setBounds(target, false); } catch {}
            try {
                mainWindow.setOpacity(0.99);
                setTimeout(() => {
                    if (mainWindow && !mainWindow.isDestroyed()) {
                        try { mainWindow.setOpacity(1); } catch {}
                    }
                }, 16);
            } catch {}
        }, 30);
    } catch {}
}
// Animate the actual native window rectangle. This avoids DOM scale/blur effects and works
// for a frameless transparent BrowserWindow where the standard DWM maximize tween may be absent.
function animateMainWindowBounds(targetBounds, onComplete) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const window = mainWindow;
    const token = ++windowBoundsAnimationToken;
    const from = window.getBounds();
    const to = {
        x: Math.round(targetBounds.x), y: Math.round(targetBounds.y),
        width: Math.max(320, Math.round(targetBounds.width)),
        height: Math.max(240, Math.round(targetBounds.height))
    };
    const startedAt = Date.now();
    const duration = 265;
    windowBoundsAnimationInProgress = true;
    const tick = () => {
        if (token !== windowBoundsAnimationToken || !mainWindow || mainWindow.isDestroyed() || mainWindow !== window) return;
        const progress = Math.min(1, (Date.now() - startedAt) / duration);
        // Ease-out cubic: quick start, smooth stop, no overshoot or pulse.
        const eased = 1 - Math.pow(1 - progress, 3);
        const bounds = {
            x: Math.round(from.x + (to.x - from.x) * eased),
            y: Math.round(from.y + (to.y - from.y) * eased),
            width: Math.round(from.width + (to.width - from.width) * eased),
            height: Math.round(from.height + (to.height - from.height) * eased)
        };
        try { window.setBounds(bounds, false); } catch {}
        if (progress < 1) {
            setTimeout(tick, 16);
        } else {
    try { window.setBounds(to, false); } catch {}
    windowBoundsAnimationInProgress = false;
    // Защита от «невидимого» окна после ресайза прозрачного BrowserWindow.
    setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            if (!mainWindow.isVisible()) mainWindow.show();
        }
    }, 60);
    if (typeof onComplete === 'function') onComplete();
}
    };
    tick();
}

function toggleMainWindowMaximize() {
    if (!mainWindow || mainWindow.isDestroyed() || windowBoundsAnimationInProgress) return;

    // 1) Выход из нативного полноэкранного режима
    if (mainWindow.isFullScreen()) {
        windowBoundsAnimationToken++;
        windowBoundsAnimationInProgress = false;
        mainWindow.setFullScreen(false);
        // Ждём, пока ОС отпустит fullscreen, затем «спасаем» окно.
        setTimeout(() => {
            ensureMainWindowVisible();
            sendMaximizedState(Boolean(customWindowMaximized || mainWindow?.isMaximized()));
        }, 150);
        return;
    }

    // 2) Нативный maximize (например, Win+Up) — снимаем штатно, потом спасаем
    if (mainWindow.isMaximized()) {
        customWindowMaximized = false;
        mainWindow.unmaximize();
        sendMaximizedState(false);
        setTimeout(ensureMainWindowVisible, 120);
        return;
    }

    // 3) Наш кастомный maximize → restore
    if (customWindowMaximized) {
        const restoreBounds = normalBounds || { x: 100, y: 100, width: 1200, height: 800 };
        customWindowMaximized = false;
        mainWindow.setResizable(true);
        animateMainWindowBounds(restoreBounds, () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
                normalBounds = mainWindow.getBounds();
            }
            // Ключевой момент: после ресайза прозрачного окна DWM может не перерисовать.
            ensureMainWindowVisible();
            sendMaximizedState(false);
        });
        return;
    }

    // 4) Кастомный maximize
    normalBounds = mainWindow.getBounds();
    const display = screen.getDisplayMatching(normalBounds);
    const targetBounds = display.workArea;
    customWindowMaximized = true;
    mainWindow.setResizable(false);
    sendMaximizedState(true);
    animateMainWindowBounds(targetBounds, () => sendMaximizedState(true));
}

ipcMain.on('window-maximize', (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
    toggleMainWindowMaximize();
});

async function savePlaybackStateToDatabase(state) {
    if (typeof state?.user !== 'string' || !state.user || !Number.isFinite(state.position)) return false;
    const sanitizeTrack = track => {
        if (!track || typeof track !== 'object' || typeof track.url !== 'string' || !track.url.trim() || track.url.length > 4096) return null;
        const sanitized = {};
        const stringFields = ['id', 'title', 'author', 'url', 'artwork', 'source', 'type', 'fallbackQuery', 'searchTitle', 'searchArtist', 'lyricsTitle', 'lyricsArtist', 'track_token'];
        for (const field of stringFields) {
            if (typeof track[field] === 'string')             sanitized[field] = field === 'url' ? track[field] : track[field].slice(0, 2048);
        }
        if (Number.isFinite(track.duration)) sanitized.duration = track.duration;
        for (const field of ['isPreview', 'isFallbackOnly', 'playable', 'hasPlayableTranscoding', 'hasProgressive']) {
            if (typeof track[field] === 'boolean') sanitized[field] = track[field];
        }
        return sanitized;
    };
    const sanitizeQueue = queue => Array.isArray(queue)
        ? queue.slice(0, 500).map(sanitizeTrack).filter(Boolean)
        : null;
    const queue = sanitizeQueue(state.queue);
    const originalQueue = sanitizeQueue(state.originalQueue);
    const track = sanitizeTrack(state.track);
    if (!track && !queue?.length && !originalQueue?.length) return false;
    return enqueuePlaybackWrite(async () => {
        const states = await loadPlaybackStates();
        const previous = states[state.user];
        states[state.user] = {
            track,
            position: Math.max(0, state.position),
            savedAt: Number.isFinite(state.savedAt) ? state.savedAt : Date.now(),
            queue: queue || previous?.queue || [],
            originalQueue: originalQueue || previous?.originalQueue || [],
            shuffle: typeof state.shuffle === 'boolean' ? state.shuffle : Boolean(previous?.shuffle),
            repeatMode: Number.isInteger(state.repeatMode) && state.repeatMode >= 0 && state.repeatMode <= 2
                ? state.repeatMode
                : (Number.isInteger(previous?.repeatMode) ? previous.repeatMode : 0)
        };
        try {
            await writePlaybackStates(states);
        } catch (error) {
            if (previous) states[state.user] = previous;
            else delete states[state.user];
            throw error;
        }
        return true;
    }).catch(error => {
        console.error('Не удалось сохранить позицию:', error);
        return false;
    });
}

// Сохранение состояния воспроизведения
ipcMain.handle('playback-state-save', async (event, state) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
    return savePlaybackStateToDatabase(state);
});

let mainWindow = null;
let miniWindow = null;
let activeClientId = 'a3e059563d7fd3372b49b37f00a00bcf';
let mainWindowCloseAnimationRunning = false;
let mainWindowCloseAllowed = false;
let mainWindowCloseSafetyTimer = null;

function finishMainWindowCloseAnimation() {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindowCloseAllowed) return;
    mainWindowCloseAllowed = true;
    mainWindowCloseAnimationRunning = false;
    if (mainWindowCloseSafetyTimer) {
        clearTimeout(mainWindowCloseSafetyTimer);
        mainWindowCloseSafetyTimer = null;
    }
    if (closeOverlayPoll) { clearInterval(closeOverlayPoll); closeOverlayPoll = null; }
    if (closeOverlay && !closeOverlay.isDestroyed()) {
        try { closeOverlay.destroy(); } catch {}
        closeOverlay = null;
    }
    // Возвращаем opacity и bounds, чтобы Electron закрыл нормально окно, а не «невидимку».
    try {
        if (!mainWindow.isDestroyed()) {
            mainWindow.setOpacity(1);
            mainWindow.setSkipTaskbar(false);
        }
    } catch {}
    mainWindow.close();
}

function refreshCloseSnapshotCache() {
    const targetWindow = mainWindow;
    if (!targetWindow || targetWindow.isDestroyed() || !targetWindow.isVisible() ||
        !targetWindow.isFocused() || targetWindow.webContents.isDevToolsOpened() ||
        mainWindowCloseAnimationRunning || windowBoundsAnimationInProgress || closeSnapshotInFlight || targetWindow.webContents.isLoading()) return;
    closeSnapshotInFlight = true;
    targetWindow.webContents.capturePage().then((image) => {
        if (!image || image.isEmpty?.() || targetWindow !== mainWindow || targetWindow.isDestroyed() || mainWindowCloseAnimationRunning) return;
        // Resize oversized physical-pixel captures before encoding to reduce CPU, memory and startup lag.
        const size = image.getSize();
        const usableImage = size.width > 1000 ? image.resize({ width: 1000 }) : image;
        closeSnapshotDataUrl = usableImage.toDataURL();
    }).catch(() => {}).finally(() => { closeSnapshotInFlight = false; });
}

async function beginMainWindowCloseAnimation() {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindowCloseAnimationRunning || mainWindowCloseAllowed) return;
    mainWindowCloseAnimationRunning = true;

    const targetWindow = mainWindow;
    mainWindowCloseSafetyTimer = setTimeout(() => finishMainWindowCloseAnimation(), 5000);
    try {
        const playbackState = await targetWindow.webContents.executeJavaScript(
            'window.__getPlaybackSnapshotForExit?.()',
            true
        );
        if (playbackState) await savePlaybackStateToDatabase(playbackState);
    } catch (error) {
        console.error('Не удалось сохранить позицию перед закрытием:', error);
    }
    if (targetWindow !== mainWindow || targetWindow.isDestroyed()) return;

    windowBoundsAnimationToken++;
    windowBoundsAnimationInProgress = false;
    if (closeSnapshotTimer) { clearInterval(closeSnapshotTimer); closeSnapshotTimer = null; }
    if (mainWindowCloseSafetyTimer) clearTimeout(mainWindowCloseSafetyTimer);
    mainWindowCloseSafetyTimer = setTimeout(() => finishMainWindowCloseAnimation(), 2600);

    const bounds = targetWindow.getBounds();
    const W = bounds.width;
    const H = bounds.height;

    const startOverlay = (dataUrl) => {
        if (!dataUrl || !dataUrl.startsWith('data:image/')) {
            finishMainWindowCloseAnimation();
            return;
        }
        try {
            closeOverlay = new BrowserWindow({
                x: bounds.x, y: bounds.y, width: W, height: H,
                frame: false,
                transparent: true,
                hasShadow: false,
                skipTaskbar: true,
                resizable: false,
                movable: false,
                focusable: false,
                show: false,
                backgroundColor: '#00000000',
                webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
            });
            closeOverlay.setIgnoreMouseEvents(true);
            closeOverlay.setAlwaysOnTop(true, 'screen-saver');
            closeOverlay.loadFile(ensureCloseOverlayHtml());

            closeOverlay.webContents.once('did-finish-load', async () => {
                if (!closeOverlay || closeOverlay.isDestroyed()) return;
                try {
                    await closeOverlay.webContents.executeJavaScript(`
                        (function(){
                            const img = ${JSON.stringify(dataUrl)};
                            const W = ${W}, H = ${H};
                            const overlay = document.getElementById('overlay');
                            overlay.style.width = W + 'px';
                            overlay.style.height = H + 'px';
                            const cols = 8, rows = 5;
                            const cw = W / cols, ch = H / rows;
                            const pieces = [];
                            const rand = () => Math.random();
                            for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
                                const x = c * cw, y = r * ch;
                                const el = document.createElement('div');
                                el.className = 'piece';
                                const pts = [
                                    '0% 0%',
                                    (28 + rand()*42) + '% ' + (rand()*24) + '%',
                                    (100 - rand()*16) + '% ' + (25 + rand()*48) + '%',
                                    (48 + rand()*35) + '% 100%',
                                    (rand()*22) + '% ' + (66 + rand()*28) + '%'
                                ].join(', ');
                                el.style.left = x + 'px';
                                el.style.top = y + 'px';
                                el.style.width = (cw + 1) + 'px';
                                el.style.height = (ch + 1) + 'px';
                                el.style.clipPath = 'polygon(' + pts + ')';
                                el.style.backgroundImage = 'url("' + img + '")';
                                el.style.backgroundSize = W + 'px ' + H + 'px';
                                el.style.backgroundPosition = (-x) + 'px ' + (-y) + 'px';
                                const cx = x + cw/2 - W/2, cy = y + ch/2 - H/2;
                                const dx = cx*0.055 + (rand()-0.5)*54;
                                const dy = cy*0.035 + 18 + rand()*64;
                                const rx = (rand()-0.5)*54, ry = (rand()-0.5)*54, rz = (rand()-0.5)*46;
                                const dur = 1420 + rand()*380, delay = rand()*100;
                                const depth = 12 + rand()*34, endScale = 0.88 + rand()*0.08;
                                pieces.push({ el, dx, dy, rx, ry, rz, dur, delay, depth, endScale });
                                overlay.appendChild(el);
                            }
                            window.__pieces = pieces;
                        })();
                    `, true);

                    // 1) Показываем прозрачный оверлей с осколками (без анимации)
closeOverlay.showInactive();

// 2) Надёжно прячем основное окно. hide() на Windows + frameless может
//    визуально не срабатывать, поэтому: opacity 0 + hide + уводим bounds за экран.
try {
    if (targetWindow && !targetWindow.isDestroyed()) {
        targetWindow.setOpacity(0);
        targetWindow.setSkipTaskbar(true);
        targetWindow.hide();
        const tb = targetWindow.getBounds();
        targetWindow.setBounds({ x: -10000, y: -10000, width: tb.width, height: tb.height }, false);
    }
} catch (e) {
    console.warn('[Close] Не удалось скрыть основное окно:', e);
}

// 3) Даём ОС кадр на скрытие окна, затем запускаем анимацию осколков.
setTimeout(async () => {
    if (!closeOverlay || closeOverlay.isDestroyed()) return;
    try {
        await closeOverlay.webContents.executeJavaScript(`
            (function(){
                const anims = window.__pieces.map(p => p.el.animate([
                    { transform: 'translate3d(0,0,0) rotateX(0deg) rotateY(0deg) rotateZ(0deg) scale(1)', opacity: 1 },
                    { transform: 'translate3d(' + p.dx + 'px,' + p.dy + 'px,' + p.depth + 'px) rotateX(' + p.rx + 'deg) rotateY(' + p.ry + 'deg) rotateZ(' + p.rz + 'deg) scale(' + p.endScale + ')', opacity: 0 }
                ], { duration: p.dur, delay: p.delay, easing: 'cubic-bezier(0.22,0.58,0.26,1)', fill: 'forwards' }));
                Promise.all(anims.map(a => a.finished.catch(() => 0))).then(() => { window.__done = true; });
            })();
        `, true);
    } catch {}
}, 70);

                    closeOverlayPoll = setInterval(async () => {
                        if (!closeOverlay || closeOverlay.isDestroyed()) {
                            clearInterval(closeOverlayPoll); closeOverlayPoll = null;
                            finishMainWindowCloseAnimation();
                            return;
                        }
                        try {
                            const done = await closeOverlay.webContents.executeJavaScript('window.__done === true', true);
                            if (done) {
                                clearInterval(closeOverlayPoll); closeOverlayPoll = null;
                                if (!closeOverlay.isDestroyed()) closeOverlay.destroy();
                                closeOverlay = null;
                                finishMainWindowCloseAnimation();
                            }
                        } catch {}
                    }, 80);
                } catch (err) {
                    console.warn('[Close] overlay init failed:', err);
                    finishMainWindowCloseAnimation();
                }
            });
        } catch (err) {
            console.warn('[Close] overlay create failed:', err);
            finishMainWindowCloseAnimation();
        }
    };

    if (closeSnapshotDataUrl) {
        startOverlay(closeSnapshotDataUrl);
    } else {
        targetWindow.webContents.capturePage().then(image => {
            const size = image?.getSize?.() || { width: 0 };
            const usable = image && size.width > 1000 ? image.resize({ width: 1000 }) : image;
            const data = usable?.toDataURL?.() || '';
            closeSnapshotDataUrl = data;
            startOverlay(data);
        }).catch(() => finishMainWindowCloseAnimation());
    }
}

async function fetchCompleteSoundCloudPlaylist(url) {
    const playlistData = await fetchScApi(`https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(url)}`);
    if (!playlistData || !playlistData.id) return null;

    let trackIds = [];
    
    if (Array.isArray(playlistData.tracks)) {
        trackIds.push(...playlistData.tracks.map(t => t?.id).filter(Boolean));
    }
    
    let nextUrl = `https://api-v2.soundcloud.com/playlists/${playlistData.id}/tracks?limit=100&offset=0`;
    const visited = new Set();
    
    while (nextUrl && trackIds.length < 1000) {
        if (visited.has(nextUrl)) break;
        visited.add(nextUrl);
        
        let pageUrl = nextUrl.startsWith('/') ? `https://api-v2.soundcloud.com${nextUrl}` : nextUrl;
        const urlObj = new URL(pageUrl);
        urlObj.searchParams.delete('client_id');
        
        const page = await fetchScApi(urlObj.toString());
        if (!page) break;
        
        const pageTracks = Array.isArray(page) ? page : page.collection;
        if (!Array.isArray(pageTracks) || pageTracks.length === 0) break;
        
        for (const t of pageTracks) {
            if (t?.id) trackIds.push(t.id);
        }
        
        nextUrl = page.next_href;
    }
    
    trackIds = [...new Set(trackIds)];
    
    const fullTracks = [];
    for (let i = 0; i < trackIds.length; i += 50) {
        const batch = trackIds.slice(i, i + 50);
        try {
            const batchTracks = await fetchScApi(`https://api-v2.soundcloud.com/tracks?ids=${batch.join(',')}`);
            if (Array.isArray(batchTracks)) {
                const map = new Map(batchTracks.map(t => [t.id, t]));
                for (const id of batch) {
                    if (map.has(id)) fullTracks.push(map.get(id));
                }
            }
        } catch (e) {
            console.warn('Ошибка загрузки пачки треков:', e);
        }
    }
    
    return { ...playlistData, tracks: fullTracks };
}
function parseSpotifyUrl(url) {
    let match = url.match(/(?:open\.)?spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(playlist|album|track)\/([a-zA-Z0-9]+)/i);
    if (match) return { type: match[1], id: match[2] };
    const uriMatch = url.match(/spotify:(playlist|album|track):([a-zA-Z0-9]+)/);
    if (uriMatch) return { type: uriMatch[1], id: uriMatch[2] };
    return null;
}

function decodeSpotifyHtmlText(value) {
    return value.replace(/<[^>]*>/g, ' ').replace(/&#(\d+);/g, (_m, c) => String.fromCodePoint(Number(c))).replace(/&#x([a-f\d]+);/gi, (_m, c) => String.fromCodePoint(parseInt(c, 16))).replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/\s+/g, ' ').trim();
}

function parseSpotifyEmbedHtml(html) {
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const playlistName = titleMatch ? decodeSpotifyHtmlText(titleMatch[1]).replace(/\s*(?:\||–|—|-)\s*Spotify.*$/i, '').trim() : 'Spotify Плейлист';
    const tracks = []; const seen = new Set();
    const rows = html.matchAll(/<li\b[^>]*data-testid=["']tracklist-row-\d+["'][^>]*>([\s\S]*?)<\/li>/gi);
    for (const row of rows) {
        const tM = row[1].match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i);
        const aM = row[1].match(/<h4\b[^>]*>([\s\S]*?)<\/h4>/i);
        if (!tM || !aM) continue;
        const artistMarkup = aM[1].replace(/<span\b[^>]*data-testid=["']tag["'][^>]*>[\s\S]*?<\/span>/gi, '');
        const title = decodeSpotifyHtmlText(tM[1]); const artist = decodeSpotifyHtmlText(artistMarkup);
        const trackId = row[1].match(/href=["'][^"']*\/track\/([a-zA-Z0-9]+)/i)?.[1] || null;
        if (!title || !artist || !isOriginalSpotifyVersion(title)) continue;
        const key = `${artist} - ${title}`.toLowerCase();
        if (!seen.has(key)) { seen.add(key); tracks.push({ id: trackId, title, artist, cover: null }); }
    }
    return tracks.length ? { name: playlistName, tracks } : null;
}

async function fetchSpotifyViaEmbed(spType, spId) {
    try {
        const res = await fetch(`https://open.spotify.com/embed/${spType}/${spId}`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } });
        if (!res.ok) return null;
        const html = await res.text();
        const renderedPlaylist = parseSpotifyEmbedHtml(html);
        if (renderedPlaylist) return renderedPlaylist;
        let playlistName = 'Spotify Плейлист';
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        if (titleMatch) playlistName = titleMatch[1].replace(/\s*(?:\||–|—|-)\s*Spotify.*$/i, '').trim();
        const tracks = []; const seen = new Set();
        const jsonMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.*?)<\/script>/);
        if (jsonMatch) {
            try {
                const data = JSON.parse(jsonMatch[1]);
                const extractTracks = (obj) => {
                    if (!obj || typeof obj !== 'object') return;
                    if (obj.name && obj.artists && Array.isArray(obj.artists) && isOriginalSpotifyVersion(obj.name)) {
                        const key = `${obj.artists[0].name} - ${obj.name}`.toLowerCase();
                        if (!seen.has(key)) { seen.add(key); tracks.push({ title: obj.name, artist: obj.artists[0].name, cover: null }); }
                    }
                    for (const key in obj) if (Object.prototype.hasOwnProperty.call(obj, key)) extractTracks(obj[key]);
                };
                extractTracks(data);
            } catch {}
        }
        if (tracks.length === 0) {
            const matches = [...html.matchAll(/"name"\s*:\s*"([^"]+)"[^}]*?"artists"\s*:\s*\[\s*\{\s*"name"\s*:\s*"([^"]+)"/g)];
            for (const m of matches) {
                const title = m[1].replace(/\\"/g, '"').trim(), artist = m[2].replace(/\\"/g, '"').trim();
                if (title && artist && title !== playlistName && isOriginalSpotifyVersion(title)) {
                    const key = `${artist} - ${title}`.toLowerCase();
                    if (!seen.has(key)) { seen.add(key); tracks.push({ title, artist, cover: null }); }
                }
            }
        }
        return tracks.length > 0 ? { name: playlistName, tracks } : null;
    } catch { return null; }
}

// =========================================================================
// === НОВЫЙ ПОИСК ЧЕРЕЗ SAAVN (ПОЛНЫЕ MP3 БЕЗ ОГРАНИЧЕНИЙ) ===
// =========================================================================
async function searchSaavn(query) {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(`https://saavn.dev/api/search/songs?query=${encodeURIComponent(query)}&limit=5`, { signal: controller.signal });
        clearTimeout(timeoutId);
        if (!res.ok) return null;
        const data = await res.json();
        if (!data.success || !data.data?.results?.length) return null;
        const match = data.data.results[0];
        const bestQualityUrl = match.downloadUrl?.[4]?.url || match.downloadUrl?.[3]?.url || match.downloadUrl?.[2]?.url;
        if (!bestQualityUrl) return null;
        return {
            title: cleanTitle(match.name),
            author: match.artists?.primary?.map(a => a.name).join(', ') || match.primaryArtists || 'Unknown',
            url: bestQualityUrl,
            artwork: match.image?.[2]?.url || match.image?.[1]?.url || null,
            duration: (match.duration || 0) * 1000,
            source: 'saavn',
            type: 'tracks',
            isPreview: false,
            isFallbackOnly: true
        };
    } catch (error) {
    // Тихий отказ, чтобы не спамить консоль (Saavn часто недоступен, это не критично)
    return null;
}
}

async function searchDeezer(query) {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        let response;
        try { response = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=5`, { signal: controller.signal, headers: { 'User-Agent': 'Mozilla/5.0' } }); } 
        finally { clearTimeout(timeoutId); }
        if (!response.ok) return null;
        const data = await response.json();
        const normalize = value => String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        const expectedTitle = normalize(query.replace(/^[^-]+-\s*/, ''));
        const candidates = Array.isArray(data?.data) ? data.data : [];
        const match = candidates.find(item => {
            const title = normalize(item.title);
            // Игнорируем треки короче 60 секунд (превью)
            return item.preview && Number(item.duration) > 60 && (item.track_token || item.duration > 30000) && title && isOriginalSpotifyVersion(item.title) && (expectedTitle.includes(title) || title.includes(expectedTitle));
        });
        if (!match) return null;
        return {
            title: String(match.title || '').trim(), author: match.artist?.name || 'Unknown', url: match.preview,
            artwork: match.album?.cover_xl || match.album?.cover_big || null, preview: true,
            track_token: match.track_token || null, duration: Number(match.duration) || 0,
            source: 'deezer', type: 'tracks', isPreview: true, isFallbackOnly: true
        };
    } catch (error) {
        return null;
    }
}
async function searchDeezerMultiple(query) {
    try {
        const res = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=15`);
        const data = await res.json();
        return (data.data || []).map(item => ({
            id: 'dz_' + item.id,
            title: String(item.title || '').trim(),
            searchTitle: String(item.title || ''),
            searchArtist: String(item.artist?.name || ''),
            author: item.artist?.name || 'Unknown',
            url: item.preview, // 30 сек превью, playFallback сам найдет полную версию
            artwork: item.album?.cover_xl || item.album?.cover_big || null,
            source: 'deezer',
            duration: item.duration * 1000,
            isPreview: true,
            isFallbackOnly: true // Это заставит playFallback искать полный трек на SoundCloud
        }));
    } catch { return []; }
}
async function searchSoundcloudOriginal(artist, title) {
    try {
        const cleanArtist = String(artist || '').trim();
        const cleanTrackTitle = String(title || '').trim();
        if (!cleanArtist || !cleanTrackTitle) return null;
        const query = `${cleanArtist} - ${cleanTrackTitle}`;
        const scData = await fetchScApi(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&limit=30`);

        // ВАЖНО: для EQ/Web Audio нужен именно progressive. HLS-треки не подходят,
        // потому что <audio> не умеет HLS, а iframe-виджет идёт мимо Web Audio.
        // Поэтому всегда фильтруем по progressive — это гарантирует работу EQ.
        const candidates = rankSearchResults((scData?.collection || [])
            .filter(item =>
                item?.permalink_url &&
                item.playable !== false &&
                item.streamable !== false &&
                item.duration > 60000 &&
                hasProgressiveSoundCloudTranscoding(item) &&
                isOriginalSpotifyVersion(item.title)
            ), query, 58);
        const match = candidates[0];
        if (!match) return null;

        const formatted = formatScItem(match);
        if (formatted) formatted.hasProgressive = true;
        return formatted;
    } catch (error) {
        console.warn('[Import] SoundCloud поиск не удался:', error?.message || error);
        return null;
    }
}
    async function resolveSpotifyImportTracks(tracks) {
    // Отсеиваем пустые объекты сразу
    const validTracks = tracks.filter(t => t && t.title && t.author);
    let nextIndex = 0;
    const workers = Array.from({ length: Math.min(4, validTracks.length) }, async () => {
        while (nextIndex < validTracks.length) {
            const index = nextIndex++;
            const spotifyTrack = validTracks[index];

            const soundCloudTrack = await searchSoundcloudOriginal(spotifyTrack.author, spotifyTrack.title);
            if (soundCloudTrack && soundCloudTrack.duration >= 60000) {
                validTracks[index] = { ...spotifyTrack, ...soundCloudTrack, source: 'soundcloud', isPreview: false, isFallbackOnly: false };
                continue;
            }
            validTracks[index] = { ...spotifyTrack, isFallbackOnly: true };
        }
    });
    await Promise.all(workers);
    return validTracks.filter(t => !t.isPreview && (!t.duration || t.duration >= 60000));
    }

async function importSpotifyPlaylist(url) {
    try {
        const cleanUrl = String(url || '').trim().split('?')[0];
        const spotifyUrl = parseSpotifyUrl(cleanUrl);
        if (!spotifyUrl || spotifyUrl.type !== 'playlist') return { error: 'Неверная ссылка. Нужна ссылка на плейлист Spotify.' };
        const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Accept-Language': 'en-US,en;q=0.9' };
        const requestHtml = async (pageUrl) => {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 15000);
            try { const response = await fetch(pageUrl, { headers, signal: controller.signal }); if (!response.ok) return { error: response.status }; return { html: await response.text() }; } 
            finally { clearTimeout(timeoutId); }
        };
        let pageUrl = `https://open.spotify.com/playlist/${spotifyUrl.id}`;
        let response = await requestHtml(pageUrl);
        if (response.error) return { error: `Ошибка доступа к Spotify.` };
        let jsonMatch = response.html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
        if (!jsonMatch) {
            pageUrl = `https://open.spotify.com/embed/playlist/${spotifyUrl.id}`;
            response = await requestHtml(pageUrl);
            if (response.error) return { error: `Не удалось загрузить Spotify embed.` };
            jsonMatch = response.html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
        }
        if (!jsonMatch) {
            const embedData = parseSpotifyEmbedHtml(response.html);
            if (embedData?.tracks.length) {
                const tracks = embedData.tracks.filter(item => isOriginalSpotifyVersion(item.title)).map((item, index) => ({
                    id: item.id ? `spotify:${item.id}` : `spotify-import:${spotifyUrl.id}:${index}`, title: cleanTitle(item.title), author: item.artist,
                    url: item.id ? `https://open.spotify.com/track/${item.id}` : `https://soundcloud.com/search?q=${encodeURIComponent(`${item.artist} - ${item.title}`)}`,
                    fallbackQuery: `${item.artist} - ${item.title}`, artwork: item.cover, source: 'spotify', type: 'tracks', isFallbackOnly: true
                }));
                const importedTracks = await resolveSpotifyImportTracks(tracks.slice(0, 100));
                return { name: `${embedData.name} (${importedTracks.length} tracks)`, tracks: importedTracks };
            }
            return { error: 'Spotify вернул страницу, но не список треков.' };
        }
        const data = JSON.parse(jsonMatch[1]);
        const tracks = []; const seenTrackIds = new Set(); const seenObjects = new WeakSet(); const nodes = [data];
        let visitedNodes = 0; let playlistName = data.props?.pageProps?.pageData?.data?.playlistV2?.name || 'Spotify Import';
        while (nodes.length && visitedNodes < 100000 && tracks.length < 1000) {
            const obj = nodes.pop();
            if (!obj || typeof obj !== 'object' || seenObjects.has(obj)) continue;
            seenObjects.add(obj); visitedNodes++;
            const candidate = obj.track && typeof obj.track === 'object' ? obj.track : obj;
            const uri = typeof candidate.uri === 'string' ? candidate.uri : '';
            const uriMatch = uri.match(/spotify:track:([a-zA-Z0-9]+)/);
            const candidateType = String(candidate.type || candidate.__typename || '').toLowerCase();
            const possibleId = candidate.id || candidate.gid;
            const idMatch = typeof possibleId === 'string' ? possibleId.match(/^[a-zA-Z0-9]{10,}$/) : null;
            const artistEntries = Array.isArray(candidate.artists) ? candidate.artists : candidate.artists?.items || candidate.artists?.data || candidate.artists?.nodes || candidate.artists?.edges?.map(edge => edge.node) || [];
            const artist = artistEntries.find(entry => entry?.name || entry?.profile?.name)?.name || candidate.artist?.name || '';
            const looksLikeTrack = obj.track || candidateType.includes('track') || candidate.album || candidate.albumOfTrack;
            const trackId = uriMatch?.[1] || (looksLikeTrack ? idMatch?.[0] : null);
            if (trackId && candidate.name && artist && isOriginalSpotifyVersion(candidate.name)) {
                const key = String(trackId);
                if (!seenTrackIds.has(key)) {
                    seenTrackIds.add(key);
                    const rawTitle = String(candidate.name);
                    const artwork = candidate.album?.images?.[0]?.url || candidate.album?.coverArt?.sources?.[0]?.url || null;
                    tracks.push({ id: `spotify:${key}`, title: cleanTitle(rawTitle), author: artist, url: `https://open.spotify.com/track/${key}`, fallbackQuery: `${artist} - ${rawTitle}`, artwork, source: 'spotify', type: 'tracks', isFallbackOnly: false });
                }
            }
            if (obj.name && obj.playlistV2) playlistName = obj.name;
            const values = Array.isArray(obj) ? obj : Object.values(obj);
            for (let i = values.length - 1; i >= 0; i--) if (values[i] && typeof values[i] === 'object') nodes.push(values[i]);
        }
        if (!tracks.length) {
            const embedData = await fetchSpotifyViaEmbed('playlist', spotifyUrl.id);
            if (embedData?.tracks?.length) {
                for (const [index, item] of embedData.tracks.entries()) {
                    const title = String(item.title || '').trim(); const artist = String(item.artist || '').trim();
                    if (!title || !artist || !isOriginalSpotifyVersion(title)) continue;
                    tracks.push({ id: item.id ? `spotify:${item.id}` : `spotify-import:${spotifyUrl.id}:${index}`, title: cleanTitle(title), author: artist, url: item.id ? `https://open.spotify.com/track/${item.id}` : `https://soundcloud.com/search?q=${encodeURIComponent(`${artist} - ${title}`)}`, fallbackQuery: `${artist} - ${title}`, artwork: item.cover || null, source: 'spotify', type: 'tracks', isFallbackOnly: true });
                }
                playlistName = embedData.name || playlistName;
            }
        }
        if (!tracks.length) return { error: 'Spotify не вернул список треков.' };
        const importedTracks = await resolveSpotifyImportTracks(tracks.slice(0, 100));
        return { name: `${playlistName} (${importedTracks.length} треков)`, tracks: importedTracks };
    } catch (e) {
        console.error('Ошибка импорта Spotify:', e);
        return { error: 'Не удалось импортировать: ' + e.message };
    }
}
async function hydrateFullPlaylistTracks(playlistData) {
    if (!playlistData || !Array.isArray(playlistData.tracks)) return [];
    const hydrated = [];
    
    for (const item of playlistData.tracks) {
        if (!item || !item.id || item.policy === 'BLACKBOX') continue;
        if (!item.title || !item.user || !item.permalink_url) continue;
        
        const formatted = formatScItem(item);
        
        if (formatted && formatted.playable !== false && formatted.title !== 'Без названия') {
            formatted.fallbackQuery = `${formatted.searchArtist || formatted.author} - ${formatted.title}`;
            hydrated.push(formatted);
        }
    }
    
    return hydrated;
}
ipcMain.handle('soundcloud-get-playlist', async (_event, url) => {
    try {
        const cleanUrl = String(url || '').trim();
        if (!/^https?:\/\/(?:www\.|on\.)?soundcloud\.com\//i.test(cleanUrl)) throw new Error('Неверная ссылка SoundCloud');
        const playlistData = await fetchCompleteSoundCloudPlaylist(cleanUrl);
        if (!playlistData) throw new Error('Плейлист не найден');
        return await hydrateFullPlaylistTracks(playlistData);
    } catch (e) { console.error('Ошибка загрузки плейлиста SoundCloud:', e); throw e; }
});
ipcMain.handle('get-artist-tracks', async (event, artistName) => {
    try {
        const q = encodeURIComponent(`artist:"${artistName}"`);
        // Параллельно ищем треки артиста в SoundCloud и Deezer
        const [scData, dzData] = await Promise.all([
            fetchScApi(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(artistName)}&limit=50`),
            fetch(`https://api.deezer.com/search?q=${q}&limit=30`).then(r => r.json()).catch(() => ({}))
        ]);

        const scTracks = (scData?.collection || [])
            .map(formatScItem)
            .filter(t => t && t.author.toLowerCase().includes(artistName.toLowerCase()))
            .map(t => ({ ...t, source: 'soundcloud' }));

        const dzTracks = (dzData.data || []).map(item => ({
            id: 'dz_' + item.id,
            title: cleanTitle(item.title),
            author: item.artist?.name || 'Unknown',
            url: item.preview,
            artwork: item.album?.cover_xl || item.album?.cover_big || null,
            source: 'deezer',
            duration: item.duration * 1000,
            isPreview: true,
            isFallbackOnly: true
        })).filter(t => t.author.toLowerCase().includes(artistName.toLowerCase()));

        const allTracks = [...scTracks, ...dzTracks];
        const seen = new Set();
        return allTracks.filter(track => {
            const key = `${track.author} - ${track.title}`.toLowerCase();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    } catch (e) {
        console.error('Ошибка поиска артиста:', e);
        return [];
    }
});
ipcMain.handle('get-chill-playlist', async () => {
    const playlistUrl = 'https://soundcloud.com/cameron-bagshaw-893013362/sets/onehart';
    const playlistData = await fetchCompleteSoundCloudPlaylist(playlistUrl);
    if (!playlistData) throw new Error('Не удалось загрузить Ønehart плейлист');
    const tracks = await hydrateFullPlaylistTracks(playlistData);
    const playableTracks = tracks.filter(track => track.playable && track.hasPlayableTranscoding && track.duration >= 60000).map(track => ({ ...track, fallbackQuery: `${track.author} - ${track.title}` }));
    if (playableTracks.length === 0) throw new Error('Нет доступных треков');
    return { name: playlistData.title || 'lofi hip hop playlist', author: playlistData.user?.username || 'Ønehart', url: playlistUrl, tracks: playableTracks };
});

ipcMain.handle('soundcloud-get-fallback-stream', async (_event, query, excludeUrl) => {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) throw new Error('Не задан запрос');
    // Keep the legacy stream API progressive-only for callers that use HTML Audio directly.
    const source = await resolveSoundCloudFallbackSource(cleanQuery, typeof excludeUrl === 'string' ? excludeUrl : '', ['progressive']);
    return source?.url || null;
});

ipcMain.handle('soundcloud-get-fallback-playback-source', async (_event, query, excludeUrl) => {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) throw new Error('Не задан запрос');
    return await resolveSoundCloudFallbackSource(cleanQuery, typeof excludeUrl === 'string' ? excludeUrl : '', ['progressive', 'hls']);
});

ipcMain.handle('soundcloud-search-original', async (_event, artist, title) => {
    const cleanArtist = String(artist || '').trim(); const cleanTitle = String(title || '').trim();
    if (!cleanArtist || !cleanTitle) throw new Error('Нужны исполнитель и название');
    return searchSoundcloudOriginal(cleanArtist, cleanTitle);
});

ipcMain.handle('import-playlist-url', async (event, url) => {
    try {
        const cleanUrl = String(url || '').trim();
        if (/^https?:\/\/(?:www\.|on\.)?soundcloud\.com\//i.test(cleanUrl)) {
            const playlistData = await fetchCompleteSoundCloudPlaylist(cleanUrl);
            if (!playlistData) return { error: 'Плейлист SoundCloud не найден' };
            const tracks = await hydrateFullPlaylistTracks(playlistData);
            if (!tracks.length) return { error: 'Нет доступных треков' };
            return { name: playlistData.title || 'SoundCloud плейлист', tracks };
        }
        if (cleanUrl.includes('spotify.com') || cleanUrl.startsWith('spotify:')) return await importSpotifyPlaylist(cleanUrl);
        return { error: 'Поддерживаются ссылки SoundCloud и Spotify' };
    } catch (e) { return { error: 'Ошибка: ' + e.message }; }
});

async function searchSpotify(query, type = 'tracks') {
    try {
        const url = type === 'playlists' ? `https://open.spotify.com/search/${encodeURIComponent(query)}/playlists` : `https://open.spotify.com/search/${encodeURIComponent(query)}`;
        const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } });
        if (!res.ok) return [];
        const html = await res.text();
        const results = []; const seen = new Set();
        const jsonMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.*?)<\/script>/);
        if (jsonMatch) {
            try {
                const data = JSON.parse(jsonMatch[1]);
                const extract = (obj) => {
                    if (!obj || typeof obj !== 'object') return;
                    if (type === 'tracks' && obj.name && obj.artists && Array.isArray(obj.artists) && obj.uri?.includes('track')) {
                        const trackId = obj.id || obj.uri.match(/spotify:track:([a-zA-Z0-9]+)/)?.[1];
                        if (!trackId) { for (const key in obj) if (Object.prototype.hasOwnProperty.call(obj, key)) extract(obj[key]); return; }
                        const key = `${obj.artists[0].name} - ${obj.name}`.toLowerCase();
                        if (!seen.has(key)) {
                            seen.add(key);
                            results.push({ id: 'sp_' + trackId, title: String(obj.name).trim(), searchTitle: String(obj.name), searchArtist: String(obj.artists[0].name), author: obj.artists[0].name, url: `https://open.spotify.com/track/${trackId}`, fallbackQuery: `${obj.artists[0].name} - ${obj.name}`, artwork: obj.album?.images?.[0]?.url || null, type: 'tracks', isFallbackOnly: false, source: 'spotify' });
                        }
                    } else if (type === 'playlists' && obj.name && obj.uri?.includes('playlist') && obj.images?.[0]?.url) {
                        const key = obj.name.toLowerCase();
                        if (!seen.has(key)) { seen.add(key); results.push({ id: 'sp_pl_' + obj.id, title: obj.name, author: obj.owner?.display_name || 'Spotify', url: `https://open.spotify.com/playlist/${obj.id}`, artwork: obj.images[0].url, type: 'playlists', source: 'spotify' }); }
                    }
                    for (const key in obj) if (Object.prototype.hasOwnProperty.call(obj, key)) extract(obj[key]);
                };
                extract(data);
            } catch {}
        }
        
        // === НОВОЕ: Если Spotify не дал треков, ищем полные MP3 на Saavn ===
        if (type === 'tracks' && results.length === 0) {
            try {
                const saavnRes = await fetch(`https://saavn.dev/api/search/songs?query=${encodeURIComponent(query)}&limit=15`);
                if (saavnRes.ok) {
                    const saavnData = await saavnRes.json();
                    if (saavnData.success && saavnData.data?.results) {
                        saavnData.data.results.forEach(item => {
                            const url = item.downloadUrl?.[4]?.url || item.downloadUrl?.[3]?.url || item.downloadUrl?.[2]?.url;
                            if (!url) return;
                            const key = `${item.artists?.primary?.[0]?.name || 'Unknown'} - ${item.name}`.toLowerCase();
                            if (!seen.has(key)) {
                                seen.add(key);
                                results.push({
                                    id: 'saavn_' + item.id, title: String(item.name || '').trim(), searchTitle: String(item.name || ''),
                                    searchArtist: String(item.artists?.primary?.[0]?.name || ''),
                                    author: item.artists?.primary?.map(a => a.name).join(', ') || 'Unknown',
                                    url: url, fallbackQuery: `${item.artists?.primary?.[0]?.name || ''} - ${item.name}`,
                                    artwork: item.image?.[2]?.url || item.image?.[1]?.url || null,
                                    type: 'tracks', isFallbackOnly: true, isPreview: false, duration: (item.duration || 0) * 1000, source: 'saavn'
                                });
                            }
                        });
                    }
                }
            } catch (e) { /* Тихий отказ от Saavn */ }
        }
        return results;
    } catch { return []; }
}

async function getGlobalTrends(type = 'tracks') {
    try {
        const endpoint = type === 'playlists' ? 'https://api-v2.soundcloud.com/search/playlists?q=top+hits+2024&limit=20' : 'https://api-v2.soundcloud.com/charts?kind=top&genre=soundcloud%3Agenres%3Aall-music&limit=30';
        const data = await fetchScApi(endpoint);
        if (!data?.collection) return [];
        return data.collection.map(item => { const formatted = formatScItem(item); return formatted ? { ...formatted, source: 'soundcloud', isTrending: true } : null; }).filter(Boolean);
    } catch { return []; }
}

let trendsCache = null; let trendsCacheTime = 0; const TRENDS_CACHE_DURATION = 30 * 60 * 1000;

async function getSoundCloudTop50() {
    try {
        const data = await fetchScApi('https://api-v2.soundcloud.com/charts?kind=top&genre=soundcloud%3Agenres%3Aall-music&limit=50');
        if (!data?.collection) return [];
        return data.collection.map(item => { const formatted = formatScItem(item); return formatted ? { ...formatted, source: 'soundcloud', isTrending: true, playsCount: item.playback_count || 0 } : null; }).filter(Boolean).sort((a, b) => b.playsCount - a.playsCount);
    } catch { return []; }
}

async function getSpotifyTopHits() {
    try {
        const res = await fetch('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (!res.ok) return [];
        const html = await res.text();
        const tracks = []; const seen = new Set();
        const jsonMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.*?)<\/script>/);
        if (jsonMatch) {
            try {
                const data = JSON.parse(jsonMatch[1]);
                const extractTracks = obj => {
                    if (!obj || typeof obj !== 'object') return;
                    if (obj.name && obj.artists && Array.isArray(obj.artists) && obj.uri?.includes('track')) {
                        const trackId = obj.id || obj.uri.match(/spotify:track:([a-zA-Z0-9]+)/)?.[1];
                        if (!trackId) { for (const key in obj) if (Object.prototype.hasOwnProperty.call(obj, key)) extractTracks(obj[key]); return; }
                        const key = `${obj.artists[0].name} - ${obj.name}`.toLowerCase();
                        if (!seen.has(key)) { seen.add(key); tracks.push({ id: 'sp_' + trackId, title: obj.name, author: obj.artists[0].name, url: `https://open.spotify.com/track/${trackId}`, fallbackQuery: `${obj.artists[0].name} - ${obj.name}`, artwork: obj.album?.images?.[0]?.url || null, type: 'tracks', isFallbackOnly: false, source: 'spotify', isTrending: true }); }
                    }
                    for (const key in obj) if (Object.prototype.hasOwnProperty.call(obj, key)) extractTracks(obj[key]);
                };
                extractTracks(data);
            } catch {}
        }
        return tracks.slice(0, 30);
    } catch { return []; }
}
// Резервный источник №1: iTunes (Apple Music)
async function getITunesTopHits() {
    try {
        const res = await fetch('https://itunes.apple.com/search?term=top+hits&entity=song&limit=30');
        if (!res.ok) return [];
        const data = await res.json();
        return (data.results || []).map(item => ({
            id: 'itunes_' + item.trackId,
            title: cleanTitle(item.trackName),
            author: item.artistName,
            url: item.previewUrl, // 30 сек превью, playFallback найдет полную версию
            artwork: item.artworkUrl100 ? item.artworkUrl100.replace('100x100', '500x500') : null,
            source: 'deezer', // Используем deezer, чтобы рендерер знал, что это превью
            duration: item.trackTimeMillis || 0,
            isPreview: true,
            isFallbackOnly: true
        }));
    } catch { return []; }
}

// Резервный источник №2: Saavn (полные MP3)
async function getSaavnTopHits() {
    try {
        const res = await fetch('https://saavn.dev/api/search/songs?query=top+hits&limit=30');
        const data = await res.json();
        if (!data.success || !data.data?.results) return [];
        return data.data.results.map(item => {
            const url = item.downloadUrl?.[4]?.url || item.downloadUrl?.[3]?.url || item.downloadUrl?.[2]?.url;
            if (!url) return null;
            return {
                id: 'saavn_' + item.id,
                title: cleanTitle(item.name),
                author: item.artists?.primary?.map(a => a.name).join(', ') || 'Unknown',
                url: url,
                artwork: item.image?.[2]?.url || item.image?.[1]?.url || null,
                source: 'saavn',
                duration: (item.duration || 0) * 1000,
                isPreview: false,
                isFallbackOnly: true
            };
        }).filter(Boolean);
    } catch { return []; }
}
async function getCachedTrends() {
    const now = Date.now();
    if (trendsCache && now - trendsCacheTime < TRENDS_CACHE_DURATION) return trendsCache;
    
    console.log('[Trends] Загрузка актуальных треков...');
    let freshTrends = [];

    // 1. SoundCloud
    try {
        const scTracks = await getSoundCloudTop50();
        if (scTracks?.length) freshTrends.push(...scTracks);
    } catch (e) { console.warn('[Trends] SC fail'); }

    // 2. Spotify
    if (freshTrends.length < 10) {
        try {
            const spTracks = await getSpotifyTopHits();
            if (spTracks?.length) freshTrends.push(...spTracks);
        } catch (e) { console.warn('[Trends] SP fail'); }
    }

    // 3. Deezer Chart
    if (freshTrends.length < 10) {
        try {
            const dzRes = await fetch('https://api.deezer.com/chart/0/tracks?limit=30');
            const dzData = await dzRes.json();
            if (dzData.data?.length) {
                freshTrends.push(...dzData.data.map(item => ({
                    id: 'dz_' + item.id,
                    title: cleanTitle(item.title),
                    author: item.artist?.name || 'Unknown',
                    url: item.preview,
                    artwork: item.album?.cover_xl || item.album?.cover_big || null,
                    source: 'deezer',
                    duration: item.duration * 1000,
                    isPreview: true,
                    isFallbackOnly: true
                })));
                console.log('[Trends] Загружено из Deezer:', dzData.data.length);
            }
        } catch (e) { console.warn('[Trends] Deezer fail'); }
    }

    // 4. iTunes (100% рабочий fallback)
    if (freshTrends.length < 10) {
        const itunesTracks = await getITunesTopHits();
        if (itunesTracks?.length) {
            freshTrends.push(...itunesTracks);
            console.log('[Trends] Загружено из iTunes:', itunesTracks.length);
        }
    }

    // 5. Saavn (Полные треки, если всё остальное упало)
    if (freshTrends.length < 10) {
        const saavnTracks = await getSaavnTopHits();
        if (saavnTracks?.length) {
            freshTrends.push(...saavnTracks);
            console.log('[Trends] Загружено из Saavn:', saavnTracks.length);
        }
    }

    // Убираем дубликаты
    const seen = new Set();
    freshTrends = freshTrends.filter(track => {
        const key = `${track.author} - ${track.title}`.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });

    if (freshTrends.length > 0) {
        trendsCache = shuffleArray(freshTrends);
        trendsCacheTime = Date.now();
        return trendsCache;
    }

    return [];
}

ipcMain.handle('soundcloud-search', async (event, query, type = 'tracks', offset = 0) => {
    const q = String(query || '').trim().slice(0, 200);
    const resultType = type === 'playlists' ? 'playlists' : 'tracks';
    if (!q) {
        if (resultType === 'playlists') { const [scP, spP] = await Promise.all([getGlobalTrends('playlists'), searchSpotify('top hits 2024', 'playlists')]); return shuffleArray([...scP, ...spP]).slice(0, 40); }
        return (await getCachedTrends()).slice(0, 80);
    }
    
    const off = Math.max(0, Number(offset) || 0);
    const scPath = resultType === 'playlists' ? `https://api-v2.soundcloud.com/search/playlists?q=${encodeURIComponent(q)}&limit=20&offset=${off}` : `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&limit=20&offset=${off}`;
    
    // Ищем везде параллельно: SoundCloud, Spotify и Deezer
    const [scData, spTracks, dzTracks] = await Promise.all([
        fetchScApi(scPath), 
        searchSpotify(q, resultType),
        resultType === 'tracks' ? searchDeezerMultiple(q) : Promise.resolve([])
    ]);
    
    let results = [];
    if (scData?.collection) {
        const soundCloudItems = resultType === 'playlists' ? scData.collection : scData.collection.filter(item => hasAnySoundCloudTranscoding(item) && !(item.duration > 0 && item.duration < 60000));
        results = results.concat(soundCloudItems.map(formatScItem).filter(Boolean).map(item => ({ ...item, source: 'soundcloud' })));
    }
    if (spTracks.length > 0) results = results.concat(spTracks);
    if (dzTracks.length > 0) results = results.concat(dzTracks);
    
    // Убираем дубликаты по названию и автору, чтобы выдача была чистой
    const seen = new Set();
    const uniqueResults = results.filter(track => {
        const key = getSearchResultKey(track);
        if (!key) return false;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });

    return rankSearchResults(uniqueResults, q);
});

ipcMain.handle('get-game-tracks', async () => {
    try {
        const scData = await fetchScApi('https://api-v2.soundcloud.com/charts?kind=top&genre=soundcloud%3Agenres%3Aall-music&limit=50');
        const tracks = [];
        if (scData?.collection) scData.collection.forEach(item => { const formatted = formatScItem(item); if (formatted) tracks.push(formatted); });
        if (tracks.length < 20) { const spTracks = await searchSpotify('popular songs 2024', 'tracks'); tracks.push(...spTracks.slice(0, 20 - tracks.length)); }
        return shuffleArray(tracks).slice(0, 30);
    } catch { return []; }
});

function shuffleArray(array) { for (let i = array.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [array[i], array[j]] = [array[j], array[i]]; } return array; }

ipcMain.handle('get-recommendations', async (event, userHistory, userLiked) => {
    const trendsPromise = getCachedTrends();
    const recentTracks = [...(userLiked || []), ...(userHistory || [])].slice(0, 10);
    const artists = [...new Set(recentTracks.map(t => t.author).filter(Boolean))].slice(0, 3);
    if (recentTracks.length === 0 || artists.length === 0) return (await trendsPromise).slice(0, 30);
    const styleCounts = new Map();
    for (const track of recentTracks) {
        const styles = new Set([track.genre, ...(track.tags || [])].filter(Boolean).map(style => String(style).replace(/^#/, '').trim().toLowerCase()).filter(style => style.length >= 3 && !['music', 'audio', 'soundcloud', 'track', 'official'].includes(style)));
        for (const style of styles) styleCounts.set(style, (styleCounts.get(style) || 0) + 1);
    }
    const preferredStyles = [...styleCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([style]) => style);
    const searchQueries = [...preferredStyles];
    for (const artist of artists) { if (searchQueries.length >= 3) break; if (!searchQueries.some(query => query.toLowerCase() === artist.toLowerCase())) searchQueries.push(artist); }
    const seen = new Set();
    for (const track of recentTracks) seen.add(`${track.author} - ${track.title}`.toLowerCase());
    const recommendations = [];
    const addUnique = (tracks, maxItems = Infinity) => { let added = 0; for (const track of tracks) { const key = `${track.author} - ${track.title}`.toLowerCase(); if (added >= maxItems || recommendations.length >= 30) break; if (!seen.has(key)) { seen.add(key); recommendations.push(track); added++; } } };
    const personalTracks = [];
        const queryResults = await Promise.all(searchQueries.map(async query => {
        const [scData, spotifyTracks, deezerTracks] = await Promise.all([
            fetchScApi(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&limit=20`), 
            searchSpotify(query, 'tracks'),
            searchDeezerMultiple(query) // <--- Добавили Deezer
        ]);
        const soundCloudTracks = (scData?.collection || []).map(formatScItem).filter(Boolean).map(track => ({ ...track, source: 'soundcloud' }));
        return [...soundCloudTracks, ...spotifyTracks, ...deezerTracks]; // <--- Возвращаем всё вместе
    }));
    queryResults.forEach(tracks => personalTracks.push(...tracks));
    const trends = await trendsPromise;
    addUnique(shuffleArray(personalTracks), 21);
    if (recommendations.length < 30) addUnique(trends, 9);
    if (recommendations.length < 30) addUnique(trends);
    if (recommendations.length < 30) addUnique(personalTracks);
    return shuffleArray(recommendations).slice(0, 30);
});

ipcMain.handle('refresh-trends', async () => { trendsCache = null; trendsCacheTime = 0; return getCachedTrends(); });
ipcMain.handle('get-recently-played', async (event, userHistory, limit = 10) => { if (!userHistory?.length) return []; return userHistory.slice(0, limit); });

function createMiniPlayer() {
    if (miniWindow && !miniWindow.isDestroyed()) { miniWindow.show(); miniWindow.focus(); return miniWindow; }
    miniWindow = new BrowserWindow({ width: 360, height: 140, minWidth: 360, minHeight: 140, maxWidth: 360, maxHeight: 140, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, resizable: false, show: false, backgroundColor: '#00000000', hasShadow: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
    miniWindow.setIgnoreMouseEvents(true, { forward: true });
    miniWindow.setAlwaysOnTop(true, 'screen-saver');
    miniWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    miniWindow.on('minimize', (e) => { e.preventDefault(); if (miniWindow && !miniWindow.isDestroyed()) { miniWindow.restore(); miniWindow.show(); } });
    miniWindow.loadFile('mini.html');
    miniWindow.once('ready-to-show', () => { const wa = screen.getPrimaryDisplay().workArea; const [w, h] = miniWindow.getSize(); miniWindow.setPosition(wa.x + wa.width - w - 20, wa.y + wa.height - h - 20); miniWindow.show(); });
    miniWindow.on('closed', () => { miniWindow = null; });
    return miniWindow;
}

ipcMain.handle('mini-player-toggle', async () => { if (miniWindow && !miniWindow.isDestroyed() && miniWindow.isVisible()) { miniWindow.hide(); return false; } createMiniPlayer(); return true; });
ipcMain.handle('mini-player-close', async () => { if (miniWindow && !miniWindow.isDestroyed()) miniWindow.hide(); return true; });
ipcMain.on('mini-player-state', (_e, state) => { if (miniWindow && !miniWindow.isDestroyed()) miniWindow.webContents.send('mini-player-update', state); });
ipcMain.on('mini-player-control', (_e, payload) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('mini-player-command', payload); });
ipcMain.on('mini-player-mouse-events', (event, ignored) => { if (!miniWindow || miniWindow.isDestroyed() || event.sender !== miniWindow.webContents || typeof ignored !== 'boolean') return; miniWindow.setIgnoreMouseEvents(ignored, { forward: true }); });

function createMainWindow() {
    Menu.setApplicationMenu(null);
    mainWindowCloseAnimationRunning = false;
    mainWindowCloseAllowed = false;
    if (mainWindowCloseSafetyTimer) {
        clearTimeout(mainWindowCloseSafetyTimer);
        mainWindowCloseSafetyTimer = null;
    }
    mainWindow = new BrowserWindow({ 
        width: 1200, 
        height: 800,
        show: false, 
        minWidth: 800, 
        minHeight: 600, 
        frame: false,          
        transparent: false,
        resizable: true,
        maximizable: true,
        icon: path.join(__dirname, 'icon.ico'),
        backgroundColor: '#060609', 
        autoHideMenuBar: true, 
        webPreferences: { 
            preload: path.join(__dirname, 'preload.js'), 
            nodeIntegration: false, 
            contextIsolation: true,
            sandbox: true
        } 
    });
    
    mainWindow.loadFile('index.html');
    mainWindow.once('ready-to-show', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show(); });
    mainWindow.on('hide', () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFullScreen()) return;
    setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
            mainWindow.show();
        }
    }, 60);
});

    // Перехватываем также системное закрытие (Alt+F4 / системная кнопка).
    mainWindow.on('close', (event) => {
        if (mainWindowCloseAllowed) return;
        event.preventDefault();
        beginMainWindowCloseAnimation();
    });
    
    // 📌 ДОБАВЛЯЕМ ОТПРАВКУ СТАТУСА РАЗВОРАЧИВАНИЯ ОКНА
    normalBounds = mainWindow.getBounds();
    mainWindow.on('move', () => {
        if (mainWindow && !mainWindow.isDestroyed() && !windowBoundsAnimationInProgress && !customWindowMaximized && !mainWindow.isMaximized() && !mainWindow.isFullScreen()) normalBounds = mainWindow.getBounds();
    });
    mainWindow.on('resize', () => {
        if (mainWindow && !mainWindow.isDestroyed() && !windowBoundsAnimationInProgress && !customWindowMaximized && !mainWindow.isMaximized() && !mainWindow.isFullScreen()) normalBounds = mainWindow.getBounds();
    });
    mainWindow.on('maximize', () => { customWindowMaximized = false; sendMaximizedState(true); });
    mainWindow.on('unmaximize', () => {
        customWindowMaximized = false;
        if (mainWindow && !mainWindow.isDestroyed()) normalBounds = mainWindow.getBounds();
        sendMaximizedState(false);
    });
    mainWindow.on('enter-full-screen', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    windowBoundsAnimationToken++;
    windowBoundsAnimationInProgress = false;
    sendMaximizedState(true);
});
mainWindow.on('leave-full-screen', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    windowBoundsAnimationToken++;
    windowBoundsAnimationInProgress = false;
    setTimeout(() => {
        ensureMainWindowVisible();
        sendMaximizedState(Boolean(customWindowMaximized || mainWindow?.isMaximized()));
    }, 150);
});

    // Capture a lightweight snapshot while the app is idle, not when the user presses Close.
    mainWindow.webContents.once('did-finish-load', () => {
        setTimeout(refreshCloseSnapshotCache, 320);
        if (closeSnapshotTimer) clearInterval(closeSnapshotTimer);
        closeSnapshotTimer = setInterval(refreshCloseSnapshotCache, 1400);
    });

    mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') {
        event.preventDefault();
        mainWindow.webContents.toggleDevTools();
    } else if (input.key === 'F11' && !input.control && !input.alt && !input.meta) {
        event.preventDefault();
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const enteringFullscreen = !mainWindow.isFullScreen();
        // Отменяем кастомную анимацию границ — она конфликтует с нативным fullscreen
        // и может оставить окно «за кадром» на Windows + frameless + transparent.
        windowBoundsAnimationToken++;
        windowBoundsAnimationInProgress = false;
        if (enteringFullscreen && !customWindowMaximized && !mainWindow.isMaximized()) {
            normalBounds = mainWindow.getBounds();
        }
        mainWindow.setFullScreen(enteringFullscreen);
    }
});
    mainWindow.on('minimize', () => {
        mainWindow.webContents.send('window-visibility-changed', false);
        scheduleWallpaperDesktopRepair();
    });
    mainWindow.on('restore', () => {
        mainWindow.webContents.send('window-visibility-changed', true);
        scheduleWallpaperDesktopRepair();
    });
    
    mainWindow.on('closed', () => {
        if (closeSnapshotTimer) { clearInterval(closeSnapshotTimer); closeSnapshotTimer = null; }
        if (closeOverlay && !closeOverlay.isDestroyed()) { try { closeOverlay.destroy(); } catch {} }
closeOverlay = null;
if (closeOverlayPoll) { clearInterval(closeOverlayPoll); closeOverlayPoll = null; }
        closeSnapshotDataUrl = '';
        closeSnapshotInFlight = false;
        customWindowMaximized = false;
        windowBoundsAnimationInProgress = false;
        windowBoundsAnimationToken++;
        if (mainWindowCloseSafetyTimer) {
            clearTimeout(mainWindowCloseSafetyTimer);
            mainWindowCloseSafetyTimer = null;
        }
        mainWindowCloseAnimationRunning = false;
        mainWindowCloseAllowed = false;
        if (miniWindow && !miniWindow.isDestroyed()) { miniWindow.destroy(); miniWindow = null; }
        mainWindow = null;
    });
}
function registerGlobalShortcuts() {
    const sendKey = (key) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('global-media-key', key); };
    try { globalShortcut.register('MediaPlayPause', () => sendKey('toggle')); } catch {}
    try { globalShortcut.register('MediaNextTrack', () => sendKey('next')); } catch {}
    try { globalShortcut.register('MediaPreviousTrack', () => sendKey('prev')); } catch {}
    try { globalShortcut.register('CommandOrControl+Shift+Space', () => sendKey('toggle')); } catch {}
    try { globalShortcut.register('CommandOrControl+Shift+Right', () => sendKey('next')); } catch {}
    try { globalShortcut.register('CommandOrControl+Shift+Left', () => sendKey('prev')); } catch {}
}
function ensureCloseOverlayHtml() {
    const p = path.join(app.getPath('userData'), 'close-overlay.html');
    if (fs.existsSync(p)) return p;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;}
    .overlay{position:fixed;inset:0;overflow:hidden;perspective:1400px;isolation:isolate;}
    .piece{position:absolute;background-repeat:no-repeat;backface-visibility:hidden;transform-origin:center center;will-change:transform,opacity;}
    </style></head><body><div class="overlay" id="overlay"></div></body></html>`;
    fs.writeFileSync(p, html, 'utf8');
    return p;
}
function initAutoUpdater() {
    autoUpdater.autoDownload = false; autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => console.log('Проверка обновлений...'));
    autoUpdater.on('update-available', (info) => { console.log('Доступно обновление:', info.version); if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-event', { type: 'available', version: info.version, releaseNotes: info.releaseNotes || 'Исправления ошибок и улучшения.' }); });
    autoUpdater.on('update-not-available', () => { console.log('У вас последняя версия.'); if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-event', { type: 'not-available' }); });
    autoUpdater.on('download-progress', (progress) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-event', { type: 'downloading', percent: Math.round(progress.percent) }); });
    autoUpdater.on('update-downloaded', () => { console.log('Обновление скачано.'); if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-event', { type: 'downloaded' }); });
    autoUpdater.on('error', (err) => { console.error('Ошибка обновления:', err); if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-event', { type: 'error', message: err.message || 'Не удалось проверить обновления.' }); });
    setTimeout(() => autoUpdater.checkForUpdates(), 3000);
}

ipcMain.handle('check-for-updates', async () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-event', { type: 'checking' }); return autoUpdater.checkForUpdates(); });
ipcMain.handle('download-update', () => autoUpdater.downloadUpdate());
ipcMain.handle('install-update', () => autoUpdater.quitAndInstall());

const VIBE_QUERIES = { rain: ['lo-fi rain chill'], storm: ['epic cinematic dark'], night: ['synthwave night drive'], day: ['upbeat summer pop 2024'], nature: ['indie folk acoustic'], snow: ['cozy winter chill'] };
const VIBE_PARTICLES = { rain: { type: 'rain', mode: 'fall', count: '80', speed: '7' }, storm: { type: 'rain', mode: 'fall', count: '100', speed: '9' }, night: { type: 'stardust', mode: 'float', count: '50', speed: '3' }, day: { type: 'circle', mode: 'float', count: '30', speed: '4' }, nature: { type: 'square', mode: 'float', count: '40', speed: '3' }, snow: { type: 'snow', mode: 'fall', count: '60', speed: '4' } };

async function getWeatherByIP() {
    try { const res = await fetch('https://ipapi.co/json/'); const location = await res.json(); const weatherRes = await fetch(`https://wttr.in/${location.city}?format=j1`); const weather = await weatherRes.json(); const current = weather.current_condition[0]; return { temp: parseInt(current.temp_C), desc: current.weatherDesc[0].value.toLowerCase(), city: location.city }; } 
    catch { return { temp: 20, desc: 'clear', city: 'unknown' }; }
}

function determineVibeFromWeather(weather) {
    const hour = new Date().getHours(); const isNight = hour >= 22 || hour < 6; const isEvening = hour >= 18 && hour < 22; const desc = weather.desc;
    if (desc.includes('thunder') || desc.includes('storm') || desc.includes('гроза')) return 'storm';
    if (desc.includes('rain') || desc.includes('drizzle') || desc.includes('дожд')) return 'rain';
    if (desc.includes('snow') || desc.includes('снег')) return 'snow';
    if (isNight) return 'night'; if (isEvening) return 'nature'; return 'day';
}

ipcMain.handle('apply-vibe', async (event, vibe) => {
    const particleConfig = VIBE_PARTICLES[vibe] || VIBE_PARTICLES.day;
    const queries = VIBE_QUERIES[vibe] || VIBE_QUERIES.day;
    const allTracks = []; const seen = new Set();
    for (const query of queries) {
        try {
            const data = await fetchScApi(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&limit=10`);
            if (data?.collection) data.collection.forEach(item => { const formatted = formatScItem(item); if (formatted) { const key = `${formatted.author} - ${formatted.title}`.toLowerCase(); if (!seen.has(key)) { seen.add(key); allTracks.push({ ...formatted, source: 'soundcloud' }); } } });
        } catch {}
    }
    return { vibe, particles: particleConfig, tracks: shuffleArray(allTracks).slice(0, 30) };
});

ipcMain.handle('auto-detect-vibe', async () => { const weather = await getWeatherByIP(); const vibe = determineVibeFromWeather(weather); return { vibe, weather }; });
ipcMain.handle('update-discord-presence', (_event, track) => { updateDiscordPresence(track); });


function setupHlsInterceptor() {
    session.defaultSession.webRequest.onBeforeRequest(
        { urls: ['*://*.soundcloud.com/*', '*://*.sndcdn.com/*', '*://*.soundcloud.cloud/*'] },
        (details, callback) => {
            if (details.url.includes('.m3u8')) {
                console.log('[Main] Перехвачен HLS m3u8:', details.url);
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('hls-url-detected', details.url);
                }
                // НЕ отменяем запрос, просто пропускаем
            }
            
            callback({});
        }
    );
}
// 2. Единственный вызов app.whenReady
app.whenReady().then(async () => {
    await restoreKaraokeWallpaperVisual();
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        callback(true);
    });
    await initDiscordRPC();
    createMainWindow();
    fetchFreshClientId();
    registerGlobalShortcuts();
    initAutoUpdater();
    
    // 3. Вызываем перехватчик здесь (после создания окна)
    setupHlsInterceptor();

    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
}); // <--- Вот здесь закрывается app.whenReady

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('before-quit', () => {
    // Clear the last published karaoke frame before closing the owned bridge/preview.
    // Wallpaper Engine owns its selected wallpaper, so Wavely only cleans up resources
    // it created and lets the web wallpaper clear stale data when the bridge disappears.
    try {
        wallpaperBridge.updateState({ track: null, lyrics: [], plainText: '', synced: false, playing: false, positionSec: 0, durationSec: 0 });
    } catch {}
    if (wallpaperDesktopWindow && !wallpaperDesktopWindow.isDestroyed()) { try { wallpaperDesktopWindow.destroy(); } catch {} }
    wallpaperDesktopWindow = null;
    wallpaperBridge.stop().catch(() => {});
    if (wallpaperPreviewWindow && !wallpaperPreviewWindow.isDestroyed()) { try { wallpaperPreviewWindow.destroy(); } catch {} }
    wallpaperPreviewWindow = null;
    clearDiscordPresence();
    if (miniWindow && !miniWindow.isDestroyed()) { miniWindow.destroy(); miniWindow = null; }
    if (closeOverlay && !closeOverlay.isDestroyed()) { try { closeOverlay.destroy(); } catch {} }
    closeOverlay = null;
    if (closeOverlayPoll) { clearInterval(closeOverlayPoll); closeOverlayPoll = null; }
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
