'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLyricsService, durationMsToSeconds, stripVersionDecorations, buildSearchPairs, extractGeniusLyrics } = require('../lyrics-service');

function response(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return data; },
    async text() { return typeof data === 'string' ? data : JSON.stringify(data); }
  };
}

test('normalizes duration and strips only version decorations for fallback matching', () => {
  assert.equal(durationMsToSeconds(183000), 183);
  assert.equal(durationMsToSeconds(0), null);
  assert.equal(stripVersionDecorations('Песня (Slowed + Reverb)'), 'Песня');
  assert.equal(stripVersionDecorations('Песня - Remix'), 'Песня');
});

test('gets synced LRCLIB lyrics using seconds and caches the full result correctly', async () => {
  let calls = 0;
  let requestedUrl = '';
  const service = createLyricsService({
    disableSyncLyrics: true,
    logger: { warn() {} },
    fetchImpl: async url => {
      calls++;
      requestedUrl = String(url);
      return response(200, {
        trackName: 'Песня', artistName: 'Артист', duration: 183,
        syncedLyrics: '[00:00.30]Первая строка\n[00:04.20]Вторая строка',
        plainLyrics: 'Первая строка\nВторая строка'
      });
    }
  });

  const first = await service.fetchLyrics({ artist: 'Артист', title: 'Песня', durationMs: 183000 });
  assert.equal(first.synced, true);
  assert.equal(first.source, 'lrclib');
  assert.match(first.lyrics, /\[00:04\.20\]/);
  assert.match(requestedUrl, /duration=183(?:&|$)/);
  assert.equal(calls, 1);

  const second = await service.fetchLyrics({ artist: 'Артист', title: 'Песня', durationMs: 183000 });
  assert.equal(second.synced, true);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
});

