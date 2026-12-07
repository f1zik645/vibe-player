const { parseLRC, hasSyncedLyrics, toLrcTimestamp } = require('./lyrics-utils');

const LRCLIB_BASE = 'https://lrclib.net/api';
const GENIUS_SEARCH = 'https://genius.com/api/search/multi';
const DEFAULT_TIMEOUT_MS = 3_200;
const DEFAULT_TOTAL_TIMEOUT_MS = 18_000;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 400;

function cleanSpaces(value) {
  return String(value ?? '').normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
}

function normalizeForCompare(value) {
  return cleanSpaces(value)
    .toLocaleLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripVersionDecorations(title) {
  // Keep the actual song name but drop common social-media edit suffixes even
  // when they are not wrapped in brackets or preceded by a dash.
  return cleanSpaces(title)
    .replace(/\s*[([][^\])]*?(?:remix|edit|version|mix|slowed|speed\s*up|sped\s*up|bass\s*boost|tik\s*tok|tiktok|nightcore|reverb|instrumental|live|cover|extended|radio)[^\])]*?[)\]]\s*/gi, ' ')
    .replace(/\s*(?:[-–—|+]\s*)?(?:official\s+)?(?:speed\s*up|sped\s*up|bass\s*boost|tik\s*tok|tiktok|nightcore|slowed(?:\s*\+?\s*reverb)?|reverb|remix(?:es)?|edit|version|mix|instrumental|live|cover|extended|radio\s*edit|radio\s+version).*$/i, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s-–—|]+$/g, '')
    .trim();
}

/**
 * SoundCloud uploads often use the uploader name as `author` while the actual
 * artist is embedded in a title such as "Artist — Song Speed Up + Remix".
 * Generate a small, ordered candidate list instead of throwing that metadata
 * away or blindly trusting the uploader as the performer.
 */
