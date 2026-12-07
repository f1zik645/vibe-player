const { contextBridge, ipcRenderer } = require('electron');

// Keep preload self-contained: Electron loads preload.js before the renderer,
// so a missing sibling module must never prevent the entire bridge from loading.
function parseLRC(input, options = {}) {
    if (typeof input !== 'string' || !input.trim()) return [];
    const rawText = input.replace(/^\uFEFF/, '');
    const offsetMatch = rawText.match(/^\s*\[offset\s*:\s*([+-]?\d+)\s*\]/im);
    const declaredOffsetSeconds = offsetMatch ? Number(offsetMatch[1]) / 1000 : 0;
    const additionalOffset = Number.isFinite(Number(options?.offsetSeconds)) ? Number(options.offsetSeconds) : 0;
    const totalOffset = declaredOffsetSeconds + additionalOffset;
    const squareTimestamp = /\[(\d{1,3}):([0-5]?\d)(?:[.,](\d{1,3}))?\]/g;
    const inlineTimestamp = /<(\d{1,3}):([0-5]?\d)(?:[.,](\d{1,3}))?>/g;
    const output = [];
    let order = 0;
    for (const rawLine of rawText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || /^\[(?:ar|ti|al|by|re|ve|length|kana|au|id|la|tool|offset)\s*:/i.test(line)) continue;
        const square = [...line.matchAll(squareTimestamp)];
        const inline = [...line.matchAll(inlineTimestamp)];
        const stamps = square.length ? square : inline.slice(0, 1);
        if (!stamps.length) continue;
        const lyric = line.replace(squareTimestamp, '').replace(inlineTimestamp, '').replace(/\s+/g, ' ').trim();
        if (!lyric || /^\[[a-z]{1,12}\s*:/i.test(lyric)) continue;
        for (const stamp of stamps) {
            const fraction = stamp[3] ? Number(`0.${stamp[3]}`) : 0;
            const time = Number(stamp[1]) * 60 + Number(stamp[2]) + fraction + totalOffset;
            if (Number.isFinite(time) && time >= 0) output.push({ time, text: lyric, _order: order++ });
        }
    }
    output.sort((a, b) => a.time - b.time || a._order - b._order);
    return output.map(({ time, text }) => ({ time, text }));
}

contextBridge.exposeInMainWorld('vibeAPI', {
    searchSoundCloud: (query, type = 'tracks', offset = 0) => ipcRenderer.invoke('soundcloud-search', query, type, offset),
    searchAll: (query, type = 'tracks', offset = 0) => ipcRenderer.invoke('soundcloud-search', query, type, offset),
    getRecommendations: (userHistory, userLiked) => ipcRenderer.invoke('get-recommendations', userHistory, userLiked),
    getRecentlyPlayed: (userHistory, limit = 10) => ipcRenderer.invoke('get-recently-played', userHistory, limit),
      getArtistTracks: (artistName) => ipcRenderer.invoke('get-artist-tracks', artistName)  ,
    refreshTrends: () => ipcRenderer.invoke('refresh-trends'),
    getPlaylistTracks: (url) => ipcRenderer.invoke('soundcloud-get-playlist', url),
    fetchLyrics: (artist, title, duration, metadata) => ipcRenderer.invoke('fetch-lyrics', artist, title, duration, metadata),
    parseLrc: (text, options) => parseLRC(text, options),
    startKaraokeWallpaper: () => ipcRenderer.invoke('karaoke-wallpaper-start'),
    stopKaraokeWallpaper: () => ipcRenderer.invoke('karaoke-wallpaper-stop'),
    openKaraokeWallpaperPreview: () => ipcRenderer.invoke('karaoke-wallpaper-open-preview'),
    installKaraokeWallpaperDesktop: () => ipcRenderer.invoke('karaoke-wallpaper-install-desktop'),
    showKaraokeWallpaperProject: () => ipcRenderer.invoke('karaoke-wallpaper-show-project'),
    pickKaraokeWallpaperVisual: () => ipcRenderer.invoke('karaoke-wallpaper-pick-visual'),
    clearKaraokeWallpaperVisual: () => ipcRenderer.invoke('karaoke-wallpaper-clear-visual'),
    publishKaraokeWallpaperState: (state) => ipcRenderer.send('karaoke-wallpaper-state', state),
    copyKaraokeText: (text) => ipcRenderer.invoke('karaoke-wallpaper-copy', text),
    onHlsUrlDetected: (callback) => ipcRenderer.on('hls-url-detected', (_event, url) => callback(url)),
    applyVibe: (vibe) => ipcRenderer.invoke('apply-vibe', vibe),
    autoDetectVibe: () => ipcRenderer.invoke('auto-detect-vibe'),
    importPlaylistUrl: (url) => ipcRenderer.invoke('import-playlist-url', url),
    sharePlaylist: (data) => ipcRenderer.invoke('share-playlist', data),
    getSharedPlaylist: (code) => ipcRenderer.invoke('get-shared-playlist', code),
    getFallbackStream: (query, excludeUrl) => ipcRenderer.invoke('soundcloud-get-fallback-stream', query, excludeUrl),
    getFallbackPlaybackSource: (query, excludeUrl) => ipcRenderer.invoke('soundcloud-get-fallback-playback-source', query, excludeUrl),
    findSoundCloudOriginal: (artist, title) => ipcRenderer.invoke('soundcloud-search-original', artist, title),
    getChillPlaylist: () => ipcRenderer.invoke('get-chill-playlist'),
    getGameTracks: () => ipcRenderer.invoke('get-game-tracks'),
    updateDiscordPresence: (track) => ipcRenderer.invoke('update-discord-presence', track),
    onWindowVisibilityChange: (callback) => ipcRenderer.on('window-visibility-changed', (event, isVisible) => callback(isVisible)),

    // НОВАЯ СТРОКА ДЛЯ УПРАВЛЕНИЯ СКОРОСТЬЮ SOUNDCLOUD:
    setWidgetPlaybackRate: (rate) => ipcRenderer.invoke('set-widget-playback-rate', rate),

    // Постоянная БД
    dbSave: (data) => ipcRenderer.invoke('db-save', data),
    dbLoad: () => ipcRenderer.invoke('db-load'),
    createPasswordHash: (password) => ipcRenderer.invoke('auth-create-password-hash', password),
    verifyPassword: (username, password) => ipcRenderer.invoke('auth-verify-password', username, password),
    savePlaybackState: (state) => ipcRenderer.invoke('playback-state-save', state),

    // Глобальные Медиа-Клавиши
    onMediaKey: (callback) => ipcRenderer.on('global-media-key', (_e, action) => callback(action)),

    // Mini Player
    miniToggle: () => ipcRenderer.invoke('mini-player-toggle'),
    miniClose: () => ipcRenderer.invoke('mini-player-close'),
    miniSendState: (state) => ipcRenderer.send('mini-player-state', state),
    miniControl: (action, value) => ipcRenderer.send('mini-player-control', { action, value }),
    miniSetMouseEventsIgnored: (ignored) => ipcRenderer.send('mini-player-mouse-events', ignored),
    onMiniUpdate: (callback) => ipcRenderer.on('mini-player-update', (_e, data) => callback(data)),
    onMiniCommand: (callback) => ipcRenderer.on('mini-player-command', (_e, data) => callback(data)),

    // СИСТЕМА ОБНОВЛЕНИЙ
    checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
    downloadUpdate: () => ipcRenderer.invoke('download-update'),
    installUpdate: () => ipcRenderer.invoke('install-update'),
    onUpdateEvent: (callback) => ipcRenderer.on('update-event', (_e, data) => callback(data)),

    // Комнаты игры
    createGameRoom: (playerName) => ipcRenderer.invoke('create-game-room', playerName),
    joinGameRoom: (roomId, playerName) => ipcRenderer.invoke('join-game-room', roomId, playerName),
    updateGameStatus: (roomId, status, data) => ipcRenderer.invoke('update-game-status', roomId, status, data),
    updatePlayerScore: (roomId, playerName, score) => ipcRenderer.invoke('update-player-score', roomId, playerName, score),
    deleteGameRoom: (roomId) => ipcRenderer.invoke('delete-game-room', roomId),
    getGameRooms: () => ipcRenderer.invoke('get-game-rooms'),
    onRoomUpdated: (callback) => ipcRenderer.on('room-updated', (_e, data) => callback(data)),

    // Управление окном
    windowMinimize: () => ipcRenderer.send('window-minimize'),
    windowMaximize: () => ipcRenderer.send('window-maximize'),
    windowClose: () => ipcRenderer.send('window-close'),
    onWindowReady: (callback) => ipcRenderer.on('window-ready', callback),
    onWindowClosing: (callback) => ipcRenderer.on('window-closing', callback),
    onWindowResized: (callback) => ipcRenderer.on('window-resized', callback),
    onWindowMaximized: (callback) => ipcRenderer.on('window-maximized-status', (event, isMaximized) => callback(isMaximized)),
});