test('search ranks artist/title match above a same-title wrong-artist result', async () => {
  const service = createLyricsService({
    disableSyncLyrics: true,
    logger: { warn() {} },
    fetchImpl: async url => {
      const target = new URL(String(url));
      if (target.pathname.endsWith('/get')) return response(404, { message: 'not found' });
      if (target.pathname.endsWith('/search')) {
        return response(200, [
          { trackName: 'Song', artistName: 'Wrong Artist', duration: 180, syncedLyrics: '[00:03.00]Wrong text' },
          { trackName: 'Song', artistName: 'Correct Artist', duration: 180, syncedLyrics: '[00:03.00]Correct text' }
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    }
  });

  const found = await service.fetchLyrics({ artist: 'Correct Artist', title: 'Song', durationMs: 180000 });
  assert.equal(found.synced, true);
  assert.equal(found.match.artist, 'Correct Artist');
  assert.match(found.lyrics, /Correct text/);
});

test('falls back to NetEase/Musixmatch results with second-based line times', async () => {
  const manager = {
    async getLyrics(input) {
      assert.equal(input.length, 182000);
      return [{ time: 0.25, text: 'Текст' }, { time: 4.75, text: 'продолжается' }];
    }
  };
  const service = createLyricsService({
    syncLyricsManager: manager,
    logger: { warn() {} },
    fetchImpl: async () => response(404, {})
  });
  const found = await service.fetchLyrics({ artist: 'Исполнитель', title: 'Трек', durationMs: 182000 });
  assert.equal(found.synced, true);
  assert.equal(found.source, 'synclyrics');
  assert.match(found.lyrics, /\[00:00\.25\]Текст/);
  assert.match(found.lyrics, /\[00:04\.75\]продолжается/);
});


test('extracts the actual song name and performer from social-media remix titles', () => {
  const pairs = buildSearchPairs({
    artist: 'mirupik',
    title: 'Марьяна Ро - Снег Speed Up + Bass Boost Tik Tok Remix'
  });
  assert.ok(pairs.some(pair => pair.artist === 'Марьяна Ро' && pair.title === 'Снег'));
  assert.equal(stripVersionDecorations('Марьяна Ро - Снег Speed Up + Bass Boost Tik Tok Remix'), 'Марьяна Ро - Снег');
  const second = buildSearchPairs({ artist: 'SomeUploader', title: 'DJ ZUP RAlIi — губам' });
  assert.ok(second.some(pair => pair.artist === 'DJ ZUP RAlIi' && pair.title === 'губам'));
});

test('finds synchronized original lyrics through artist/title aliases when uploader lookup misses', async () => {
  const queried = [];
  const service = createLyricsService({
    disableSyncLyrics: true,
    totalTimeoutMs: 4000,
    logger: { warn() {} },
    fetchImpl: async url => {
      const target = new URL(String(url));
      queried.push(target);
      if (target.pathname.endsWith('/get') && target.searchParams.get('artist_name') === 'Марьяна Ро' && target.searchParams.get('track_name') === 'Снег') {
        return response(200, {
          trackName: 'Снег', artistName: 'Марьяна Ро', duration: 205,
          syncedLyrics: '[00:02.10]Строка\n[00:04.30]Ещё строка'
        });
      }
      return response(404, { message: 'not found' });
    }
  });
  const result = await service.fetchLyrics({
    artist: 'mirupik',
    title: 'Марьяна Ро - Снег Speed Up + Bass Boost Tik Tok Remix',
    durationMs: 153000
  });
  assert.equal(result.synced, true);
  assert.equal(result.match.artist, 'Марьяна Ро');
  assert.ok(queried.some(url => url.pathname.endsWith('/get') && url.searchParams.get('track_name') === 'Снег'));
  assert.ok(result.warnings.some(warning => warning.includes('базовой версии')));
});



test('does not constrain an embedded original song lookup by remix duration', async () => {
  const lengths = [];
  const manager = {
    async getLyrics(input) {
      lengths.push({ track: input.track, artist: input.artist, length: input.length });
      if (input.artist === 'Uploader' && input.track.startsWith('Artist - Song')) return null;
      if (input.artist === 'Artist' && input.track === 'Song') return [{ time: 2, text: 'Timed line' }];
      return null;
    }
  };
  const service = createLyricsService({
    syncLyricsManager: manager,
    totalTimeoutMs: 5000,
    logger: { warn() {} },
    fetchImpl: async () => response(404, {})
  });
  const result = await service.fetchLyrics({ artist: 'Uploader', title: 'Artist - Song Speed Up + Remix', durationMs: 145000 });
  assert.equal(result.synced, true);
  assert.ok(lengths.some(item => item.artist === 'Artist' && item.track === 'Song' && item.length === undefined));
});

test('title-only fallback finds an exact title after uploader-based lookups fail', async () => {
  const service = createLyricsService({
    disableSyncLyrics: true,
    totalTimeoutMs: 5000,
    logger: { warn() {} },
    fetchImpl: async url => {
      const target = new URL(String(url));
      if (target.pathname.endsWith('/search') && !target.searchParams.has('artist_name')) {
        return response(200, [{ trackName: 'губам', artistName: 'DJ ZUP RAlIi', duration: 190, syncedLyrics: '[00:02.00]Первая строка' }]);
      }
      return response(404, {});
    }
  });
  const result = await service.fetchLyrics({ artist: 'random-uploader', title: 'губам', durationMs: 190000 });
  assert.equal(result.synced, true);
  assert.equal(result.match.artist, 'DJ ZUP RAlIi');
  assert.ok(result.warnings.some(warning => warning.includes('DJ ZUP RAlIi')));
});

test('extracts Genius lyrics from nested div markup', () => {
  const html = '<div data-lyrics-container="true"><p>Первая &amp; важная</p><div>Вторая<br>строка</div></div>';
  assert.equal(extractGeniusLyrics(html), 'Первая & важная\nВторая\nстрока');
});


test('uses a plain-text fallback provider when no synchronized catalog entry exists', async () => {
  const service = createLyricsService({
    disableSyncLyrics: true,
    totalTimeoutMs: 6000,
    logger: { warn() {} },
    fetchImpl: async url => {
      const target = new URL(String(url));
      if (target.hostname === 'api.lyrics.ovh') {
        return response(200, { lyrics: 'Verse one\nVerse two\nVerse three' });
      }
      return response(404, {});
    }
  });
  const result = await service.fetchLyrics({ artist: 'Artist', title: 'Song' });
  assert.equal(result.source, 'lyrics.ovh');
  assert.equal(result.synced, false);
  assert.match(result.lyrics, /Verse two/);
});

test('returns a structured not-found result for invalid or missing lyrics', async () => {
  const service = createLyricsService({
    disableSyncLyrics: true,
    logger: { warn() {} },
    fetchImpl: async () => response(404, {})
  });
  assert.equal((await service.fetchLyrics({ artist: '', title: 'Song' })).error, 'invalid_track');
  const found = await service.fetchLyrics({ artist: 'Unknown', title: 'Unknown Song' });
  assert.equal(found.lyrics, null);
  assert.equal(found.synced, false);
  assert.equal(found.error, 'not_found');
});
