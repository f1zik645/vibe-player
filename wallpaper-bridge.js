const http = require('http');
const fs = require('fs');
const path = require('path');

const MAX_LINES = 2500;
const MAX_LINE_LENGTH = 600;
const MAX_PLAIN_TEXT = 24000;
const DEFAULT_STATE = Object.freeze({
  track: null,
  lyrics: [],
  plainText: '',
  synced: false,
  playing: false,
  positionSec: 0,
  durationSec: 0,
  playbackRate: 1,
  timingOffsetMs: 90,
  updatedAt: Date.now(),
  layout: 'image-left',
  backgroundColor: '#080910',
  padding: 64,
  visualOffsetX: 0,
  visualOffsetY: 0,
  visualUrl: '',
  animationMode: 'word',
  lyricsVersion: 0
});

function boundedNumber(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function safeText(value, maxLength = 500) {
  return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

function safeImageUrl(value) {
  const raw = safeText(value, 2048).trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return ['https:', 'http:', 'file:'].includes(parsed.protocol) ? raw : '';
  } catch {
    return '';
  }
}

function sanitizeState(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const trackSource = source.track && typeof source.track === 'object' ? source.track : null;
  const durationSec = boundedNumber(source.durationSec, 0, 0, 86400);
  const positionSec = boundedNumber(source.positionSec, 0, 0, durationSec || 86400);
  const lyrics = Array.isArray(source.lyrics) ? source.lyrics.slice(0, MAX_LINES).map((line) => ({
    time: boundedNumber(line?.time, 0, 0, 86400),
    text: safeText(line?.text, MAX_LINE_LENGTH)
  })).filter(line => line.text.trim()) : [];
  lyrics.sort((a, b) => a.time - b.time);

  return {
    track: trackSource ? {
      title: safeText(trackSource.title, 300),
      artist: safeText(trackSource.artist, 250),
      artwork: safeImageUrl(trackSource.artwork)
    } : null,
    lyrics,
    plainText: safeText(source.plainText, MAX_PLAIN_TEXT),
    synced: Boolean(source.synced && lyrics.length),
    playing: Boolean(source.playing),
    positionSec,
    durationSec,
    playbackRate: boundedNumber(source.playbackRate, 1, 0.25, 4),
    timingOffsetMs: Math.round(boundedNumber(source.timingOffsetMs, 90, 0, 500)),
    updatedAt: Date.now(),
    layout: source.layout === 'image-right' ? 'image-right' : 'image-left',
    backgroundColor: /^#[0-9a-f]{6}$/i.test(String(source.backgroundColor || '')) ? source.backgroundColor : DEFAULT_STATE.backgroundColor,
    padding: Math.round(boundedNumber(source.padding, 64, 12, 180)),
    visualOffsetX: boundedNumber(source.visualOffsetX, 0, -100, 100),
    visualOffsetY: boundedNumber(source.visualOffsetY, 0, -100, 100),
    visualUrl: safeImageUrl(source.visualUrl),
    animationMode: source.animationMode === 'line' ? 'line' : 'word',
    lyricsVersion: Math.round(boundedNumber(source.lyricsVersion, 0, 0, Number.MAX_SAFE_INTEGER))
  };
}

function createWallpaperBridge(options = {}) {
  const rootDir = path.resolve(options.rootDir || path.join(__dirname, 'wallpaper-engine-overlay'));
  const overlayHtml = typeof options.overlayHtml === 'string' ? options.overlayHtml : null;
  // Port 0 is reserved for automated tests that request an OS-assigned ephemeral port.
  const requestedFirstPort = Number(options.firstPort);
  const firstPort = requestedFirstPort === 0 ? 0 : Math.round(boundedNumber(options.firstPort, 48621, 1024, 65535));
  const requestedLastPort = Number(options.lastPort);
  const lastPort = firstPort === 0 ? 0 : Math.round(boundedNumber(options.lastPort, Math.min(65535, firstPort + 9), firstPort, 65535));
  let server = null;
  let activePort = null;
  let visualFilePath = null;
  let state = { ...DEFAULT_STATE, updatedAt: Date.now() };

  const visualMimeTypes = Object.freeze({
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif'
  });

  function getVisualUrl() {
    return activePort && visualFilePath ? `http://127.0.0.1:${activePort}/visual` : '';
  }

  function setVisualFile(filePath) {
    if (!filePath) {
      visualFilePath = null;
      state = { ...state, visualUrl: '', updatedAt: Date.now() };
      return true;
    }
    const resolved = path.resolve(String(filePath));
    const ext = path.extname(resolved).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(visualMimeTypes, ext)) throw new Error('Неподдерживаемый формат изображения.');
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size <= 0 || stat.size > 20 * 1024 * 1024) throw new Error('Размер изображения должен быть от 1 байта до 20 МБ.');
    visualFilePath = resolved;
    state = { ...state, visualUrl: getVisualUrl(), updatedAt: Date.now() };
    return true;
  }

  function setCorsHeaders(req, res) {
    const origin = req.headers.origin;
    const isLoopbackOrigin = typeof origin === 'string' && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(origin);
    // Wallpaper Engine may use file:// (Origin: null) or a local CEF origin.
    // Allow loopback/file contexts only; arbitrary websites cannot read the state.
    const allowed = !origin || origin === 'null' || isLoopbackOrigin;
    if (!allowed) return false;
    res.setHeader('Access-Control-Allow-Origin', origin || 'null');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return true;
  }

  function handleRequest(req, res) {
    if (!setCorsHeaders(req, res)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== 'GET') {
      res.writeHead(405, { Allow: 'GET, OPTIONS', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
      return;
    }

    const pathname = (() => {
      try { return new URL(req.url, `http://127.0.0.1:${activePort}`).pathname; }
      catch { return '/__invalid__'; }
    })();

    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, service: 'wavely-karaoke-wallpaper', version: 1 }));
      return;
    }
    if (pathname === '/api/state' || pathname === '/state.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(state));
      return;
    }
    if (pathname === '/visual') {
      if (!visualFilePath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('No custom image selected.');
        return;
      }
      const filePath = visualFilePath;
      const extension = path.extname(filePath).toLowerCase();
      fs.readFile(filePath, (error, image) => {
        if (error || filePath !== visualFilePath) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Image unavailable.');
          return;
        }
        res.writeHead(200, {
          'Content-Type': visualMimeTypes[extension] || 'application/octet-stream',
          'Content-Length': image.length,
          'Cache-Control': 'no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(image);
      });
      return;
    }
    // Backward-compatible visual route: older setup instructions told users to open /state,
    // which exposed raw JSON. Keep that URL useful by serving the overlay page there.
    if (pathname === '/' || pathname === '/index.html' || pathname === '/state') {
      if (overlayHtml !== null) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(overlayHtml);
        return;
      }
      const indexPath = path.join(rootDir, 'index.html');
      fs.readFile(indexPath, (error, html) => {
        if (error) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Wallpaper preview file is missing.'); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html);
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  async function listenOn(port) {
    const candidate = http.createServer(handleRequest);
    return new Promise((resolve, reject) => {
      const onError = (error) => {
        candidate.removeListener('listening', onListening);
        try { candidate.close(); } catch {}
        reject(error);
      };
      const onListening = () => {
        candidate.removeListener('error', onError);
        server = candidate;
        activePort = candidate.address().port;
        resolve({ success: true, port: activePort, url: `http://127.0.0.1:${activePort}/api/state`, previewUrl: `http://127.0.0.1:${activePort}/`, visualUrl: getVisualUrl() });
      };
      candidate.once('error', onError);
      candidate.once('listening', onListening);
      candidate.listen(port, '127.0.0.1');
    });
  }

  async function start() {
    if (server?.listening && activePort) {
      return { success: true, port: activePort, url: `http://127.0.0.1:${activePort}/api/state`, previewUrl: `http://127.0.0.1:${activePort}/`, visualUrl: getVisualUrl(), alreadyRunning: true };
    }
    if (overlayHtml === null) {
      try { await fs.promises.access(path.join(rootDir, 'index.html'), fs.constants.R_OK); }
      catch { return { success: false, error: `Не найден файл обоев: ${path.join(rootDir, 'index.html')}` }; }
    }
    let lastError;
    for (let port = firstPort; port <= lastPort; port++) {
      try { return await listenOn(port); }
      catch (error) {
        lastError = error;
        if (error?.code !== 'EADDRINUSE' && error?.code !== 'EACCES') break;
      }
    }
    return { success: false, error: `Не удалось запустить локальный мост обоев на портах ${firstPort}–${lastPort}: ${lastError?.message || 'unknown error'}` };
  }

  function updateState(nextState) {
    const incoming = nextState && typeof nextState === 'object' ? nextState : {};
    // Keep the potentially large lyric payload unchanged during high-frequency position ticks.
    const merged = { ...state, ...incoming };
    const hasLyricPayload = ['lyrics', 'plainText', 'synced'].some(key => Object.prototype.hasOwnProperty.call(incoming, key));
    if (!Object.prototype.hasOwnProperty.call(incoming, 'lyrics')) merged.lyrics = state.lyrics;
    if (!Object.prototype.hasOwnProperty.call(incoming, 'plainText')) merged.plainText = state.plainText;
    if (!Object.prototype.hasOwnProperty.call(incoming, 'synced')) merged.synced = state.synced;
    const previousVersion = Number(state.lyricsVersion) || 0;
    const sanitized = sanitizeState(merged);
    if (visualFilePath) sanitized.visualUrl = getVisualUrl();
    sanitized.lyricsVersion = hasLyricPayload ? previousVersion + 1 : previousVersion;
    state = sanitized;
    return true;
  }

  async function stop() {
    if (!server) { activePort = null; return true; }
    const current = server;
    server = null;
    activePort = null;
    return new Promise((resolve) => current.close(() => resolve(true)));
  }

  return {
    start,
    stop,
    updateState,
    setVisualFile,
    getVisualUrl,
    getState: () => JSON.parse(JSON.stringify(state)),
    getPort: () => activePort,
    isRunning: () => Boolean(server?.listening)
  };
}


module.exports = { createWallpaperBridge, sanitizeState };
