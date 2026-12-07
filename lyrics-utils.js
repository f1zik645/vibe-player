/**
 * Shared LRC parser used by Electron's main process, preload and renderer.
 * Handles multiple timestamps per line, comma/dot fractions, inline word-time
 * tags, common metadata tags and the standard [offset:+/-milliseconds] tag.
 */
function parseLRC(input, options = {}) {
  if (typeof input !== 'string' || !input.trim()) return [];

  const rawText = input.replace(/^\uFEFF/, '');
  const offsetMatch = rawText.match(/^\s*\[offset\s*:\s*([+-]?\d+)\s*\]/im);
  const declaredOffsetSeconds = offsetMatch ? Number(offsetMatch[1]) / 1000 : 0;
  const additionalOffset = Number.isFinite(Number(options.offsetSeconds))
    ? Number(options.offsetSeconds)
    : 0;
  const totalOffset = declaredOffsetSeconds + additionalOffset;

  // Fractions are decimal parts of a second: .5 = 500 ms, .05 = 50 ms.
  const squareTimestamp = /\[(\d{1,3}):([0-5]?\d)(?:[.,](\d{1,3}))?\]/g;
  const inlineTimestamp = /<(\d{1,3}):([0-5]?\d)(?:[.,](\d{1,3}))?>/g;
  const output = [];
  let stableOrder = 0;

  function timestampToSeconds(match) {
    const minutes = Number(match[1]);
    const seconds = Number(match[2]);
    const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
    return minutes * 60 + seconds + fraction;
  }

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Offset affects every timed line; the other metadata lines are not lyrics.
    if (/^\[(?:ar|ti|al|by|re|ve|length|kana|au|id|la|tool|offset)\s*:/i.test(line)) {
      continue;
    }

    const squareMatches = [...line.matchAll(squareTimestamp)];
    const inlineMatches = [...line.matchAll(inlineTimestamp)];
    const timestamps = squareMatches.length ? squareMatches : inlineMatches.slice(0, 1);
    if (!timestamps.length) continue;

    const text = line
      .replace(squareTimestamp, '')
      .replace(inlineTimestamp, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || /^\[[a-z]{1,12}\s*:/i.test(text)) continue;

    for (const match of timestamps) {
      const sourceTime = timestampToSeconds(match);
      if (!Number.isFinite(sourceTime) || sourceTime < 0) continue;
      output.push({ time: Math.max(0, sourceTime + totalOffset), text, _order: stableOrder++ });
    }
  }

  output.sort((a, b) => a.time - b.time || a._order - b._order);
  return output.map(({ time, text }) => ({ time, text }));
}

function hasSyncedLyrics(text) {
  return parseLRC(text).length > 0;
}

function toLrcTimestamp(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const centiseconds = Math.round(safe * 100);
  const minutes = Math.floor(centiseconds / 6000);
  const secondsWithinMinute = (centiseconds % 6000) / 100;
  const rest = secondsWithinMinute.toFixed(2).padStart(5, '0');
  return `[${String(minutes).padStart(2, '0')}:${rest}]`;
}

function escapeHtmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}


module.exports = { parseLRC, hasSyncedLyrics, toLrcTimestamp, escapeHtmlText };