function buildSearchPairs(request) {
  const pairs = [];
  const seen = new Set();
  const add = (artist, title) => {
    artist = cleanSpaces(artist);
    title = cleanSpaces(title);
    if (!artist || !title) return;
    const key = `${normalizeForCompare(artist)}|${normalizeForCompare(title)}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ artist, title });
  };

  const rawArtist = cleanSpaces(request.artist);
  const rawTitle = cleanSpaces(request.title);
  add(rawArtist, rawTitle);
  add(rawArtist, stripVersionDecorations(rawTitle));

  const split = rawTitle.match(/^(.+?)\s+[—–−-]\s+(.+)$/u);
  if (split) {
    const embeddedArtist = cleanSpaces(split[1]);
    const embeddedTitle = cleanSpaces(split[2]);
    add(embeddedArtist, embeddedTitle);
    add(embeddedArtist, stripVersionDecorations(embeddedTitle));
  }

  // Some uploads label the original as "Artist - Song (edit tag)" while the
  // real artist is also available in metadata_artist. Keep candidate count low
  // so one lookup cannot hammer public lyric APIs.
  // If the raw track title is a short song name but the uploaded track name has
  // common edit tags, the normalized candidate above is still useful. Preserve
  // one low-cost normalized performer/title pair at the end for punctuation variants.
  if (rawTitle.includes('’') || rawTitle.includes('‘')) add(rawArtist, rawTitle.replace(/[’‘]/g, "'"));
  return pairs.slice(0, 5);
}

function durationMsToSeconds(durationMs) {
  const value = Number(durationMs);
  if (!Number.isFinite(value) || value <= 0) return null;
  // App track metadata is milliseconds. Small values (1..3600) are accepted as
  // seconds for compatibility with callers that passed a duration in seconds.
  const seconds = value > 3600 ? value / 1000 : value;
  return seconds >= 1 && seconds <= 3600 ? seconds : null;
}

function durationMsForSyncPackage(durationMs) {
  const value = Number(durationMs);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return value > 3600 ? Math.round(value) : Math.round(value * 1000);
}

function lyricPayload(record, source) {
  if (!record || typeof record !== 'object' || record.instrumental === true) return null;
  const syncedText = typeof record.syncedLyrics === 'string' ? record.syncedLyrics.trim() : '';
  if (syncedText && hasSyncedLyrics(syncedText)) {
    return { lyrics: syncedText, synced: true, source, record };
  }
  const lyrics = typeof record.plainLyrics === 'string' ? record.plainLyrics.trim() : '';
  if (lyrics) return { lyrics, synced: false, source, record };
  if (syncedText) return { lyrics: syncedText, synced: false, source, record };
  return null;
}

function jaccardSimilarity(a, b) {
  const aa = new Set(normalizeForCompare(a).split(' ').filter(Boolean));
  const bb = new Set(normalizeForCompare(b).split(' ').filter(Boolean));
  if (!aa.size || !bb.size) return 0;
  let overlap = 0;
  for (const token of aa) if (bb.has(token)) overlap++;
  const score = overlap / (aa.size + bb.size - overlap);
  const na = normalizeForCompare(a);
  const nb = normalizeForCompare(b);
  if (na === nb) return 1;
  if (na.length >= 5 && (na.includes(nb) || nb.includes(na))) return Math.max(score, 0.86);
  return score;
}

function scoreLRCLIBCandidate(record, query, durationSeconds) {
  const requestedTitle = query.title;
  const actualTitle = record?.trackName || record?.name || '';
  const requestedArtist = query.artist;
  const actualArtist = record?.artistName || '';

  const rawTitleScore = jaccardSimilarity(actualTitle, requestedTitle);
  const baseTitleScore = jaccardSimilarity(stripVersionDecorations(actualTitle), stripVersionDecorations(requestedTitle));
  const titleScore = Math.max(rawTitleScore, baseTitleScore * 0.96);
  const artistScore = jaccardSimilarity(actualArtist, requestedArtist);
  const duration = Number(record?.duration);
  let durationScore = 0.5;
  let durationDelta = null;
  if (durationSeconds && Number.isFinite(duration) && duration > 0) {
    durationDelta = Math.abs(duration - durationSeconds);
    durationScore = durationDelta <= 2 ? 1 : durationDelta <= 8 ? 0.78 : durationDelta <= 20 ? 0.45 : durationDelta <= 45 ? 0.15 : 0;
  }
  // If the upload account is not the performer, let exact title matches survive
  // a title-only search, but penalize very different durations to avoid random
  // songs with the same short name being selected.
  if (!normalizeForCompare(requestedArtist)) {
    let score = titleScore * 0.72 + durationScore * 0.28;
    if (durationDelta !== null && durationDelta > Math.max(30, durationSeconds * 0.18)) score -= 0.22;
    return score;
  }
  return titleScore * 0.58 + artistScore * 0.34 + durationScore * 0.08;
}

function extractGeniusLyrics(html) {
  const source = String(html || '');
  const startTag = /<div\b[^>]*\bdata-lyrics-container\s*=\s*["']true["'][^>]*>/gi;
  const output = [];
  let start;
  while ((start = startTag.exec(source))) {
    const bodyStart = startTag.lastIndex;
    const divToken = /<\/?div\b[^>]*>/gi;
    divToken.lastIndex = bodyStart;
    let depth = 1;
    let token;
    let end = -1;
    while ((token = divToken.exec(source))) {
      if (/^<\/div/i.test(token[0])) depth--;
      else depth++;
      if (depth === 0) { end = token.index; break; }
    }
    if (end < 0) continue;
    const text = decodeHtml(source.slice(bodyStart, end));
    if (text) output.push(text);
    startTag.lastIndex = end + 6;
  }
  return output.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function decodeHtml(value) {
  return String(value ?? '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      try { return n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : ''; } catch { return ''; }
    })
    .replace(/&#x([\da-f]+);/gi, (_m, code) => {
      const n = parseInt(code, 16);
      try { return n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : ''; } catch { return ''; }
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function syncLyricsToText(data) {
  if (!data) return '';
  if (typeof data === 'string') return data.trim();
  const direct = data.syncedLyrics || data.lrc || data.plainLyrics;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const lines = Array.isArray(data) ? data : (Array.isArray(data.lyrics) ? data.lyrics : null);
  if (!lines) return typeof data.lyrics === 'string' ? data.lyrics.trim() : '';

  const output = [];
  for (const item of lines) {
    if (typeof item === 'string') {
      if (item.trim()) output.push(item.trim());
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const text = cleanSpaces(item.text ?? item.lyric ?? item.words ?? '');
    if (!text) continue;
    const rawTime = item.timeMs ?? item.startTimeMs ?? item.timestampMs ?? item.time ?? item.startTime;
    if (rawTime === undefined || rawTime === null || rawTime === '') {
      output.push(text);
      continue;
    }
    let seconds = Number(rawTime);
    if (!Number.isFinite(seconds)) {
      output.push(text);
      continue;
    }
    if (item.timeMs !== undefined || item.startTimeMs !== undefined || item.timestampMs !== undefined || seconds > 3600) seconds /= 1000;
    output.push(`${toLrcTimestamp(seconds)}${text}`);
  }
  return output.join('\n').trim();
}

function timingWarnings(request, record) {
  const warnings = [];
  if (!record) return warnings;
  const requestedTitle = cleanSpaces(request.title);
  const matchedTitle = cleanSpaces(record.trackName || record.name || '');
  const durationSeconds = durationMsToSeconds(request.durationMs);
  const matchedDuration = Number(record.duration);

  const requestedHasVersion = /\b(remix|slowed|speed\s*up|sped\s*up|bass\s*boost|tik\s*tok|nightcore|reverb|extended|edit|live|instrumental|cover)\b/i.test(requestedTitle);
  const matchedHasVersion = /\b(remix|slowed|speed\s*up|sped\s*up|bass\s*boost|tik\s*tok|nightcore|reverb|extended|edit|live|instrumental|cover)\b/i.test(matchedTitle);
  if (requestedHasVersion && !matchedHasVersion) {
    warnings.push('Найден текст базовой версии; тайминги ремикса могут отличаться.');
  }
  if (durationSeconds && Number.isFinite(matchedDuration) && matchedDuration > 0) {
    const delta = Math.abs(durationSeconds - matchedDuration);
    if (delta > Math.max(6, durationSeconds * 0.04)) {
      warnings.push(`Длительность версии отличается примерно на ${Math.round(delta)} с; синхронизация может быть неточной.`);
    }
  }
  // Compare to the song-name aliases inside titles like "Uploader - Artist - Song Speed Up".
  const bestTitleSimilarity = buildSearchPairs(request)
    .map(pair => Math.max(
      jaccardSimilarity(matchedTitle, pair.title),
      jaccardSimilarity(stripVersionDecorations(matchedTitle), stripVersionDecorations(pair.title))
    ))
    .reduce((best, score) => Math.max(best, score), 0);
  if (matchedTitle && bestTitleSimilarity < 0.72) {
    warnings.push('Название найденной версии отличается от текущего трека; проверьте соответствие текста.');
  }
  const matchedArtist = cleanSpaces(record.artistName || '');
  const bestArtistSimilarity = buildSearchPairs(request)
    .map(pair => jaccardSimilarity(matchedArtist, pair.artist))
    .reduce((best, score) => Math.max(best, score), 0);
  if (matchedArtist && bestArtistSimilarity < 0.34) {
    warnings.push(`Текст найден для исполнителя «${matchedArtist}», а не для аккаунта загрузки; проверьте версию.`);
  }
  return [...new Set(warnings)];
}

function createLyricsService(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const totalTimeoutMs = Number.isFinite(options.totalTimeoutMs) ? options.totalTimeoutMs : DEFAULT_TOTAL_TIMEOUT_MS;
  const logger = options.logger || console;
  const cache = new Map();
  const inFlight = new Map();

  let syncLyricsManager = null;
  if (options.syncLyricsManager) {
    syncLyricsManager = options.syncLyricsManager;
  } else if (options.disableSyncLyrics !== true) {
    try {
      const { SyncLyrics } = require('@stef-0012/synclyrics');
      syncLyricsManager = new SyncLyrics({
        logLevel: 'none',
        sources: ['netease', 'musixmatch'],
        cache: new Map()
      });
    } catch (error) {
      logger.warn?.('[Lyrics] Optional @stef-0012/synclyrics package is unavailable; LRCLIB will still be used.');
    }
  }

  async function requestJson(url, customTimeout = timeoutMs, deadline = Infinity) {
    if (typeof fetchImpl !== 'function') return { ok: false, status: 0, data: null, error: 'fetch_unavailable' };
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ok: false, status: 0, data: null, error: 'deadline_exceeded' };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(1, Math.min(customTimeout, remaining)));
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          'Accept': 'application/json, text/plain;q=0.9, */*;q=0.8',
          'User-Agent': 'Wavely-Desktop-Lyrics/1.0',
          'X-User-Agent': 'Wavely Desktop Lyrics/1.0',
          'Lrclib-Client': 'Wavely Desktop Lyrics/1.0'
        },
        signal: controller.signal
      });
      if (!response.ok) return { ok: false, status: response.status, data: null };
      let data;
      try { data = await response.json(); }
      catch { return { ok: false, status: response.status, data: null, error: 'invalid_json' }; }
      return { ok: true, status: response.status, data };
    } catch (error) {
      return { ok: false, status: 0, data: null, error: error?.name === 'AbortError' ? 'timeout' : (error?.message || 'network_error') };
    } finally {
      clearTimeout(timeout);
    }
  }

  function normalizeResult(candidate, request, cached = false) {
    if (!candidate?.lyrics) return { lyrics: null, synced: false, error: 'not_found', cached };
    const lines = parseLRC(candidate.lyrics);
    const record = candidate.record || null;
    return {
      lyrics: candidate.lyrics,
      synced: lines.length > 0,
      source: candidate.source || 'unknown',
      cached,
      ...(record ? {
        match: {
          title: record.trackName || record.name || null,
          artist: record.artistName || null,
          durationSeconds: Number.isFinite(Number(record.duration)) ? Number(record.duration) : null
        }
      } : {}),
      warnings: timingWarnings(request, record)
    };
  }

  async function fetchLRCLIBExact(title, artist, durationSeconds, album = '', deadline = Infinity) {
    const params = new URLSearchParams({ track_name: title, artist_name: artist });
    if (album) params.set('album_name', album);
    if (durationSeconds && durationSeconds >= 1 && durationSeconds <= 3600) params.set('duration', String(Math.round(durationSeconds)));
    const response = await requestJson(`${LRCLIB_BASE}/get?${params.toString()}`, Math.min(timeoutMs, 2_400), deadline);
    if (!response.ok || !response.data) return null;
    return response.data;
  }

  async function fetchLRCLIBSearch(title, artist, durationSeconds, album = '', deadline = Infinity) {
    const params = new URLSearchParams({ q: `${artist} ${title} ${album}`.trim(), track_name: title, artist_name: artist });
    if (album) params.set('album_name', album);
    const response = await requestJson(`${LRCLIB_BASE}/search?${params.toString()}`, Math.min(timeoutMs, 4_500), deadline);
    if (!response.ok || !Array.isArray(response.data)) return null;
    const candidates = response.data
      .map(record => ({ record, score: scoreLRCLIBCandidate(record, { title, artist }, durationSeconds) }))
      .filter(item => item.score >= 0.52)
      .sort((a, b) => b.score - a.score);
    return candidates[0]?.record || null;
  }

  async function fetchLRCLIBSearchAnyArtist(title, durationSeconds, album = '', deadline = Infinity) {
    const cleanTitle = cleanSpaces(title);
    if (!cleanTitle) return null;
    const params = new URLSearchParams({ q: cleanTitle, track_name: cleanTitle });
    if (album) params.set('album_name', album);
    const response = await requestJson(`${LRCLIB_BASE}/search?${params.toString()}`, Math.min(timeoutMs, 3_200), deadline);
    if (!response.ok || !Array.isArray(response.data)) return null;
    const candidates = response.data
      .map(record => ({ record, score: scoreLRCLIBCandidate(record, { title: cleanTitle, artist: '' }, durationSeconds) }))
      .filter(item => item.score >= 0.52)
      .sort((a, b) => b.score - a.score);
    return candidates[0]?.record || null;
  }

  async function fetchSyncLyrics(title, artist, durationMs, deadline = Infinity) {
    if (!syncLyricsManager || typeof syncLyricsManager.getLyrics !== 'function' || deadline - Date.now() <= 0) return null;
    const payload = {
      track: title,
      artist,
      ...(durationMsForSyncPackage(durationMs) ? { length: durationMsForSyncPackage(durationMs) } : {})
    };
    try {
      let timeoutId;
      const timeoutPromise = new Promise(resolve => {
        timeoutId = setTimeout(() => resolve(null), Math.max(1, Math.min(timeoutMs + 500, 6_000, deadline - Date.now())));
      });
      let response;
      try {
        response = await Promise.race([syncLyricsManager.getLyrics(payload).catch(() => null), timeoutPromise]);
      } finally {
        clearTimeout(timeoutId);
      }
      const lyrics = syncLyricsToText(response);
      if (!lyrics) return null;
      return { lyrics, synced: hasSyncedLyrics(lyrics), source: 'synclyrics', record: null };
    } catch (error) {
      logger.warn?.('[Lyrics] SyncLyrics fallback failed:', error?.message || error);
      return null;
    }
  }

  async function fetchLyricsOvh(artist, title, deadline = Infinity) {
    if (typeof fetchImpl !== 'function' || deadline - Date.now() <= 0) return null;
    const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
    const response = await requestJson(url, Math.min(2_000, timeoutMs), deadline);
    if (!response.ok) return null;
    const lyrics = typeof response.data?.lyrics === 'string' ? decodeHtml(response.data.lyrics) : '';
    if (!lyrics || lyrics.length < 8) return null;
    return { lyrics, synced: false, source: 'lyrics.ovh', record: null };
  }

  async function fetchGeniusLyrics(artist, title, deadline = Infinity) {
    if (typeof fetchImpl !== 'function' || deadline - Date.now() <= 0) return null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(1, Math.min(timeoutMs, 4_500, deadline - Date.now())));
    try {
      const searchUrl = `${GENIUS_SEARCH}?q=${encodeURIComponent(`${artist} ${title}`)}`;
      const response = await fetchImpl(searchUrl, { headers: { 'Accept': 'application/json', 'User-Agent': 'Wavely-Desktop-Lyrics/1.0' }, signal: controller.signal });
      if (!response.ok) return null;
      const data = await response.json();
      const hits = (data?.response?.sections || []).flatMap(section => section?.hits || [])
        .filter(hit => hit?.type === 'song' && hit?.result?.url);
      hits.sort((a, b) => {
        const score = hit => jaccardSimilarity(hit.result?.title, title) * 0.65 + jaccardSimilarity(hit.result?.primary_artist?.name, artist) * 0.35;
        return score(b) - score(a);
      });
      const best = hits[0]?.result;
      if (!best?.url) return null;

      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      const pageController = new AbortController();
      const pageTimeout = setTimeout(() => pageController.abort(), Math.max(1, Math.min(timeoutMs, 4_500, remaining)));
      try {
        const page = await fetchImpl(best.url, { headers: { 'Accept': 'text/html', 'User-Agent': 'Mozilla/5.0 Wavely-Desktop-Lyrics/1.0' }, signal: pageController.signal });
        if (!page.ok) return null;
        const html = await page.text();
        const lyrics = extractGeniusLyrics(html);
        return lyrics ? { lyrics, synced: false, source: 'genius', record: null } : null;
      } finally {
        clearTimeout(pageTimeout);
      }
    } catch (error) {
      logger.warn?.('[Lyrics] Genius fallback failed:', error?.message || error);
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function lookup(request) {
    const deadline = Date.now() + totalTimeoutMs;
    const durationSeconds = durationMsToSeconds(request.durationMs);
    const pairs = buildSearchPairs(request);
    let bestPlain = null;
    let bestPlainScore = -1;

    const consider = (recordOrPayload, pair, source = 'lrclib') => {
      if (!recordOrPayload) return null;
      const isPayload = Object.prototype.hasOwnProperty.call(recordOrPayload, 'lyrics');
      const record = isPayload ? recordOrPayload.record : recordOrPayload;
      const payload = isPayload ? recordOrPayload : lyricPayload(record, source);
      if (!payload) return null;
      payload.queryPair = pair;
      const score = record
        ? scoreLRCLIBCandidate(record, pair, durationSeconds)
        : jaccardSimilarity(payload.lyrics.slice(0, 120), pair?.title || request.title);
      if (payload.synced) return payload;
      if (score > bestPlainScore) {
        bestPlain = payload;
        bestPlainScore = score;
      }
      return null;
    };

    const primary = pairs[0];
    // 1) Exact match with the original provider metadata and duration.
    if (primary && deadline - Date.now() > 250) {
      const exactRecord = await fetchLRCLIBExact(primary.title, primary.artist, durationSeconds, request.album, deadline);
      const synced = consider(exactRecord, primary);
      if (synced) return normalizeResult(synced, request);
    }

    // 2) Check at most two best aliases in parallel. The exact track title and
    // real performer embedded in a SoundCloud title outrank the upload account.
    // Parallel requests prevent one slow 404 from consuming the whole budget.
    const exactAliasPairs = pairs.length >= 4
      ? [pairs[3], pairs[2]]
      : pairs.slice(1, 3);
    if (exactAliasPairs.length && deadline - Date.now() > 350) {
      const exactAliasResults = await Promise.all(exactAliasPairs.map(async pair => ({
        pair,
        record: await fetchLRCLIBExact(pair.title, pair.artist, null, request.album, deadline)
      })));
      for (const { pair, record } of exactAliasResults) {
        const synced = consider(record, pair);
        if (synced) return normalizeResult(synced, request);
      }
    }

    // 3) Broad search on the most useful alias plus raw metadata. Cap parallel
    // query count to avoid hammering public APIs while retaining fallback value.
    const broadPairs = pairs.length >= 4 ? [pairs[3], pairs[0]] : pairs.slice(0, 2);
    if (broadPairs.length && deadline - Date.now() > 350) {
      const searchResults = await Promise.all(broadPairs.map(async pair => ({
        pair,
        record: await fetchLRCLIBSearch(pair.title, pair.artist, durationSeconds, request.album, deadline)
      })));
      for (const { pair, record } of searchResults) {
        const synced = consider(record, pair);
        if (synced) return normalizeResult(synced, request);
      }
    }

    // 3b) Title-only fallback for uploads whose channel/account is not the
    // performer. It is intentionally ranked by title plus duration and only
    // runs after artist-constrained searches failed.
    if (deadline - Date.now() > 500) {
      const titleQueries = [...new Set(pairs.map(pair => stripVersionDecorations(pair.title)).filter(Boolean))].slice(-2);
      const titleOnlyResults = await Promise.all(titleQueries.map(async title => ({
        title,
        record: await fetchLRCLIBSearchAnyArtist(title, durationSeconds, request.album, deadline)
      })));
      for (const { title, record } of titleOnlyResults) {
        if (!record) continue;
        const synced = consider(record, { artist: '', title }, 'lrclib-title-search');
        if (synced) return normalizeResult(synced, request);
      }
    }

    // 4) NetEase/Musixmatch. Try the raw metadata first and then the actual
    // artist parsed from titles such as "Марьяна Ро - Снег Speed Up ...".
    for (const pair of (pairs.length >= 4 ? [pairs[0], pairs[3]] : pairs.slice(0, 2))) {
      if (deadline - Date.now() < 350) break;
      const syncLength = pair === primary ? request.durationMs : 0;
      const syncCandidate = await fetchSyncLyrics(pair.title, pair.artist, syncLength, deadline);
      const synced = consider(syncCandidate, pair, 'synclyrics');
      if (synced) return normalizeResult(synced, request);
    }

    // 5) Try a no-key provider for ordinary text when synchronized catalogs
    // failed. This cannot invent LRC timestamps; it only improves plain-text coverage.
    if (!bestPlain && deadline - Date.now() > 500) {
      const plainPairs = pairs.length >= 4 ? [pairs[3], pairs[2]] : pairs.slice(0, 2);
      for (const pair of plainPairs) {
        if (deadline - Date.now() < 500) break;
        try {
          const plain = await fetchLyricsOvh(pair.artist, pair.title, deadline);
          if (plain) { bestPlain = { ...plain, queryPair: pair }; break; }
        } catch (error) {
          logger.warn?.('[Lyrics] lyrics.ovh fallback failed:', error?.message || error);
        }
      }
    }

    // 6) If plain text is still absent, try Genius' public page parser.
    if (!bestPlain && deadline - Date.now() > 500) {
      const geniusPairs = [primary, ...pairs.slice(2, 5)].filter(Boolean);
      for (const pair of geniusPairs) {
        if (deadline - Date.now() < 500) break;
        const geniusCandidate = await fetchGeniusLyrics(pair.artist, pair.title, deadline);
        const synced = consider(geniusCandidate, pair, 'genius');
        if (synced) return normalizeResult(synced, request);
        if (geniusCandidate && !bestPlain) bestPlain = { ...geniusCandidate, queryPair: pair };
      }
    }

    return bestPlain
      ? normalizeResult(bestPlain, request)
      : { lyrics: null, synced: false, error: 'not_found', source: null, cached: false, warnings: [] };
  }

  function makeCacheKey(request) {
    const durationSeconds = durationMsToSeconds(request.durationMs);
    return `${normalizeForCompare(request.artist)}|${normalizeForCompare(request.title)}|${normalizeForCompare(request.album)}|${durationSeconds ? Math.round(durationSeconds) : 'na'}`;
  }

  function setCache(key, result) {
    const expiresAt = Date.now() + (result?.lyrics ? CACHE_TTL_MS : MISS_TTL_MS);
    cache.delete(key);
    cache.set(key, { expiresAt, result });
    while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
  }

  async function fetchLyrics(input = {}) {
    const request = {
      artist: cleanSpaces(input.artist),
      title: cleanSpaces(input.title),
      durationMs: input.durationMs ?? input.duration ?? 0,
      album: cleanSpaces(input.album)
    };
    if (!request.artist || !request.title) {
      return { lyrics: null, synced: false, error: 'invalid_track', cached: false, warnings: [] };
    }

    const key = makeCacheKey(request);
    const cached = cache.get(key);
    if (cached) {
      if (cached.expiresAt > Date.now()) return { ...cached.result, cached: true };
      cache.delete(key);
    }
    if (inFlight.has(key)) {
      const sameResult = await inFlight.get(key);
      return { ...sameResult, cached: true };
    }

    const task = lookup(request)
      .catch(error => {
        logger.warn?.('[Lyrics] Lookup failed:', error?.message || error);
        return { lyrics: null, synced: false, error: 'service_unavailable', cached: false, warnings: [] };
      })
      .then(result => {
        setCache(key, result);
        return result;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, task);
    return task;
  }

  return { fetchLyrics, clearCache: () => cache.clear(), _cache: cache };
}


module.exports = { createLyricsService, cleanSpaces, normalizeForCompare, stripVersionDecorations, buildSearchPairs, durationMsToSeconds, scoreLRCLIBCandidate, syncLyricsToText, extractGeniusLyrics };
