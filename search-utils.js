'use strict';

function normalizeSearchText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

function getTrackTitle(track) {
    return normalizeSearchText(track?.searchTitle || track?.title || '');
}

function getTrackArtist(track) {
    return normalizeSearchText(
        track?.searchArtist ||
        track?.artist ||
        track?.author ||
        track?.publisher_metadata?.artist ||
        track?.metadata_artist ||
        track?.user?.username ||
        ''
    );
}

function fieldMatchScore(query, value) {
    if (!query || !value) return 0;
    if (query === value) return 100;
    if (value.includes(query)) return 94;
    if (query.includes(value)) return 76;

    const queryWords = [...new Set(query.split(' '))];
    const valueWords = new Set(value.split(' '));
    const matches = queryWords.filter(word => valueWords.has(word)).length;
    if (!matches) return 0;

    const recall = matches / queryWords.length;
    const precision = matches / valueWords.size;
    return (0.7 * recall + 0.3 * precision) * 100;
}

function scoreTrackRelevance(track, query) {
    const normalizedQuery = normalizeSearchText(query);
    if (!normalizedQuery) return 0;

    const title = getTrackTitle(track);
    const artist = getTrackArtist(track);
    const separator = /\s+[-–—]\s+/u;
    const splitMatch = String(query || '').trim().split(separator);
    let score;

    if (splitMatch.length === 2 && splitMatch[0].trim() && splitMatch[1].trim()) {
        const [first, second] = splitMatch.map(normalizeSearchText);
        const artistThenTitle = fieldMatchScore(second, title) * 0.62 + fieldMatchScore(first, artist) * 0.38;
        const titleThenArtist = fieldMatchScore(first, title) * 0.62 + fieldMatchScore(second, artist) * 0.38;
        score = Math.max(artistThenTitle, titleThenArtist);
    } else {
        const titleScore = fieldMatchScore(normalizedQuery, title);
        const artistScore = fieldMatchScore(normalizedQuery, artist);
        score = titleScore * 0.82 + artistScore * 0.18;
        if (titleScore === 0 && artistScore >= 90) score = Math.max(score, 54);
    }

    return Math.round(score * 100) / 100;
}

function rankSearchResults(results, query, minScore = 38) {
    return (Array.isArray(results) ? results : [])
        .map((track, index) => ({ track, index, score: scoreTrackRelevance(track, query) }))
        .filter(result => result.score >= minScore)
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .map(result => result.track);
}

function getSearchResultKey(track) {
    const title = getTrackTitle(track);
    const artist = getTrackArtist(track);
    return title && artist ? `${title} - ${artist}` : (title || artist);
}

module.exports = {
    normalizeSearchText,
    scoreTrackRelevance,
    rankSearchResults,
    getSearchResultKey
};
