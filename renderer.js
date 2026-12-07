function getSourceBadge(source) {
    if (source === 'spotify') return '<span class="source-badge spotify">SPOTIFY</span>';
    if (source === 'soundcloud') return '<span class="source-badge soundcloud">SOUNDCLOUD</span>';
    return '';
}

let DB = { users: {}, currentUser: null, settings: {} };
async function syncLoadDB() { try { if (window.vibeAPI?.dbLoad) { const l = await window.vibeAPI.dbLoad(); if (l) { DB.users = l.users || {}; DB.currentUser = l.currentUser || null; DB.settings = l.settings || {}; } } } catch (e) { console.error('DB Load Err:', e); } }
async function syncSaveDB() {
    try {
        if (!window.vibeAPI?.dbSave) return false;
        const saved = await window.vibeAPI.dbSave(DB);
        if (!saved) console.error('DB Save Err: приложение отклонило сохранение базы данных.');
        return Boolean(saved);
    } catch (error) {
        console.error('DB Save Err:', error);
        return false;
    }
}
let databaseSaveTimer = null;
let databaseSaveIdleCallback = null;
function scheduleDatabaseSave(delay = 180) {
    clearTimeout(databaseSaveTimer);
    if (databaseSaveIdleCallback !== null) {
        if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(databaseSaveIdleCallback);
        else clearTimeout(databaseSaveIdleCallback);
        databaseSaveIdleCallback = null;
    }
    databaseSaveTimer = setTimeout(() => {
        databaseSaveTimer = null;
        const save = () => {
            databaseSaveIdleCallback = null;
            void syncSaveDB();
        };
        databaseSaveIdleCallback = typeof window.requestIdleCallback === 'function'
            ? window.requestIdleCallback(save, { timeout: 900 })
            : setTimeout(save, 0);
    }, delay);
}

const $ = id => document.getElementById(id);
// Универсальная очистка названия трека
function cleanTrackTitle(title) {
    if (!title) return '';
    return String(title)
        .replace(/\s*\(.*?\)\s*/g, ' ')   // убираем (Official Video), (Remix) и т.д.
        .replace(/\s*\[.*?\]\s*/g, ' ')   // убираем [Lyrics], [HD] и т.д.
        .replace(/\b(official|video|audio|lyrics|hd|4k|remix|edit|mix|version|prod|by|ft|feat)\b/gi, '') // служебные слова
        .replace(/[^\p{L}\p{N}\s-]/gu, ' ') // оставляем буквы, цифры, пробелы и дефисы
        .replace(/\s+/g, ' ')
        .trim();
}

function isPlayableTrack(track) {
    return Boolean(track && typeof track === 'object' && typeof track.url === 'string' && track.url.trim());
}

function isSoundCloudTrackUrl(url) {
    try {
        const hostname = new URL(String(url || '')).hostname.toLowerCase();
        return hostname === 'soundcloud.com' || hostname.endsWith('.soundcloud.com');
    } catch {
        return false;
    }
}

// UI-звуки хранятся в ./sounds. Отсутствующие файлы молча пропускаются,
// поэтому плеер нормально работает и до того, как пользователь добавит звуковой пак.
const uiSoundFailed = new Set();
const uiSoundPool = new Map();
const UI_SOUND_POOL_SIZE = 4;

function createUiSoundPlayer(filename) {
    const src = new URL(`./sound/${filename}`, window.location.href).href;
    const audio = new Audio(src);
    audio.preload = 'auto';
    audio.addEventListener('error', () => {
        if (!uiSoundFailed.has(filename)) {
            uiSoundFailed.add(filename);
            console.info(`[UI sounds] Файл ./sound/${filename} ещё не добавлен — звук пропущен.`);
        }
    });
    return audio;
}

function playUiSound(filename, volume = 0.12) {
    if (uiSoundFailed.has(filename)) return;
    try {
        let pool = uiSoundPool.get(filename);
        if (!pool) {
            pool = {
                players: Array.from({ length: UI_SOUND_POOL_SIZE }, () => createUiSoundPlayer(filename)),
                index: 0
            };
            uiSoundPool.set(filename, pool);
        }
        const audio = pool.players[pool.index];
        pool.index = (pool.index + 1) % pool.players.length;
        audio.volume = Math.max(0, Math.min(1, volume));
        try { audio.currentTime = 0; } catch {}
        const result = audio.play();
        if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch { /* UI-звуки необязательны */ }
}

// Существующие игровые/системные звуки оставлены в старой папке ./sound.
function playSound(filename) {
    try {
        const audio = new Audio(`./sound/${filename}`);
        const targetVolume = 0.55; const fadeInDuration = 200; const fadeOutDuration = 450; const startedAt = performance.now(); let animationFrame;
        audio.volume = 0;
        const fadeVolume = () => {
            if (audio.ended) { audio.volume = 0; return; }
            const fadeIn = Math.min((performance.now() - startedAt) / fadeInDuration, 1);
            const remaining = Number.isFinite(audio.duration) ? (audio.duration - audio.currentTime) * 1000 : Infinity;
            const fadeOut = remaining < fadeOutDuration ? Math.max(remaining / fadeOutDuration, 0) : 1;
            audio.volume = targetVolume * Math.min(fadeIn, fadeOut);
            if (!audio.paused) animationFrame = requestAnimationFrame(fadeVolume);
        };
        audio.addEventListener('ended', () => cancelAnimationFrame(animationFrame), { once: true });
        audio.play().then(() => { animationFrame = requestAnimationFrame(fadeVolume); }).catch(e => console.warn('Не удалось воспроизвести звук:', e));
    } catch (e) { console.warn('Ошибка загрузки звука:', e); }
}

const authScreen = $('authScreen'), playerScreen = $('playerScreen');
const tabLoginBtn = $('tabLoginBtn'), tabRegisterBtn = $('tabRegisterBtn');
const loginForm = $('loginForm'), registerForm = $('registerForm');
const privacyFaqDialog = $('privacyFaqDialog');
const privacyFaqOpenBtn = $('privacyFaqOpenBtn'), privacyFaqCloseBtn = $('privacyFaqCloseBtn');
const loginUsername = $('loginUsername'), loginPassword = $('loginPassword');
const actionLoginBtn = $('actionLoginBtn'), actionRegBtn = $('actionRegBtn');
const regUsername = $('regUsername'), regPassword = $('regPassword'), authError = $('authError');
const displayUsername = $('displayUsername'), logoutBtn = $('logoutBtn');
const deleteAccountBtn = $('deleteAccountBtn');
const settingsLogoutBtn = $('settingsLogoutBtn');
const userProfileBtn = $('userProfileBtn'), avatarInput = $('avatarInput');
const userAvatarIcon = $('userAvatarIcon'), userAvatarImg = $('userAvatarImg'), userAvatarBox = $('userAvatarBox');
const navDashboardBtn = $('navDashboardBtn'), navSearchBtn = $('navSearchBtn'), navLikedBtn = $('navLikedBtn');
const navPlaylistsBtn = $('navPlaylistsBtn'), navSettingsBtn = $('navSettingsBtn');
const uiStyleSelect = $('uiStyleSelect');
const navStatsBtn = $('navStatsBtn'), navFriendsBtn = $('navFriendsBtn'), friendsBadge = $('friendsBadge');
const navAmbienceBtn = $('ambienceBtn');
const dashboardView = $('dashboardView'), tracksView = $('tracksView'), playlistsView = $('playlistsView');
const settingsView = $('settingsView'), lyricsView = $('lyricsView'), statsView = $('statsView'), friendsView = $('friendsView');
const ambienceView = $('ambienceView');
const dashGreeting = $('dashGreeting'), dashTimeHHMM = $('dashTimeHHMM'), dashTimeSS = $('dashTimeSS');
const dashDate = $('dashDate'), dashLikesCount = $('dashLikesCount'), dashHistoryCount = $('dashHistoryCount');
const dashArt = $('dashArt'), dashTitle = $('dashTitle'), dashAuthor = $('dashAuthor');
const dashVisBars = document.querySelectorAll('.np-b');
const topSearchPanel = $('topSearchPanel'), searchInput = $('searchInput'), searchBtn = $('searchBtn');
const searchTypeTracks = $('searchTypeTracks'), searchTypePlaylists = $('searchTypePlaylists');
const resultsList = $('resultsList'), tracksTitleText = $('tracksTitleText'), backToPlBtn = $('backToPlBtn');
const playlistsGrid = $('playlistsGrid'), createPlaylistBtn = $('createPlaylistBtn'), importPlaylistBtn = $('importPlaylistBtn');
const playlistModal = $('playlistModal'), plModalTitle = $('plModalTitle'), newPlaylistName = $('newPlaylistName');
const savePlaylistBtn = $('savePlaylistBtn'), closeModalBtn = $('closeModalBtn');
const uploadBgBtn = $('uploadBgBtn'), bgFileInput = $('bgFileInput'), bgGallery = $('bgGallery');
const bgLayer = $('bgLayer'), bgLayer2 = $('bgLayer2'), vignetteLayer = $('vignetteLayer'), dynamicBgToggle = $('dynamicBgToggle');
const bgBlur = $('bgBlur'), valBlur = $('valBlur'), bgSat = $('bgSat'), valSat = $('valSat'), bgVig = $('bgVig'), valVig = $('valVig');
const uploadMiniBgBtn = $('uploadMiniBgBtn'), miniBgFileInput = $('miniBgFileInput'), miniBgGallery = $('miniBgGallery');
const particleCount = $('particleCount'), particleCountVal = $('particleCountVal');
const particleSpeed = $('particleSpeed'), particleSpeedVal = $('particleSpeedVal');
const particlesContainer = $('particlesContainer'), particleFileInput = $('particleFileInput');
const nowPlayingText = $('nowPlayingText'), playPauseBtn = $('playPauseBtn');
const nowPlayingLikeBtn = $('nowPlayingLikeBtn');
const playerTrackThumb = $('playerTrackThumb');
const spotifyNowPlayingArtwork = $('spotifyNowPlayingArtwork');
const spotifyNowPlayingTitle = $('spotifyNowPlayingTitle');
const spotifyNowPlayingArtist = $('spotifyNowPlayingArtist');
const spotifyPanelLikeBtn = $('spotifyPanelLikeBtn');
const spotifyQueuePreview = $('spotifyQueuePreview');
const spotifyLibraryList = $('spotifyLibraryList');
const spotifyHomeRecentTracks = $('spotifyHomeRecentTracks');
const spotifyHomePlaylists = $('spotifyHomePlaylists');
const spotifyBackBtn = $('spotifyBackBtn'), spotifyForwardBtn = $('spotifyForwardBtn');
const playIconSVG = $('playIconSVG'), pauseIconSVG = $('pauseIconSVG');
const prevTrackBtn = $('prevTrackBtn'), nextTrackBtn = $('nextTrackBtn'), miniPlayerBtn = $('miniPlayerBtn');
const volumeRange = $('volumeRange'), iframeElement = $('sc-iframe');
const ambientBtn = $('ambientModeBtn'), playerContainer = document.querySelector('.player-bar');
const spatialToggle = $('spatialToggle'), contextMenu = $('contextMenu');
const currentTimeText = $('currentTimeText'), durationTimeText = $('durationTimeText'), seekbarRange = $('seekbarRange');
const shuffleBtn = $('shuffleBtn'), repeatBtn = $('repeatBtn'), repeatIcon = $('repeatIcon');
const lyricsBtn = $('lyricsBtn'), lyricsContent = $('lyricsContent'), visualizer = $('visualizer');
const actionOverlay = $('actionOverlay'), aoPlay = $('ao-play'), aoPause = $('ao-pause');
const statTotalTime = $('statTotalTime'), statTracksCount = $('statTracksCount'), statLikesCount = $('statLikesCount'), statFriendsCount = $('statFriendsCount');
const topArtistsList = $('topArtistsList'), topTracksList = $('topTracksList'), weekChart = $('weekChart');
const friendSearchInput = $('friendSearchInput'), friendSearchBtn = $('friendSearchBtn');
const friendSearchResults = $('friendSearchResults'), friendRequestsList = $('friendRequestsList');
const friendsList = $('friendsList'), requestsCount = $('requestsCount');
const profileModal = $('profileModal'), profileModalContent = $('profileModalContent');
const openEqBtn = $('openEqBtn'), openGameBtn = $('openGameBtn');
const eqModal = $('eqModal'), closeEqBtn = $('closeEqBtn'), eqToggle = $('eqToggle'), eqResetBtn = $('eqResetBtn');
const gameModal = $('gameModal'), closeGameBtn = $('closeGameBtn');
const gameModeSelect = $('gameModeSelect'), gamePlayArea = $('gamePlayArea'), gameResults = $('gameResults');
const gameRoomSelect = $('gameRoomSelect'), gameWaitingScreen = $('gameWaitingScreen');
const createRoomSection = $('createRoomSection'), joinRoomSection = $('joinRoomSection');
const roomCodeDisplay = $('roomCodeDisplay'), roomCodeInput = $('roomCodeInput');
const copyRoomCodeBtn = $('copyRoomCodeBtn');
const createRoomBtn = $('createRoomBtn'), joinRoomBtn = $('joinRoomBtn');
const connectToRoomBtn = $('connectToRoomBtn'), backToModeBtn = $('backToModeBtn');
const gameSoloBtn = $('gameSoloBtn'), gameOnlineBtn = $('gameOnlineBtn');
const player1ScoreBox = $('player1ScoreBox'), player2ScoreBox = $('player2ScoreBox');
const player1Label = $('player1Label'), player2Label = $('player2Label');
const player1Score = $('player1Score'), player2Score = $('player2Score'), gameRound = $('gameRound');
const gameLyricsBox = $('gameLyricsBox'), gameResult = $('gameResult');
const gameAnswerInput = $('gameAnswerInput'), gameSubmitBtn = $('gameSubmitBtn');
const gameReplayBtn = $('gameReplayBtn');
const gameSkipBtn = $('gameSkipBtn'), gameGiveUpBtn = $('gameGiveUpBtn'), playAgainBtn = $('playAgainBtn'), finalResults = $('finalResults');
const queueBtn = $('queueBtn');
const queueModal = $('queueModal');
const closeQueueBtn = $('closeQueueBtn');
const queueList = $('queueList');
const queueCurrentTrack = $('queueCurrentTrack');
const clearQueueBtn = $('clearQueueBtn');
let queueCloseTimeout = null;
const vibeAutoToggle = $('vibeAutoToggle');
const vibePresetsContainer = $('vibePresetsContainer');

// --- Глобальные переменные аудио и эффектов ---
const fallbackAudioPlayer = new Audio();
let widget = null, isPlaying = false, isUsingFallback = false, currentUser = null, currentTrack = null;
let originalQueue = [], currentQueue = [], currentTrackDurationMs = 0;
let searchTimeout = null, searchRequestId = 0, playbackRequestId = 0, currentView = 'dashboard', searchType = 'tracks', modalMode = 'create';
let spotifyViewHistory = ['dashboard'], spotifyViewHistoryIndex = 0;
// Mutable user intent survives asynchronous source loading; a late canplay/play
// promise must never override a pause click made during a fast track switch.
let playbackDesiredPlaying = false;
let playbackLoadInProgress = false;
let playbackLoadWatchdog = null;
let widgetErrorFallbackRequestId = -1;
let seekApplyRaf = 0;
let pendingSeekSeconds = null;
let spotifyIframeApiPromise = null;
let spotifyControllerPromise = null;
let spotifyEmbedController = null;
let spotifyEmbedActive = false;
let eqSaveTimer = null;
let eqCurveRaf = 0;
const wantsPlaybackRequest = requestId => requestId === playbackRequestId && playbackDesiredPlaying;
let dynamicBgEnabled = false, lastDynamicArt = null, dynamicBgSwapTimer = null, dynamicBgSwapToken = 0, isShuffle = false, repeatMode = 0, fallbackRetryTimeout = null;
let volumeSaveTimeout = null;
let isUsingHls = false;
let isAmbientMode = false, currentPlaybackVolume = 80, volumeTransitionId = null;
const AMBIENT_VOLUME = 8;
let scWidgetLoadPromise = null, lastPlaybackSaveAt = 0;
let isRestoredPausedTrack = false;
let boostTimer = null, isSuperBoost = false;
const BOOST_THRESHOLD_MS = 5000;

// Аудио-узлы и эффекты
let isSpatialAudio = false;
let isNormalizerEnabled = false;
let normalizerGainNode = null;
let normalizerAnalyser = null;
let normalizerTimeData = null;
let normalizerAnimFrame = null;

let backgroundAnalyser = null;
let backgroundFrequencyData = null;
let playbackBackgroundFrame = 0;
let spatialChain = null;
let audioSourceNode = null;
let spatialConnected = false;

// Настройки нормализации
const TARGET_RMS = 0.14;        // ориентир примерно -17 dBFS для короткого окна RMS
const MAX_GAIN = 2.0;            // не более +6 dB, чтобы меньше усиливать шум и клиппинг
const MIN_GAIN = 0.50;           // не более -6 dB
const NOISE_FLOOR = 0.002;       // не усиливать цифровую тишину
const NORMALIZER_ATTACK = 0.12;  // быстрее убираем излишек уровня
const NORMALIZER_RELEASE = 1.15; // медленно возвращаем усиление, чтобы не было «качелей»
let currentNormalizerGain = 1.0;

function startNormalizerLoop() {
    if (normalizerAnimFrame) cancelAnimationFrame(normalizerAnimFrame);
    let lastTime = performance.now() / 1000;

    const loop = () => {
        if (!isNormalizerEnabled || !normalizerAnalyser || !normalizerGainNode || !audioCtx || !normalizerTimeData) {
            normalizerAnimFrame = null;
            return;
        }

        const now = performance.now() / 1000;
        const dt = Math.max(0.001, Math.min(0.1, now - lastTime));
        lastTime = now;

        try {
            normalizerAnalyser.getFloatTimeDomainData(normalizerTimeData);
        } catch (error) {
            console.warn('[Normalizer] Не удалось считать уровень сигнала:', error);
            normalizerAnimFrame = requestAnimationFrame(loop);
            return;
        }

        let sumSquares = 0;
        for (let i = 0; i < normalizerTimeData.length; i++) {
            const sample = normalizerTimeData[i];
            sumSquares += sample * sample;
        }
        const rms = Math.sqrt(sumSquares / Math.max(1, normalizerTimeData.length));
        const desiredGain = rms <= NOISE_FLOOR
            ? 1.0
            : Math.max(MIN_GAIN, Math.min(MAX_GAIN, TARGET_RMS / rms));

        // Быстрее приглушаем громкие участки и медленнее усиливаем тихие.
        const timeConstant = desiredGain < currentNormalizerGain ? NORMALIZER_ATTACK : NORMALIZER_RELEASE;
        const smoothing = 1 - Math.exp(-dt / timeConstant);
        currentNormalizerGain += (desiredGain - currentNormalizerGain) * smoothing;

        if (audioCtx.state === 'running') {
            normalizerGainNode.gain.setTargetAtTime(currentNormalizerGain, audioCtx.currentTime, 0.025);
        }
        normalizerAnimFrame = requestAnimationFrame(loop);
    };

    normalizerAnimFrame = requestAnimationFrame(loop);
}

function resetNormalizerGain() {
    if (normalizerGainNode && audioCtx) {
        currentNormalizerGain = 1.0;
        normalizerGainNode.gain.cancelScheduledValues(audioCtx.currentTime);
        normalizerGainNode.gain.setTargetAtTime(1.0, audioCtx.currentTime, 0.08);
    }
}
const ICONS = {
    heart: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`,
    heartActive: `<svg viewBox="0 0 24 24" width="16" height="16" fill="#ec4899"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`,
    plus: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>`,
    cross: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>`,
    music: `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>`,
    playlist: `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z"/></svg>`,
    repeatOff: `<path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/>`,
    repeatOne: `<path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z"/>`
};

function escapeHtml(v) { return String(v ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m])); }
function forceSliderUpdate(el) { if (el) el.style.setProperty('--range-val', ((el.value - el.min) / (el.max - el.min) * 100) + '%'); }
function showActionOverlay(isPlayingState) {
    if (!actionOverlay || !aoPlay || !aoPause) return;
    aoPlay.style.display = isPlayingState ? 'block' : 'none'; aoPause.style.display = isPlayingState ? 'none' : 'block';
    actionOverlay.classList.remove('pop'); void actionOverlay.offsetWidth; actionOverlay.classList.add('pop');
    setTimeout(() => actionOverlay.classList.remove('pop'), 400);
}
function getGreeting() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return "Доброе утро"; if (h >= 12 && h < 18) return "Добрый день";
    if (h >= 18 && h < 23) return "Добрый вечер"; return "Доброй ночи";
}
function shuffleArray(array) { let c = array.length, r; while (c !== 0) { r = Math.floor(Math.random() * c); c--; [array[c], array[r]] = [array[r], array[c]]; } return array; }
function formatTime(seconds) { if (!isFinite(seconds) || seconds < 0) return '0:00'; return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60) < 10 ? '0' : ''}${Math.floor(seconds % 60)}`; }

const particleConfigs = {
    like: { symbols: ['❤️', '💕', '✨', '💗'], count: 8, className: 'like' },
    play: { symbols: ['🎵', '🎶', '♪', '♫', '✨'], count: 6, className: 'play' },
    pause: { symbols: ['⏸', '✨', '💫'], count: 5, className: 'play' },
    next: { symbols: ['➡️', '✨', '➤'], count: 6, className: 'next' },
    prev: { symbols: ['⏮', '⬅️', '✨', '💨'], count: 6, className: 'next' },
    shuffle: { symbols: ['🔀', '✨', '⭐', '💫'], count: 7, className: 'shuffle' },
    repeat: { symbols: ['🔁', '✨', '⭐', '💫'], count: 7, className: 'shuffle' },
    volume: { symbols: ['🔊', '🔉', '🎵', '✨'], count: 5, className: 'volume' },
    default: { symbols: ['✨', '⭐', '💫', '✦', '✧'], count: 6, className: 'play' }
};

function createParticles(element, type = 'default') {
    const config = particleConfigs[type] || particleConfigs.default;
    const rect = element.getBoundingClientRect();
    const container = document.createElement('div');
    container.className = 'particle-container';
    container.style.left = `${rect.left + rect.width / 2}px`;
    container.style.top = `${rect.top + rect.height / 2}px`;
    document.body.appendChild(container);
    for (let i = 0; i < config.count; i++) {
        const particle = document.createElement('span');
        const angle = (Math.PI * 2 * i) / config.count + (Math.random() - 0.5) * 0.5;
        const distance = 40 + Math.random() * 30;
        particle.className = `particle ${config.className}`;
        particle.textContent = config.symbols[Math.floor(Math.random() * config.symbols.length)];
        particle.style.fontSize = `${14 + Math.random() * 8}px`;
        particle.style.setProperty('--tx', `${Math.cos(angle) * distance}px`);
        particle.style.setProperty('--ty', `${Math.sin(angle) * distance}px`);
        container.appendChild(particle);
    }
    setTimeout(() => container.remove(), 1000);
}
// --- СИСТЕМА HLS-ПЛЕЕРА ---
const hlsAudioElement = new Audio();
hlsAudioElement.crossOrigin = 'anonymous';
let hlsInstance = null;
let hlsSourceNode = null;
let currentHlsUrl = null;

if (window.vibeAPI?.onHlsUrlDetected) {
    window.vibeAPI.onHlsUrlDetected((url) => {
        if (url === currentHlsUrl || (currentTrack && currentTrack.source !== 'soundcloud')) return;
        
        console.log('[HLS] Получен новый URL для трека:', url);
        currentHlsUrl = url;

        // Приглушаем виджет и ставим на паузу, чтобы он не мешал
        if (widget) {
            try { 
                widget.setVolume(0); // Полностью убираем звук
                widget.pause();      // Ставим на паузу
            } catch (e) {
                console.warn('[HLS] Не удалось приглушить виджет:', e);
            }
        }

        playHlsStream(url);
    });
}

let hlsLibraryLoadPromise = null;
function ensureHlsLibrary() {
    if (window.Hls && typeof window.Hls.isSupported === 'function') return Promise.resolve(window.Hls);
    if (hlsLibraryLoadPromise) return hlsLibraryLoadPromise;
    hlsLibraryLoadPromise = new Promise(resolve => {
        const script = document.createElement('script');
        let settled = false;
        const finish = value => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            resolve(value || window.Hls || null);
        };
        const timeout = setTimeout(() => finish(null), 12000);
        script.async = true;
        script.src = 'https://cdn.jsdelivr.net/npm/hls.js@latest';
        script.onload = () => finish(window.Hls || null);
        script.onerror = () => finish(null);
        document.head.appendChild(script);
    });
    return hlsLibraryLoadPromise;
}

async function playHlsStream(url, { requestId = playbackRequestId, startPosition, autoPlay = playbackDesiredPlaying } = {}) {
    if (requestId !== playbackRequestId) return false;
    const position = Number.isFinite(Number(startPosition))
        ? Math.max(0, Number(startPosition))
        : getPlaybackPositionSeconds();
    const shouldPlay = Boolean(autoPlay);
    if (widget) { try { widget.pause(); } catch (e) {} }
    fallbackAudioPlayer.pause();
    if (hlsAudioElement) hlsAudioElement.pause();
    isUsingHls = true;
    isUsingFallback = false;

    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') {
        try { await audioCtx.resume(); } catch(e) {}
    }
    if (requestId !== playbackRequestId) return false;
    if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }

    // HLS is fetched only when a track actually needs it, so a slow CDN no longer
    // blocks DOMContentLoaded or the initial Wavely screen.
    const HlsApi = await ensureHlsLibrary();
    if (requestId !== playbackRequestId) return false;
    if (!HlsApi || typeof HlsApi.isSupported !== 'function') {
        if (hlsAudioElement.canPlayType('application/vnd.apple.mpegurl')) {
            hlsAudioElement.src = url;
            hlsAudioElement.playbackRate = playbackSpeed;
            hlsAudioElement.load();
            hlsAudioElement.addEventListener('loadedmetadata', async function onNativeHlsMetadata() {
                hlsAudioElement.removeEventListener('loadedmetadata', onNativeHlsMetadata);
                if (!hlsSourceNode) {
                    initEqualizer();
                    hlsSourceNode = audioCtx.createMediaElementSource(hlsAudioElement);
                    if (masterInputNode) hlsSourceNode.connect(masterInputNode);
                    else hlsSourceNode.connect(audioCtx.destination);
                }
                applyCurrentVolume();
                if (position > 0) {
                    try { hlsAudioElement.currentTime = position; } catch {}
                }
                if (!shouldPlay) {
                    hlsAudioElement.pause(); isPlaying = false; updatePlayButtonIcon(false);
                } else {
                    try { await hlsAudioElement.play(); isPlaying = true; updatePlayButtonIcon(true); }
                    catch (error) { isPlaying = false; updatePlayButtonIcon(false); console.warn('[HLS] Native playback failed:', error?.message || error); }
                }
                updateDashboardNowPlaying();
            }, { once: true });
            return true;
        }
        isUsingHls = false;
        isPlaying = false;
        playbackDesiredPlaying = false;
        updatePlayButtonIcon(false);
        console.error('[HLS] HLS library could not be loaded and native HLS playback is unavailable.');
        return false;
    }
    if (!HlsApi.isSupported()) {
        isUsingHls = false;
        isPlaying = false;
        playbackDesiredPlaying = false;
        updatePlayButtonIcon(false);
        console.warn('[HLS] This runtime does not support HLS playback.');
        return false;
    }

    hlsAudioElement.addEventListener('error', () => {
        console.error('[HLS Audio Error]', hlsAudioElement.error);
    }, { once: true });

    if (HlsApi.isSupported()) {
        hlsInstance = new HlsApi();
        hlsInstance.loadSource(url);
        hlsInstance.attachMedia(hlsAudioElement);

        hlsInstance.on(HlsApi.Events.MANIFEST_PARSED, async () => {
            if (requestId !== playbackRequestId) return;
            if (!hlsSourceNode) {
                initEqualizer(); 
                hlsSourceNode = audioCtx.createMediaElementSource(hlsAudioElement);
                if (masterInputNode) {
                    hlsSourceNode.connect(masterInputNode);
                } else {
                    hlsSourceNode.connect(audioCtx.destination);
                }
            }
            
            applyCurrentVolume(); // <--- ДОБАВЛЕНО (чтобы применить громкость)
            hlsAudioElement.playbackRate = playbackSpeed; 
            
            if (position > 0) {
                try { hlsAudioElement.currentTime = position; } catch(e){}
            }

            if (!shouldPlay) {
                hlsAudioElement.pause();
                isPlaying = false;
                updatePlayButtonIcon(false);
                updateDashboardNowPlaying();
                sendMiniState({ playing: false });
                if (widget) { try { widget.pause(); } catch (e) {} }
            } else {
                if (audioCtx.state === 'suspended') {
                    try { await audioCtx.resume(); } catch (e) {}
                }
                hlsAudioElement.play().then(() => {
                    isPlaying = true;
                    updatePlayButtonIcon(true);
                    updateDashboardNowPlaying();
                    sendMiniState({ playing: true });
                }).catch(err => {
                    console.error('[HLS] Ошибка play (возможно, заблокировано браузером):', err);
                    isPlaying = false;
                    updatePlayButtonIcon(false);
                });
            }
        });
    }
    return true;
}

// --- СЛУШАТЕЛИ ДЛЯ HLS (Добавь их рядом с playHlsStream) ---
hlsAudioElement.addEventListener('timeupdate', () => {
    if (!isUsingHls || !hlsAudioElement.duration) return;
    const current = hlsAudioElement.currentTime;
    const duration = hlsAudioElement.duration;
    
    setPlaybackPositionSeconds(current); // Обновляем караоке
    if (currentTimeText) currentTimeText.innerText = formatTime(current);
    if (durationTimeText) durationTimeText.innerText = formatTime(duration);
    
    if (seekbarRange && Number.isFinite(duration)) {
        seekbarRange.value = (current / duration) * 100;
        forceSliderUpdate(seekbarRange);
    }
    sendMiniProgress();
});

hlsAudioElement.addEventListener('ended', () => {
    if (!isUsingHls || !hlsAudioElement.ended) return;
    isPlaying = false; playbackDesiredPlaying = false;
    updatePlayButtonIcon(false);
    playNextTrack(false);
});

hlsAudioElement.addEventListener('error', (e) => {
    if (!isUsingHls) return;
    console.error('[HLS Audio Error]', hlsAudioElement.error);
});
function createRipple(button, event) {
    const rect = button.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const ripple = document.createElement('span');
    ripple.className = 'btn-ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
    button.appendChild(ripple);
    setTimeout(() => ripple.remove(), 600);
}

function createConfetti(element) {
    const colors = ['#ff4757', '#ffa502', '#2ed573', '#1e90ff', '#a855f7'];
    const rect = element.getBoundingClientRect();
    const container = document.createElement('div');
    container.className = 'particle-container';
    container.style.left = `${rect.left + rect.width / 2}px`;
    container.style.top = `${rect.top + rect.height / 2}px`;
    document.body.appendChild(container);
    for (let i = 0; i < 20; i++) {
        const particle = document.createElement('span');
        const angle = Math.random() * Math.PI * 2;
        const velocity = 50 + Math.random() * 100;
        particle.className = 'particle confetti';
        particle.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
        particle.style.borderRadius = Math.random() > 0.5 ? '50%' : '0';
        particle.style.setProperty('--tx', `${Math.cos(angle) * velocity}px`);
        particle.style.setProperty('--ty', `${Math.sin(angle) * velocity - 50}px`);
        container.appendChild(particle);
    }
    setTimeout(() => container.remove(), 1100);
}

document.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const control = event.target.closest('.like-btn, #shuffleBtn, #prevTrackBtn, #playPauseBtn, #nextTrackBtn, #repeatBtn, #volumeRange');
    if (!control) return;
    let type = 'default';
    if (control.matches('.like-btn')) type = 'like';
    else if (control.id === 'shuffleBtn') type = 'shuffle';
    else if (control.id === 'prevTrackBtn') type = 'prev';
    else if (control.id === 'playPauseBtn') type = isPlaying ? 'pause' : 'play';
    else if (control.id === 'nextTrackBtn') type = 'next';
    else if (control.id === 'repeatBtn') type = 'repeat';
    else if (control.id === 'volumeRange') type = 'volume';
    createParticles(control, type);
    if (control instanceof HTMLButtonElement) {
        createRipple(control, event);
        control.classList.add('glow-effect');
        setTimeout(() => control.classList.remove('glow-effect'), 500);
    }
});

const albumCoverPanel = $('albumCoverPanel');
const albumCoverContainer = $('albumCoverContainer');
const albumCover3d = $('albumCover3d');
const albumArtwork = $('albumArtwork');
const albumCoverReflection = $('albumCoverReflection');
const dashboardMainLayout = document.querySelector('.dashboard-main-layout');

function updateAlbumCover(track) {
    if (!albumCoverPanel || !track) return;
    albumCoverPanel.style.display = 'flex';
    dashboardMainLayout?.classList.add('has-album-cover');
    if (albumArtwork) {
        if (track.artwork) {
            albumArtwork.src = track.artwork;
            albumArtwork.alt = track.title ? `Обложка: ${track.title}` : 'Обложка трека';
            albumArtwork.style.visibility = 'visible';
            if (albumCoverReflection) albumCoverReflection.style.backgroundImage = `url("${track.artwork.replace(/["\\]/g, '\\$&')}")`;
        } else {
            albumArtwork.removeAttribute('src');
            albumArtwork.alt = '';
            albumArtwork.style.visibility = 'hidden';
            if (albumCoverReflection) albumCoverReflection.style.backgroundImage = 'none';
        }
    }
}

function updateAlbumCoverState(playing) {
    albumCover3d?.classList.toggle('playing', playing);
    updatePlaybackBackground(playing);
}

function updatePlaybackBackground(playing) {
    const background = $('dynamicBackground');
    if (!background) return;
    background.classList.toggle('is-playing', playing);
    if (!playing) {
        if (playbackBackgroundFrame) cancelAnimationFrame(playbackBackgroundFrame);
        playbackBackgroundFrame = 0;
        background.classList.remove('bass-pulse');
        background.querySelectorAll('.bg-particle').forEach(particle => { particle.style.scale = ''; particle.style.opacity = ''; });
        const gradient = $('bgGradientOverlay');
        if (gradient) gradient.style.scale = '';
        background.style.removeProperty('--bass-gradient-opacity');
        return;
    }
    if (!backgroundAnalyser || !backgroundFrequencyData || playbackBackgroundFrame) return;
    const animateBass = () => {
        playbackBackgroundFrame = 0;
        if (!isPlaying || !backgroundAnalyser || !backgroundFrequencyData) return;
        backgroundAnalyser.getByteFrequencyData(backgroundFrequencyData);
        const bassAverage = backgroundFrequencyData.slice(0, 10).reduce((sum, value) => sum + value, 0) / 10;
        const intensity = Math.max(0, Math.min(1, (bassAverage - 90) / 165));
        background.classList.toggle('bass-pulse', intensity > 0);
        background.querySelectorAll('.bg-particle').forEach(particle => { particle.style.scale = String(1 + intensity * 0.4); particle.style.opacity = String(0.3 + intensity * 0.4); });
        const gradient = $('bgGradientOverlay');
        if (gradient) gradient.style.scale = String(1 + intensity * 0.08);
        background.style.setProperty('--bass-gradient-opacity', String(0.5 + intensity * 0.35));
        playbackBackgroundFrame = requestAnimationFrame(animateBass);
    };
    playbackBackgroundFrame = requestAnimationFrame(animateBass);
}

if (albumCoverContainer && albumCover3d) {
    let coverRect = null;
    let coverRafId = null;
    let mouseX = 0, mouseY = 0;

    albumCoverContainer.addEventListener('mouseenter', () => {
        coverRect = albumCoverContainer.getBoundingClientRect(); // Читаем размер 1 раз
    });

    albumCoverContainer.addEventListener('mousemove', event => {
        if (!coverRect) return;
        mouseX = event.clientX;
        mouseY = event.clientY;
        
        if (coverRafId) return; // Защита от слишком частых вызовов
        
        coverRafId = requestAnimationFrame(() => {
            const percentX = (mouseX - coverRect.left - coverRect.width / 2) / (coverRect.width / 2);
            const percentY = (mouseY - coverRect.top - coverRect.height / 2) / (coverRect.height / 2);
            albumCover3d.style.transform = `perspective(1000px) rotateX(${-percentY * 15}deg) rotateY(${percentX * 15}deg) scale3d(1.02,1.02,1.02)`;
            if (albumCoverReflection) albumCoverReflection.style.transform = `translateX(-50%) scaleY(-1) translateX(${-percentX * 10}px) translateY(${-percentY * 10}px)`;
            coverRafId = null;
        });
    });

    albumCoverContainer.addEventListener('mouseleave', () => {
        coverRect = null;
        if (coverRafId) { cancelAnimationFrame(coverRafId); coverRafId = null; }
        albumCover3d.style.transform = 'perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1,1,1)';
        if (albumCoverReflection) albumCoverReflection.style.transform = 'translateX(-50%) scaleY(-1)';
    });
}

document.addEventListener('mousedown', function(e) {
    const target = e.target;
    if (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA' || target.closest('.switch')) return;
    const ripple = document.createElement('div');
    ripple.className = 'ripple';
    // Центрируем через transform: translate(-50%, -50%) в CSS — тогда scale идёт от центра.
    ripple.style.left = `${e.clientX}px`;
    ripple.style.top  = `${e.clientY}px`;
    ripple.style.width = '36px';
    ripple.style.height = '36px';
    document.body.appendChild(ripple);
    setTimeout(() => { if (ripple.parentNode) ripple.remove(); }, 540);
});

function updateClock() {
    const now = new Date();
    if (dashTimeHHMM) dashTimeHHMM.innerText = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    if (dashTimeSS) dashTimeSS.innerText = String(now.getSeconds()).padStart(2, '0');
    if (dashDate) dashDate.innerText = now.toLocaleDateString('ru-RU', { weekday: 'long', month: 'long', day: 'numeric' });
}
setInterval(updateClock, 1000);

function updateDashboardStats() {
    if (!currentUser || !DB.users[currentUser]) return;
    const u = DB.users[currentUser];
    if (dashLikesCount) dashLikesCount.innerText = u.liked ? u.liked.length : 0;
    if (dashHistoryCount) dashHistoryCount.innerText = `В истории: ${u.history ? u.history.length : 0}`;
    if (dashGreeting) dashGreeting.innerText = `Добро пожаловать в Wavely, ${currentUser}!`;
    renderSpotifyHomeCollections();
    renderSpotifyLibrary();
}

function updateSpotifyNowPlayingPanel() {
    const track = currentTrack;
    renderSpotifyArtwork(spotifyNowPlayingArtwork, track?.artwork);
    renderSpotifyArtwork(playerTrackThumb, track?.artwork);
    if (spotifyNowPlayingTitle) spotifyNowPlayingTitle.textContent = track?.title || 'Выбери музыку';
    if (spotifyNowPlayingArtist) spotifyNowPlayingArtist.textContent = track?.author || 'Трек появится здесь';
    if (spotifyPanelLikeBtn) {
        const liked = Boolean(track?.url && isLiked(track.url));
        spotifyPanelLikeBtn.disabled = !track?.url;
        spotifyPanelLikeBtn.classList.toggle('liked', liked);
        spotifyPanelLikeBtn.title = liked ? 'Убрать из любимых' : 'Добавить в любимые';
        spotifyPanelLikeBtn.setAttribute('aria-label', spotifyPanelLikeBtn.title);
    }
    renderSpotifyQueuePreview();
}

function renderSpotifyQueuePreview() {
    if (!spotifyQueuePreview) return;
    const queueSignature = `${currentTrack?.url || ''}:${currentQueue.map(track => track.url).join('|')}`;
    if (spotifyQueuePreview.dataset.queueSignature === queueSignature && spotifyQueuePreview.childElementCount) return;
    spotifyQueuePreview.dataset.queueSignature = queueSignature;
    spotifyQueuePreview.replaceChildren();
    const currentIndex = currentQueue.findIndex(track => track.url === currentTrack?.url);
    const nextTracks = currentIndex >= 0
        ? currentQueue.slice(currentIndex + 1, currentIndex + 4)
        : currentQueue.filter(track => track.url !== currentTrack?.url).slice(0, 3);
    if (!nextTracks.length) {
        const empty = document.createElement('div');
        empty.className = 'spotify-queue-empty';
        empty.textContent = 'Очередь пуста';
        spotifyQueuePreview.appendChild(empty);
        return;
    }
    nextTracks.forEach(track => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'spotify-queue-item';
        const art = document.createElement('span');
        art.className = 'spotify-queue-art';
        renderSpotifyArtwork(art, track.artwork);
        const info = document.createElement('span');
        info.className = 'spotify-queue-info';
        const title = document.createElement('span');
        title.className = 'spotify-queue-title';
        title.textContent = track.title || 'Без названия';
        const author = document.createElement('span');
        author.className = 'spotify-queue-author';
        author.textContent = track.author || 'Неизвестный исполнитель';
        info.append(title, author);
        item.append(art, info);
        item.addEventListener('click', () => {
            setPlaybackQueue(currentQueue, track);
            void playTrack(track);
        });
        spotifyQueuePreview.appendChild(item);
    });
}

function renderSpotifyArtwork(container, artwork, fallbackIcon = ICONS.music) {
    if (!container) return;
    const artworkUrl = typeof artwork === 'string' ? artwork.trim() : '';
    if (container.dataset.spotifyArtwork === artworkUrl && container.childElementCount) return;
    container.dataset.spotifyArtwork = artworkUrl;
    container.replaceChildren();
    if (artworkUrl) {
        const image = document.createElement('img');
        image.src = artworkUrl;
        image.alt = '';
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        image.addEventListener('error', () => {
            const fallback = document.createElement('span');
            fallback.className = 'spotify-artwork-fallback';
            fallback.innerHTML = fallbackIcon;
            container.replaceChildren(fallback);
        }, { once: true });
        container.appendChild(image);
        return;
    }
    const fallback = document.createElement('span');
    fallback.className = 'spotify-artwork-fallback';
    fallback.innerHTML = fallbackIcon;
    container.appendChild(fallback);
}

function createSpotifyTrackCard(track, queue) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'spotify-home-track-card';
    card.title = `${track.title || 'Без названия'} — ${track.author || 'Неизвестный исполнитель'}`;
    const art = document.createElement('span');
    art.className = 'spotify-home-track-art';
    renderSpotifyArtwork(art, track.artwork);
    const title = document.createElement('span');
    title.className = 'spotify-home-track-title';
    title.textContent = track.title || 'Без названия';
    const author = document.createElement('span');
    author.className = 'spotify-home-track-author';
    author.textContent = track.author || 'Неизвестный исполнитель';
    card.append(art, title, author);
    card.addEventListener('click', () => {
        setPlaybackQueue(queue, track);
        void playTrack(track);
    });
    return card;
}

function renderSpotifyHomeCollections() {
    const user = currentUser && DB.users[currentUser];
    if (spotifyHomeRecentTracks) {
        spotifyHomeRecentTracks.replaceChildren();
        const seenTracks = new Set();
        const recentTracks = (user?.history || []).filter(track => {
            if (!isPlayableTrack(track) || seenTracks.has(track.url)) return false;
            seenTracks.add(track.url);
            return true;
        }).slice(0, 8);
        if (recentTracks.length) {
            recentTracks.forEach(track => spotifyHomeRecentTracks.appendChild(createSpotifyTrackCard(track, recentTracks)));
        } else {
            const empty = document.createElement('div');
            empty.className = 'spotify-home-empty';
            empty.textContent = 'Здесь появятся треки, которые ты слушал';
            spotifyHomeRecentTracks.appendChild(empty);
        }
    }
    if (spotifyHomePlaylists) {
        spotifyHomePlaylists.replaceChildren();
        const playlists = getUserPlaylists().slice(0, 8);
        if (playlists.length) {
            playlists.forEach(playlist => {
                const card = document.createElement('button');
                card.type = 'button';
                card.className = 'spotify-home-track-card spotify-home-playlist-card';
                card.title = playlist.name || 'Плейлист';
                const art = document.createElement('span');
                art.className = 'spotify-home-track-art';
                renderSpotifyArtwork(art, playlist.tracks?.[0]?.artwork, ICONS.playlist);
                const title = document.createElement('span');
                title.className = 'spotify-home-track-title';
                title.textContent = playlist.name || 'Без названия';
                const subtitle = document.createElement('span');
                subtitle.className = 'spotify-home-track-author';
                subtitle.textContent = `${playlist.tracks?.length || 0} треков`;
                card.append(art, title, subtitle);
                card.addEventListener('click', () => {
                    switchView('playlists');
                    openMyPlaylistDetail(playlist);
                });
                spotifyHomePlaylists.appendChild(card);
            });
        } else {
            const empty = document.createElement('div');
            empty.className = 'spotify-home-empty';
            empty.textContent = 'Создай плейлист — он появится здесь';
            spotifyHomePlaylists.appendChild(empty);
        }
    }
}

function renderSpotifyLibrary() {
    if (!spotifyLibraryList) return;
    spotifyLibraryList.replaceChildren();
    const playlists = getUserPlaylists();
    if (!playlists.length) {
        const empty = document.createElement('div');
        empty.className = 'spotify-library-empty';
        empty.textContent = 'Создай первый плейлист';
        spotifyLibraryList.appendChild(empty);
        return;
    }
    playlists.forEach(playlist => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'spotify-library-item';
        item.title = playlist.name || 'Плейлист';
        const art = document.createElement('span');
        art.className = 'spotify-library-art';
        renderSpotifyArtwork(art, playlist.tracks?.[0]?.artwork, ICONS.playlist);
        const info = document.createElement('span');
        info.className = 'spotify-library-info';
        const title = document.createElement('span');
        title.className = 'spotify-library-title';
        title.textContent = playlist.name || 'Без названия';
        const detail = document.createElement('span');
        detail.className = 'spotify-library-detail';
        detail.textContent = `Плейлист · ${playlist.tracks?.length || 0} треков`;
        info.append(title, detail);
        item.append(art, info);
        item.addEventListener('click', () => {
            switchView('playlists');
            openMyPlaylistDetail(playlist);
        });
        spotifyLibraryList.appendChild(item);
    });
}

async function loadRecentlyPlayed() {
    if (!currentUser || !DB.users[currentUser]) return;
    const user = DB.users[currentUser];
    const recentlyPlayedContainer = document.getElementById('recentlyPlayedContainer');
    if (recentlyPlayedContainer && user.history?.length > 0) {
        try {
            const recentTracks = (await window.vibeAPI.getRecentlyPlayed(user.history, 10)).filter(isPlayableTrack);
            recentlyPlayedContainer.innerHTML = '';
            if (recentTracks.length === 0) {
                recentlyPlayedContainer.innerHTML = '<div style="color: var(--text-muted); font-size: 14px;">Нет недавно прослушанных треков</div>';
            } else {
                recentTracks.forEach(track => {
                    const card = document.createElement('div');
                    card.className = 'track-card';
                    card.style.width = '120px';
                    card.style.flex = '0 0 120px';
                    const art = track.artwork ? `<img class="track-card-art" src="${escapeHtml(track.artwork)}" referrerpolicy="no-referrer" loading="lazy">` : `<div class="track-card-art-box" style="display:flex;align-items:center;justify-content:center;">${ICONS.music}</div>`;
                    const heartSvg = isLiked(track.url) ? ICONS.heartActive : ICONS.heart;
                    const qualityBadge = track.isPreview ? `<span style="background:rgba(255,165,0,0.2);color:#ffa500;padding:2px 8px;border-radius:4px;font-size:10px;margin-left:8px;">PREVIEW</span>` : (track.source === 'soundcloud' || track.source === 'saavn') ? `<span style="background:rgba(168,85,247,0.2);color:#a855f7;padding:2px 8px;border-radius:4px;font-size:10px;margin-left:8px;">FULL</span>` : '';
                    card.innerHTML = `<div class="track-card-art-box">${art}<div class="track-card-overlay"><button class="action-btn add-btn" title="Добавить в плейлист" aria-label="Добавить в плейлист">${ICONS.plus}</button><button class="action-btn like-btn ${isLiked(track.url) ? 'liked' : ''}" title="Нравится" aria-label="Добавить в любимые">${heartSvg}</button></div></div><div class="track-card-title">${escapeHtml(track.title)}${qualityBadge}</div><div class="track-card-author">${escapeHtml(track.author)}</div>`;
                    card._trackData = track;
                    if (track.isPreview) card.appendChild(createFindFullVersionButton(track, { format: 'card' }, card, recentlyPlayedContainer));
                    card.querySelector('.like-btn').addEventListener('click', event => { event.stopPropagation(); toggleLike(track, event.currentTarget, true); });
                    card.querySelector('.add-btn').addEventListener('click', event => { event.stopPropagation(); showAddToPlaylistMenu(event, track); });
                    card.addEventListener('click', () => { setPlaybackQueue(recentTracks, track); playTrack(track); });
                    recentlyPlayedContainer.appendChild(card);
                });
            }
        } catch (e) {
            recentlyPlayedContainer.innerHTML = '<div style="color: var(--text-muted); font-size: 14px;">Ошибка загрузки</div>';
        }
    } else if (recentlyPlayedContainer) {
        recentlyPlayedContainer.innerHTML = '<div style="color: var(--text-muted); font-size: 14px;">Начни слушать музыку!</div>';
    }
}

function updateDashboardNowPlaying() {
    updateSpotifyNowPlayingPanel();
    if (!dashArt) return;
    if (currentTrack) {
        dashArt.innerHTML = currentTrack.artwork ? `<img src="${escapeHtml(currentTrack.artwork)}">` : `<svg viewBox="0 0 24 24" fill="white"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>`;
        if (dashTitle) dashTitle.innerText = currentTrack.title || 'Без названия';
        if (dashAuthor) dashAuthor.innerText = currentTrack.author || '';
    }
    dashVisBars.forEach(b => {
        if (isPlaying) { b.style.animation = 'dance 1s ease-in-out infinite alternate'; b.style.opacity = '1'; }
        else { b.style.animation = 'none'; b.style.height = '4px'; b.style.opacity = '0.4'; }
    });
}

function animateDashboard() {
    const cards = [...document.querySelectorAll('.bento-card')];
    if (cards.every(card => card.classList.contains('visible'))) return;
    cards.forEach((card, index) => {
        if (!card.classList.contains('visible')) setTimeout(() => card.classList.add('visible'), 100 + index * 100);
    });
}

function setPlaybackQueue(tracks, selectedTrack) {
    if (!isPlayableTrack(selectedTrack)) return;
    const seen = new Set();
    originalQueue = (Array.isArray(tracks) ? tracks : []).filter(track => {
        if (!isPlayableTrack(track) || seen.has(track.url)) return false;
        seen.add(track.url);
        return true;
    });
    if (!originalQueue.some(track => track.url === selectedTrack.url)) originalQueue.push(selectedTrack);
    const remainingTracks = originalQueue.filter(track => track.url !== selectedTrack.url);
    currentQueue = isShuffle ? [selectedTrack, ...shuffleArray([...remainingTracks])] : [...originalQueue];
    renderSpotifyQueuePreview();
}

if (shuffleBtn) shuffleBtn.addEventListener('click', () => {
    isShuffle = !isShuffle;
    if (isShuffle) { shuffleBtn.classList.add('active'); if (originalQueue.length > 0) { const f = originalQueue.filter(t => t.url !== currentTrack?.url); currentQueue = currentTrack ? [currentTrack, ...shuffleArray(f)] : shuffleArray([...originalQueue]); } }
    else { shuffleBtn.classList.remove('active'); currentQueue = [...originalQueue]; }
    void persistPlaybackState(true);
});

if (repeatBtn) repeatBtn.addEventListener('click', () => {
    repeatMode = (repeatMode + 1) % 3;
    if (repeatMode === 0) { repeatBtn.classList.remove('active'); repeatIcon.innerHTML = ICONS.repeatOff; }
    else if (repeatMode === 1) { repeatBtn.classList.add('active'); repeatIcon.innerHTML = ICONS.repeatOff; }
    else { repeatBtn.classList.add('active'); repeatIcon.innerHTML = ICONS.repeatOne; }
    void persistPlaybackState(true);
});

function playNextTrack(userInitiated = true) {
    if (!currentQueue.length) return;
    if (!currentTrack) { playTrack(currentQueue[0]); return; }

    const idx = currentQueue.findIndex(t => t.url === currentTrack.url);
    
    if (idx !== -1) {
        if (idx + 1 < currentQueue.length) {
            // Играем следующий трек
            playTrack(currentQueue[idx + 1]);
        } else {
            // Мы дошли до конца очереди (последний трек)
            if (userInitiated) {
                // Если пользователь САМ нажал Next на последнем треке — начинаем сначала (или шаффлим)
                if (isShuffle && originalQueue.length > 1) {
                    currentQueue = shuffleArray([...originalQueue]);
                }
                playTrack(currentQueue[0]);
            } else if (repeatMode === 1) {
                // Автоматический переход в конце, включен повтор всего плейлиста
                playTrack(currentQueue[0]);
            } else if (repeatMode === 2) {
                // Автоматический переход, включен повтор ОДНОГО трека
                playTrack(currentTrack);
            } else {
                // Автоматический переход, повтор ВЫКЛЮЧЕН — останавливаемся
                isPlaying = false;
                playbackDesiredPlaying = false;
                playbackLoadInProgress = false;
                updatePlayButtonIcon(false);
                updateDashboardNowPlaying();
                
                if (seekbarRange) { seekbarRange.value = 0; forceSliderUpdate(seekbarRange); }
                if (currentTimeText) currentTimeText.innerText = '0:00';
                
                if (isUsingFallback) { 
                    fallbackAudioPlayer.pause(); 
                    fallbackAudioPlayer.currentTime = 0; 
                } else if (widget) { 
                    try { widget.pause(); } catch {} 
                }
                
                sendMiniState({ playing: false, progress: 0, current: 0 });
                persistPlaybackState(true, 0); 
                window.vibeAPI.updateDiscordPresence(null).catch(()=>{});
            }
        }
    } else {
        // Если трек не найден в очереди (сбой синхронизации)
        playTrack(currentQueue[0]);
    }
}
function updateNowPlayingLikeBtn() {
    if (!nowPlayingLikeBtn) {
        updateSpotifyNowPlayingPanel();
        return;
    }
    if (!currentTrack || !currentTrack.url) {
        nowPlayingLikeBtn.style.display = 'none';
        updateSpotifyNowPlayingPanel();
        return;
    }
    nowPlayingLikeBtn.style.display = 'flex';
    nowPlayingLikeBtn.classList.toggle('liked', isLiked(currentTrack.url));
    nowPlayingLikeBtn.title = isLiked(currentTrack.url) ? 'Убрать из любимых' : 'Добавить в любимые';
    updateSpotifyNowPlayingPanel();
}

if (nowPlayingLikeBtn) {
    nowPlayingLikeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!currentTrack) return;
        toggleLike(currentTrack, nowPlayingLikeBtn, true);
        updateNowPlayingLikeBtn();
    });
}
function playPrevTrack() {
    if (!currentQueue.length || !currentTrack) return;
    let ms = isUsingFallback ? fallbackAudioPlayer.currentTime * 1000 : (Number(seekbarRange.value)/100) * currentTrackDurationMs;
    if (ms > 3000) { if (isUsingFallback) fallbackAudioPlayer.currentTime = 0; else if (widget) widget.seekTo(0); return; }
    const idx = currentQueue.findIndex(t => t.url === currentTrack.url);
    if (idx > 0) playTrack(currentQueue[idx - 1]); else if (repeatMode === 1) playTrack(currentQueue[currentQueue.length - 1]);
}

if (nextTrackBtn) nextTrackBtn.addEventListener('click', () => playNextTrack(true));
if (prevTrackBtn) prevTrackBtn.addEventListener('click', () => playPrevTrack());

let visBars = [], engineLoopId = null, engineLoopIsTimeout = false, lastKnownPositionSec = 0, lastKnownPositionTime = performance.now();
let currentLyricsData = [], currentLyricElements = [], currentLyricWordElements = [], lastActiveLyricIndex = -1, lyricsRequestId = 0;
let currentPlainLyricsText = '';
let lastActiveWordLineIndex = -1, lastActiveWordIndex = -1;
let karaokeLayout = 'image-left';
let karaokeMotionMode = 'word';
let karaokeBackgroundColor = '#080910';
let karaokePadding = 64;
let karaokeSyncDelayMs = 90;
let karaokeVisualOffsetX = 0;
let karaokeVisualOffsetY = 0;
let karaokePositioningEnabled = false;
let karaokeVisualDrag = null;
let karaokeCustomVisualUrl = '';
let karaokeWallpaperVisualUrl = '';
let karaokeAppliedVisualUrl = '';
let wallpaperBridgeActive = false;
let wallpaperDesktopActive = false;
let wallpaperPublisherTimer = null;
let wallpaperStateUrl = '';
let wallpaperHtmlPath = '';
let lastWallpaperPublishAt = 0;
let wallpaperLyricsDirty = true;
let lyricsManualScrollUntil = 0;
let lyricsAutoScrollRaf = 0;
let lyricsScrollTarget = 0;
const karaokeUtils = window.WavelyVisualUtils || {
    contrastPalette: () => ({ ink: '#f8f9ff', muted: 'rgba(248,249,255,.42)', accent: '#b9c6ff', shadow: 'rgba(0,0,0,.28)' }),
    correctedLyricsTime: (position, delay = 90) => Math.max(0, (Number(position) || 0) - Math.max(0, Number(delay) || 0) / 1000),
    clampImageOffset: (offset) => Math.max(-100, Math.min(100, Number(offset) || 0))
};
if (lyricsContent) {
    // Не перетягиваем прокрутку на активную строку, пока пользователь сам читает текст.
    const pauseAutoFollow = () => {
        lyricsManualScrollUntil = performance.now() + 2200;
        if (lyricsAutoScrollRaf) cancelAnimationFrame(lyricsAutoScrollRaf);
        lyricsAutoScrollRaf = 0;
    };
    lyricsContent.addEventListener('wheel', pauseAutoFollow, { passive: true });
    lyricsContent.addEventListener('touchstart', pauseAutoFollow, { passive: true });
    lyricsContent.addEventListener('pointerdown', pauseAutoFollow, { passive: true });
}
let ignoreWidgetProgressUntil = 0;
let ignoreWidgetFinishUntil = 0;

function getPlaybackPositionSeconds() {
    // HTMLMediaElement.currentTime — источник истины для локального и HLS-аудио.
    if (isUsingHls) return Number(hlsAudioElement.currentTime) || 0;
    if (isUsingFallback) return Number(fallbackAudioPlayer.currentTime) || 0;

    // У SoundCloud Widget события PLAY_PROGRESS приходят дискретно. Интерполируем
    // между ними, учитывая скорость, но не продолжаем время после паузы.
    if (isPlaying) {
        const rate = Number.isFinite(Number(playbackSpeed)) && Number(playbackSpeed) > 0
            ? Number(playbackSpeed)
            : 1;
        const elapsed = Math.max(0, performance.now() - lastKnownPositionTime) / 1000;
        return Math.max(0, lastKnownPositionSec + elapsed * rate);
    }
    return Math.max(0, Number(lastKnownPositionSec) || 0);
}

function setPlaybackPositionSeconds(timeSec, updateLyrics = true, scrollBehavior = 'smooth') {
    lastKnownPositionSec = Math.max(0, Number(timeSec) || 0);
    lastKnownPositionTime = performance.now();
    if (updateLyrics && currentLyricsData.length && lyricsView?.classList.contains('active')) updateLyricsHighlight(lastKnownPositionSec, scrollBehavior);
}

function persistPlaybackState(force = false, positionOverride = null) {
    if (!currentUser || (!currentTrack?.url && !currentQueue.length) || !window.vibeAPI?.savePlaybackState) return Promise.resolve(false);
    const now = Date.now();
    if (!force && now - lastPlaybackSaveAt < 1000) return Promise.resolve(false);
    const position = currentTrack?.url
        ? (Number.isFinite(positionOverride) ? positionOverride : getPlaybackPositionSeconds())
        : 0;
    if (!Number.isFinite(position)) return Promise.resolve(false);
    lastPlaybackSaveAt = now;
    const savedPlayback = {
        user: currentUser,
        track: currentTrack?.url ? currentTrack : null,
        position: Math.max(0, position),
        savedAt: now,
        queue: currentQueue,
        originalQueue,
        shuffle: isShuffle,
        repeatMode
    };
    if (DB.users[currentUser]) {
        DB.users[currentUser].lastPlayback = {
            track: savedPlayback.track,
            position: savedPlayback.position,
            savedAt: savedPlayback.savedAt,
            queue: savedPlayback.queue,
            originalQueue: savedPlayback.originalQueue,
            shuffle: savedPlayback.shuffle,
            repeatMode: savedPlayback.repeatMode
        };
    }
    return window.vibeAPI.savePlaybackState(savedPlayback).then(saved => {
        if (!saved) console.error('[Playback] Не удалось сохранить позицию воспроизведения.');
        return Boolean(saved);
    }).catch(error => {
        console.error('[Playback] Не удалось сохранить позицию воспроизведения:', error);
        return false;
    });
}

window.__getPlaybackSnapshotForExit = () => {
    if (!currentUser || (!currentTrack?.url && !currentQueue.length)) return null;
    const currentPosition = currentTrack?.url ? getPlaybackPositionSeconds() : 0;
    const position = Number.isFinite(currentPosition) ? Math.max(0, currentPosition) : 0;
    if (currentTrack?.url) {
        setPlaybackPositionSeconds(position, false);
        playbackDesiredPlaying = false;
        isRestoredPausedTrack = true;
        try { if (spotifyEmbedActive && spotifyEmbedController) spotifyEmbedController.pause(); } catch {}
        try { fallbackAudioPlayer.pause(); } catch {}
        try { hlsAudioElement.pause(); } catch {}
        try { if (widget) widget.pause(); } catch {}
        setPlaybackState(false);
    }
    const savedAt = Date.now();
    if (DB.users[currentUser]) {
        DB.users[currentUser].lastPlayback = {
            track: currentTrack?.url ? currentTrack : null,
            position,
            savedAt,
            queue: currentQueue,
            originalQueue,
            shuffle: isShuffle,
            repeatMode
        };
    }
    return {
        user: currentUser,
        track: currentTrack?.url ? currentTrack : null,
        position,
        savedAt,
        queue: currentQueue,
        originalQueue,
        shuffle: isShuffle,
        repeatMode
    };
};

window.addEventListener('beforeunload', () => { void persistPlaybackState(true); });

function initVisualizer() {
    if (!visualizer) return; visualizer.innerHTML = ''; visBars = [];
    for (let i = 0; i < 64; i++) { const bar = document.createElement('div'); bar.className = 'vis-bar'; visualizer.appendChild(bar); visBars.push({ el: bar, val: 0.02, target: 0.02, curve: Math.sin((i / 63) * Math.PI) }); }
}

function startRenderEngine() {
    if (engineLoopId !== null || !lyricsView?.classList.contains('active')) return;

    let beatAccum = 0;
    let lastLyricUpdate = 0;
    let lastVisualizerUpdate = 0;
    let hasResetVisualizer = false;

    function schedule(delay = 0) {
        if (delay > 0) {
            engineLoopIsTimeout = true;
            engineLoopId = setTimeout(loop, delay);
        } else {
            engineLoopIsTimeout = false;
            engineLoopId = requestAnimationFrame(loop);
        }
    }

    function resetVisualizer() {
        if (hasResetVisualizer) return;
        hasResetVisualizer = true;
        visBars.forEach(bar => {
            bar.val = 0.02;
            bar.el.style.transform = 'scaleY(0.02)';
            bar.el.style.opacity = '0.4';
        });
        if (playPauseBtn) playPauseBtn.style.transform = 'scale(1)';
        if (userAvatarBox) userAvatarBox.style.transform = 'scale(1)';
    }

    function loop() {
        engineLoopId = null;
        if (!lyricsView?.classList.contains('active')) {
            resetVisualizer();
            return;
        }

        if (!isPlaying) {
            resetVisualizer();
            // A light timer keeps the engine responsive while paused without
            // producing a full animation frame every 16 ms.
            schedule(100);
            return;
        }
        hasResetVisualizer = false;
        const now = performance.now();
        if (now - lastVisualizerUpdate >= 33) {
            let maxVal = 0;
            visBars.forEach(bar => {
                if (Math.random() < 0.25) bar.target = 0.05 + Math.random() * 0.8 * bar.curve;
                bar.val += (bar.target - bar.val) * 0.28;
                const value = Math.max(0.02, bar.val);
                if (value > maxVal) maxVal = value;
                bar.el.style.transform = `scaleY(${value})`;
                bar.el.style.opacity = String(Math.min(1, 0.4 + (value / 0.6) * 0.6));
            });
            beatAccum += (maxVal - beatAccum) * 0.25;
            if (playPauseBtn) playPauseBtn.style.transform = `scale(${1 + beatAccum * 0.15})`;
            if (userAvatarBox) userAvatarBox.style.transform = `scale(${1 + beatAccum * 0.1})`;
            lastVisualizerUpdate = now;
        }

        if (currentLyricsData.length && now - lastLyricUpdate >= 16) {
            updateLyricsHighlight(getPlaybackPositionSeconds(), 'auto');
            lastLyricUpdate = now;
        }
        // Keep the animation alive; the previous implementation scheduled only
        // its first frame while playing, so the visualizer often froze.
        schedule();
    }

    schedule();
}

function stopRenderEngine() {
    if (engineLoopId !== null) {
        if (engineLoopIsTimeout) clearTimeout(engineLoopId);
        else cancelAnimationFrame(engineLoopId);
    }
    engineLoopId = null;
    engineLoopIsTimeout = false;
    if (playPauseBtn) playPauseBtn.style.transform = 'scale(1)';
    if (userAvatarBox) userAvatarBox.style.transform = 'scale(1)';
}

function createKaraokeLineElement(line) {
    const element = document.createElement('div');
    element.className = 'lyric-line';
    if (karaokeMotionMode === 'line') {
        element.textContent = String(line?.text || '');
        return element;
    }
    const pieces = String(line?.text || '').split(/(\s+)/u).filter(Boolean);
    for (const piece of pieces) {
        if (/^\s+$/u.test(piece)) {
            element.appendChild(document.createTextNode(piece));
            continue;
        }
        const word = document.createElement('span');
        word.className = 'lyric-word is-upcoming';
        word.textContent = piece;
        element.appendChild(word);
    }
    return element;
}

function renderSyncedLyrics() {
    if (!lyricsContent) return;
    const fragment = document.createDocumentFragment();
    currentLyricElements = currentLyricsData.map(line => {
        const element = createKaraokeLineElement(line);
        fragment.appendChild(element);
        return element;
    });
    currentLyricWordElements = currentLyricElements.map(element => Array.from(element.querySelectorAll('.lyric-word')));
    lyricsContent.classList.remove('status-only');
    lyricsContent.replaceChildren(fragment);
    lastActiveLyricIndex = -1;
    lastActiveWordLineIndex = -1;
    lastActiveWordIndex = -1;
    if (lyricsView?.classList.contains('active') && currentLyricsData.length) {
        updateLyricsHighlight(getPlaybackPositionSeconds(), 'auto');
    }
}

function getActiveWordIndex(lineIndex, timeSec) {
    const line = currentLyricsData[lineIndex];
    const element = currentLyricElements[lineIndex];
    if (!line || !element || karaokeMotionMode !== 'word') return -1;
    const words = currentLyricWordElements[lineIndex] || [];
    if (!words.length) return -1;
    const nextLine = currentLyricsData[lineIndex + 1];
    const gap = nextLine ? Math.max(0.12, nextLine.time - line.time) : words.length * 0.42 + 0.25;
    // LRC timestamps are line-level. Spread words across an estimated line window
    // for motion only; never present this estimate as source-provided word timing.
    const estimatedDuration = Math.min(7.5, Math.max(0.65, words.length * 0.42 + 0.16));
    const duration = Math.min(gap, estimatedDuration);
    const progress = Math.max(0, Math.min(0.99999, (timeSec - line.time) / Math.max(0.12, duration)));
    return Math.min(words.length - 1, Math.floor(progress * words.length));
}

function updateActiveWord(timeSec, lineIndex) {
    if (karaokeMotionMode !== 'word' || lineIndex < 0) {
        lastActiveWordLineIndex = lineIndex;
        lastActiveWordIndex = -1;
        return;
    }
    const element = currentLyricElements[lineIndex];
    if (!element) return;
    const wordIndex = getActiveWordIndex(lineIndex, timeSec);
    if (lineIndex === lastActiveWordLineIndex && wordIndex === lastActiveWordIndex) return;
    const words = currentLyricWordElements[lineIndex] || [];
    words.forEach((word, index) => {
        word.classList.toggle('is-spoken', index < wordIndex);
        word.classList.toggle('is-current', index === wordIndex);
        word.classList.toggle('is-upcoming', index > wordIndex);
    });
    lastActiveWordLineIndex = lineIndex;
    lastActiveWordIndex = wordIndex;
}

function animateLyricsScroll() {
    lyricsAutoScrollRaf = 0;
    if (!lyricsContent || !lyricsView?.classList.contains('active') || performance.now() < lyricsManualScrollUntil) return;
    const delta = lyricsScrollTarget - lyricsContent.scrollTop;
    if (Math.abs(delta) < 0.6) {
        lyricsContent.scrollTop = lyricsScrollTarget;
        return;
    }
    lyricsContent.scrollTop += delta * 0.2;
    lyricsAutoScrollRaf = requestAnimationFrame(animateLyricsScroll);
}

function setLyricsScrollTarget(activeElement) {
    if (!lyricsContent || !activeElement || performance.now() < lyricsManualScrollUntil) return;
    const containerRect = lyricsContent.getBoundingClientRect();
    const lineRect = activeElement.getBoundingClientRect();
    lyricsScrollTarget = Math.max(0,
        lyricsContent.scrollTop + lineRect.top - containerRect.top -
        (lyricsContent.clientHeight - activeElement.clientHeight) / 2
    );
    if (!lyricsAutoScrollRaf) lyricsAutoScrollRaf = requestAnimationFrame(animateLyricsScroll);
}

function updateLyricsHighlight(timeSec, _scrollBehavior = 'auto') {
    if (!lyricsContent || !currentLyricsData.length) return;
    const position = karaokeUtils.correctedLyricsTime(timeSec, karaokeSyncDelayMs);

    // LRC is sorted. Binary search keeps the frame loop inexpensive on long lyrics.
    let low = 0;
    let high = currentLyricsData.length - 1;
    let activeIndex = -1;
    while (low <= high) {
        const mid = (low + high) >> 1;
        if (currentLyricsData[mid].time <= position) {
            activeIndex = mid;
            low = mid + 1;
        } else high = mid - 1;
    }

    if (activeIndex !== lastActiveLyricIndex) {
        const previousElement = currentLyricElements[lastActiveLyricIndex];
        if (previousElement) previousElement.classList.remove('active', 'is-entering');
        const activeElement = currentLyricElements[activeIndex];
        if (activeElement) {
            activeElement.classList.add('active');
            activeElement.classList.remove('is-entering');
            // Restart only the active line's short motion-blur entrance effect.
            void activeElement.offsetWidth;
            activeElement.classList.add('is-entering');
        }
        lastActiveLyricIndex = activeIndex;
        lastActiveWordLineIndex = -1;
        lastActiveWordIndex = -1;

        if (activeIndex < 0) {
            lyricsScrollTarget = 0;
            if (lyricsAutoScrollRaf) cancelAnimationFrame(lyricsAutoScrollRaf);
            lyricsAutoScrollRaf = 0;
            lyricsContent.scrollTop = 0;
        } else if (activeElement) {
            setLyricsScrollTarget(activeElement);
        }
    }

    // Word highlighting runs on the same frame loop but touches the DOM only when
    // the estimated active word changes, avoiding a full-list repaint each frame.
    updateActiveWord(position, activeIndex);
}

function parseLRC(lrcText, options = {}) {
    try {
        const parsed = window.vibeAPI?.parseLrc?.(lrcText, options);
        if (Array.isArray(parsed)) return parsed;
    } catch (error) {
        console.warn('[Lyrics] Shared LRC parser failed; using local fallback:', error?.message || error);
    }
    // Defensive local fallback in case the preload bridge is unavailable in dev.
    const result = [];
    const stamp = /\[(\d{1,3}):([0-5]?\d)(?:[.,](\d{1,3}))?\]/g;
    const offset = Number(options.offsetSeconds) || 0;
    for (const rawLine of String(lrcText || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
        if (/^\s*\[(?:ar|ti|al|by|re|ve|length|kana|au|id|la|tool|offset)\s*:/i.test(rawLine)) continue;
        const matches = [...rawLine.matchAll(stamp)];
        const text = rawLine.replace(stamp, '').replace(/<\d{1,3}:[0-5]?\d(?:[.,]\d{1,3})?>/g, '').trim();
        if (!text) continue;
        for (const match of matches) {
            const time = Number(match[1]) * 60 + Number(match[2]) + (match[3] ? Number(`0.${match[3]}`) : 0) + offset;
            if (Number.isFinite(time)) result.push({ time: Math.max(0, time), text });
        }
    }
    return result.sort((a, b) => a.time - b.time);
}
function showLyricsStatus(message) {
    if (!lyricsContent) return;
    currentLyricsData = [];
    currentLyricElements = [];
    currentLyricWordElements = [];
    currentPlainLyricsText = '';
    wallpaperLyricsDirty = true;
    lastActiveLyricIndex = -1;
    lastActiveWordLineIndex = -1;
    lastActiveWordIndex = -1;
    lyricsContent.replaceChildren();
    const status = document.createElement('div');
    status.className = 'lyrics-status';
    status.textContent = message;
    lyricsContent.appendChild(status);
    lyricsContent.classList.add('status-only');
    lyricsContent.scrollTop = 0;
}

async function fetchAndShowLyrics(track) {
    if (!lyricsContent) return;
    const requestId = ++lyricsRequestId;
    currentLyricsData = [];
    currentLyricElements = [];
    currentLyricWordElements = [];
    currentPlainLyricsText = '';
    wallpaperLyricsDirty = true;
    lastActiveLyricIndex = -1;
    lastActiveWordLineIndex = -1;
    lastActiveWordIndex = -1;
    lyricsContent.classList.remove('status-only');
    lyricsContent.replaceChildren();
    lyricsContent.textContent = 'Ищем текст...';
    lyricsContent.classList.add('loading');
    applyKaraokeVisualSettings();
    publishKaraokeWallpaperState(true);

    try {
        const artist = String(track?.lyricsArtist || track?.metadataArtist || track?.author || track?.artist || '').trim();
        const title = String(track?.lyricsTitle || track?.title || '').trim();
        const duration = Number(track?.duration) || 0;

        if (!artist || !title) {
            showLyricsStatus('Текст не найден');
            publishKaraokeWallpaperState(true);
            return;
        }

        const result = await window.vibeAPI.fetchLyrics(artist, title, duration, {
            album: track?.album || track?.albumName || ''
        });
        if (requestId !== lyricsRequestId || currentTrack !== track) return;

        if (!result || result.error || !result.lyrics) {
            showLyricsStatus('Текст не найден');
            publishKaraokeWallpaperState(true);
            return;
        }

        const parsedLines = parseLRC(result.lyrics);
        if (parsedLines.length) {
            currentLyricsData = parsedLines;
            wallpaperLyricsDirty = true;
            currentPlainLyricsText = '';
            renderSyncedLyrics();
        } else {
            currentLyricsData = [];
            currentPlainLyricsText = String(result.lyrics || '').trim();
            wallpaperLyricsDirty = true;
            lyricsContent.classList.remove('status-only');
            const fragment = document.createDocumentFragment();
            const status = document.createElement('div');
            status.className = 'lyrics-status';
            status.textContent = 'Текст не отслеживается';
            fragment.appendChild(status);
            const plain = document.createElement('div');
            plain.className = 'lyric-line active plain-lyrics';
            plain.style.whiteSpace = 'pre-line';
            plain.textContent = currentPlainLyricsText;
            fragment.appendChild(plain);
            lyricsContent.replaceChildren(fragment);
        }
        applyKaraokeVisualSettings();
        publishKaraokeWallpaperState(true);
    } catch (error) {
        console.error('[Lyrics] Ошибка:', error);
        if (requestId === lyricsRequestId) {
            showLyricsStatus('Текст не найден');
            publishKaraokeWallpaperState(true);
        }
    } finally {
        if (requestId === lyricsRequestId) lyricsContent.classList.remove('loading');
    }
}

function closeLyricsView() {
    if (!lyricsView?.classList.contains('active')) return;
    lyricsView.classList.remove('active');
    lyricsBtn?.classList.remove('active');
    stopRenderEngine();
}

if (lyricsBtn) lyricsBtn.addEventListener('click', () => {
    if (lyricsView.classList.contains('active')) { closeLyricsView(); }
    else { lyricsView.classList.add('active'); lyricsBtn.classList.add('active'); if (currentLyricsData.length > 0) { lastActiveLyricIndex = -1; updateLyricsHighlight(getPlaybackPositionSeconds(), 'auto'); } startRenderEngine(); }
});


// --- Karaoke composition + live wallpaper bridge ---
function persistKaraokeSetting(key, value) {
    try { localStorage.setItem(`vibe_karaoke_${key}`, String(value)); } catch {}
}
function restoreKaraokeSetting(key, fallback) {
    try {
        const value = localStorage.getItem(`vibe_karaoke_${key}`);
        return value === null ? fallback : value;
    } catch { return fallback; }
}

function applyKaraokeVisualSettings() {
    const stage = $('karaokeStage');
    const view = $('lyricsView');
    const image = $('karaokeVisualImage');
    const layoutSelect = $('karaokeLayoutSelect');
    const motionSelect = $('karaokeMotionSelect');
    const bgInput = $('karaokeBgColor');
    const paddingInput = $('karaokePadding');
    const paddingValue = $('karaokePaddingValue');
    const syncDelayInput = $('karaokeSyncDelay');
    const syncDelayValue = $('karaokeSyncDelayValue');
    const positionToggle = $('karaokePositionToggle');
    const positionHint = $('karaokePositionHint');
    const visualFileName = $('karaokeVisualFileName');
    if (!stage || !view) return;

    stage.classList.toggle('image-right', karaokeLayout === 'image-right');
    stage.classList.toggle('positioning', karaokePositioningEnabled);
    stage.style.setProperty('--karaoke-visual-x', `${karaokeVisualOffsetX}%`);
    stage.style.setProperty('--karaoke-visual-y', `${karaokeVisualOffsetY}%`);
    const palette = karaokeUtils.contrastPalette(karaokeBackgroundColor);
    view.style.setProperty('--karaoke-ink', palette.ink);
    view.style.setProperty('--karaoke-muted', palette.muted);
    view.style.setProperty('--karaoke-accent', palette.accent);
    view.style.setProperty('--karaoke-shadow', palette.shadow);
    if (positionToggle) {
        positionToggle.setAttribute('aria-pressed', String(karaokePositioningEnabled));
        positionToggle.classList.toggle('active', karaokePositioningEnabled);
        positionToggle.textContent = karaokePositioningEnabled ? 'Готово · положение сохранено' : 'Переместить изображение';
    }
    if (positionHint) positionHint.textContent = karaokePositioningEnabled
        ? 'Перетаскивай изображение мышью прямо в области караоке. Нажми «Готово», чтобы выйти из режима.'
        : 'Изображение можно перемещать прямо в области караоке — отдельное окно не открывается.';
    const visualUrl = karaokeCustomVisualUrl || String(currentTrack?.artwork || '');
    stage.classList.toggle('text-only', !visualUrl);
    stage.style.setProperty('--karaoke-padding', `${karaokePadding}px`);
    view.style.setProperty('--karaoke-background', karaokeBackgroundColor);
    view.style.backgroundColor = karaokeBackgroundColor;
    if (layoutSelect && layoutSelect.value !== karaokeLayout) layoutSelect.value = karaokeLayout;
    if (motionSelect && motionSelect.value !== karaokeMotionMode) motionSelect.value = karaokeMotionMode;
    if (bgInput && bgInput.value !== karaokeBackgroundColor) bgInput.value = karaokeBackgroundColor;
    if (paddingInput && Number(paddingInput.value) !== karaokePadding) paddingInput.value = String(karaokePadding);
    if (paddingValue) paddingValue.textContent = `${karaokePadding} px`;
    if (syncDelayInput && Number(syncDelayInput.value) !== karaokeSyncDelayMs) syncDelayInput.value = String(karaokeSyncDelayMs);
    if (syncDelayValue) syncDelayValue.textContent = `${karaokeSyncDelayMs} мс`;
    if (visualFileName && !karaokeCustomVisualUrl) visualFileName.textContent = 'Обложка текущего трека';

    if (image && visualUrl !== karaokeAppliedVisualUrl) {
        karaokeAppliedVisualUrl = visualUrl;
        image.classList.remove('loaded');
        if (!visualUrl) {
            image.removeAttribute('src');
        } else {
            image.onload = () => {
                image.classList.add('loaded');
                stage.classList.remove('text-only');
            };
            image.onerror = () => {
                image.classList.remove('loaded');
                const fallback = String(currentTrack?.artwork || '');
                if (karaokeCustomVisualUrl && fallback && fallback !== visualUrl) {
                    karaokeAppliedVisualUrl = fallback;
                    image.src = fallback;
                } else {
                    stage.classList.add('text-only');
                }
            };
            image.src = visualUrl;
        }
    }
    publishKaraokeWallpaperState(false);
}

function createKaraokeWallpaperState(includeLyrics = true) {
    const durationSec = Math.max(0, (Number(currentTrackDurationMs) || Number(currentTrack?.duration) || 0) / 1000);
    const positionSec = Math.max(0, Number(getPlaybackPositionSeconds()) || 0);
    const state = {
        track: currentTrack ? {
            title: String(currentTrack.title || currentTrack.lyricsTitle || 'Без названия'),
            artist: String(currentTrack.author || currentTrack.lyricsArtist || currentTrack.artist || ''),
            artwork: String(currentTrack.artwork || '')
        } : null,
        playing: Boolean(isPlaying),
        positionSec,
        durationSec,
        playbackRate: Number(playbackSpeed) > 0 ? Number(playbackSpeed) : 1,
        timingOffsetMs: karaokeSyncDelayMs,
        updatedAt: Date.now(),
        layout: karaokeLayout,
        backgroundColor: karaokeBackgroundColor,
        padding: karaokePadding,
        visualOffsetX: karaokeVisualOffsetX,
        visualOffsetY: karaokeVisualOffsetY,
        visualUrl: karaokeWallpaperVisualUrl || (/^https?:\/\//i.test(karaokeCustomVisualUrl) && !/127\.0\.0\.1:\d+\/visual|localhost:\d+\/visual/i.test(karaokeCustomVisualUrl) ? karaokeCustomVisualUrl : ''),
        animationMode: karaokeMotionMode
    };
    if (includeLyrics) {
        state.lyrics = currentLyricsData.map(line => ({ time: Number(line.time) || 0, text: String(line.text || '') }));
        state.plainText = currentPlainLyricsText;
        state.synced = currentLyricsData.length > 0;
    }
    return state;
}

function publishKaraokeWallpaperState(force = false) {
    if (!wallpaperBridgeActive || !window.vibeAPI?.publishKaraokeWallpaperState) return;
    const now = Date.now();
    if (!force && now - lastWallpaperPublishAt < 115) return;
    lastWallpaperPublishAt = now;
    const includeLyrics = wallpaperLyricsDirty;
    try {
        window.vibeAPI.publishKaraokeWallpaperState(createKaraokeWallpaperState(includeLyrics));
        if (includeLyrics) wallpaperLyricsDirty = false;
    } catch (error) { console.warn('[Karaoke Wallpaper] Publish failed:', error?.message || error); }
}

function startKaraokeWallpaperPublisher() {
    wallpaperBridgeActive = true;
    wallpaperLyricsDirty = true;
    persistKaraokeSetting('wallpaperEnabled', 'true');
    if (wallpaperPublisherTimer) clearInterval(wallpaperPublisherTimer);
    publishKaraokeWallpaperState(true);
    wallpaperPublisherTimer = setInterval(() => publishKaraokeWallpaperState(), 120);
    const button = $('karaokeWallpaperBtn');
    if (button) button.textContent = 'Оверлей · Вкл.';
}

function stopKaraokeWallpaperPublisher() {
    wallpaperBridgeActive = false;
    persistKaraokeSetting('wallpaperEnabled', 'false');
    if (wallpaperPublisherTimer) clearInterval(wallpaperPublisherTimer);
    wallpaperPublisherTimer = null;
    lastWallpaperPublishAt = 0;
    const button = $('karaokeWallpaperBtn');
    if (button) button.textContent = 'Караоке-обои';
}

async function openKaraokeWallpaperPanel() {
    const panel = $('karaokeWallpaperPanel');
    const status = $('karaokeWallpaperStatus');
    const button = $('karaokeWallpaperBtn');
    if (!panel || !button) return;
    $('karaokeControlsPanel')?.setAttribute('hidden', '');
    panel.hidden = false;
    button.disabled = true;
    if (status) status.textContent = 'Подключаем оверлей…';
    try {
        const result = await window.vibeAPI?.startKaraokeWallpaper?.();
        if (!result?.success) {
            if (status) status.textContent = result?.error || 'Не удалось запустить оверлей.';
            return;
        }
        wallpaperStateUrl = result.url || '';
        wallpaperHtmlPath = result.htmlPath || '';
        if (result.visualUrl) karaokeWallpaperVisualUrl = result.visualUrl;
        startKaraokeWallpaperPublisher();
        applyKaraokeVisualSettings();
        publishKaraokeWallpaperState(true);

        if (status) status.textContent = 'Подключение готово. Изображение можно перетаскивать прямо в караоке. Нажми «Установить на рабочий стол» для фонового режима или «Предпросмотр» для обычного окна.';
    } catch (error) {
        if (status) status.textContent = `Ошибка запуска: ${error?.message || 'неизвестная ошибка'}`;
    } finally {
        button.disabled = false;
    }
}

function setupKaraokeControls() {
    karaokeLayout = restoreKaraokeSetting('layout', 'image-left') === 'image-right' ? 'image-right' : 'image-left';
    karaokeMotionMode = restoreKaraokeSetting('motion', 'word') === 'line' ? 'line' : 'word';
    const colorCandidate = restoreKaraokeSetting('background', '#080910');
    karaokeBackgroundColor = /^#[0-9a-f]{6}$/i.test(colorCandidate) ? colorCandidate : '#080910';
    karaokePadding = Math.round(Math.min(180, Math.max(12, Number(restoreKaraokeSetting('padding', '64')) || 64)));
    karaokeSyncDelayMs = Math.round(Math.min(350, Math.max(0, Number(restoreKaraokeSetting('syncDelay', '90')) || 0)) / 10) * 10;
    karaokeVisualOffsetX = Math.max(-100, Math.min(100, Number(restoreKaraokeSetting('visualOffsetX', '0')) || 0));
    karaokeVisualOffsetY = Math.max(-100, Math.min(100, Number(restoreKaraokeSetting('visualOffsetY', '0')) || 0));
    const savedVisual = restoreKaraokeSetting('visual', '');
    try {
        const savedUrl = new URL(savedVisual);
        karaokeCustomVisualUrl = ['file:', 'http:', 'https:'].includes(savedUrl.protocol) ? savedUrl.href : '';
    } catch { karaokeCustomVisualUrl = ''; }
    const fileNameEl = $('karaokeVisualFileName');
    if (fileNameEl && karaokeCustomVisualUrl) {
        try { fileNameEl.textContent = decodeURIComponent(new URL(karaokeCustomVisualUrl).pathname.split('/').pop()) || 'Собственное изображение'; }
        catch { fileNameEl.textContent = 'Собственное изображение'; }
    }

    $('karaokeToolsToggle')?.addEventListener('click', () => {
        const panel = $('karaokeControlsPanel');
        if (!panel) return;
        const opening = panel.hidden;
        panel.hidden = !opening;
        $('karaokeWallpaperPanel') && ($('karaokeWallpaperPanel').hidden = true);
        $('karaokeToolsToggle').setAttribute('aria-expanded', String(opening));
    });
    $('karaokeWallpaperBtn')?.addEventListener('click', () => openKaraokeWallpaperPanel());
    $('karaokeWallpaperStopBtn')?.addEventListener('click', async () => {
        try { await window.vibeAPI?.stopKaraokeWallpaper?.(); }
        catch (error) { console.warn('[Karaoke Wallpaper] Stop failed:', error?.message || error); }
        wallpaperDesktopActive = false;
        persistKaraokeSetting('desktopEnabled', 'false');
        stopKaraokeWallpaperPublisher();
        const installButton = $('karaokeWallpaperOpenPreviewBtn');
        if (installButton) installButton.textContent = 'Установить на рабочий стол';
        if ($('karaokeWallpaperStatus')) $('karaokeWallpaperStatus').textContent = 'Караоке-обои отключены. Исходный фон рабочего стола не изменялся.';
        karaokeWallpaperVisualUrl = '';
    });
    $('karaokeLayoutSelect')?.addEventListener('change', event => {
        karaokeLayout = event.target.value === 'image-right' ? 'image-right' : 'image-left';
        persistKaraokeSetting('layout', karaokeLayout);
        applyKaraokeVisualSettings();
    });
    $('karaokeMotionSelect')?.addEventListener('change', event => {
        karaokeMotionMode = event.target.value === 'line' ? 'line' : 'word';
        persistKaraokeSetting('motion', karaokeMotionMode);
        if (currentLyricsData.length) renderSyncedLyrics();
        publishKaraokeWallpaperState(true);
    });
    $('karaokePositionToggle')?.addEventListener('click', () => {
        karaokePositioningEnabled = !karaokePositioningEnabled;
        applyKaraokeVisualSettings();
        if (karaokePositioningEnabled && !karaokeCustomVisualUrl && !currentTrack?.artwork) {
            const hint = $('karaokePositionHint');
            if (hint) hint.textContent = 'Сначала загрузи изображение или включи воспроизведение трека с обложкой.';
        }
    });
    const visualPane = $('karaokeVisualPane');
    const visualImage = $('karaokeVisualImage');
    if (visualImage && visualPane) {
        visualImage.addEventListener('pointerdown', event => {
            if (!karaokePositioningEnabled || !visualImage.src || !visualImage.classList.contains('loaded')) return;
            event.preventDefault();
            karaokeVisualDrag = {
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                offsetX: karaokeVisualOffsetX,
                offsetY: karaokeVisualOffsetY,
                paneWidth: visualPane.clientWidth,
                paneHeight: visualPane.clientHeight,
                imageWidth: Math.max(1, visualImage.getBoundingClientRect().width),
                imageHeight: Math.max(1, visualImage.getBoundingClientRect().height)
            };
            try { visualImage.setPointerCapture(event.pointerId); } catch {}
        });
        visualImage.addEventListener('pointermove', event => {
            const drag = karaokeVisualDrag;
            if (!drag || drag.pointerId !== event.pointerId || !karaokePositioningEnabled) return;
            const dx = event.clientX - drag.startX;
            const dy = event.clientY - drag.startY;
            const rawX = drag.offsetX + (dx / drag.imageWidth) * 100;
            const rawY = drag.offsetY + (dy / drag.imageHeight) * 100;
            karaokeVisualOffsetX = karaokeUtils.clampImageOffset(rawX, drag.paneWidth, drag.imageWidth);
            karaokeVisualOffsetY = karaokeUtils.clampImageOffset(rawY, drag.paneHeight, drag.imageHeight);
            applyKaraokeVisualSettings();
        });
        const finishVisualDrag = event => {
            if (!karaokeVisualDrag || karaokeVisualDrag.pointerId !== event.pointerId) return;
            karaokeVisualDrag = null;
            persistKaraokeSetting('visualOffsetX', karaokeVisualOffsetX);
            persistKaraokeSetting('visualOffsetY', karaokeVisualOffsetY);
            publishKaraokeWallpaperState(true);
            try { if (visualImage.hasPointerCapture(event.pointerId)) visualImage.releasePointerCapture(event.pointerId); } catch {}
        };
        visualImage.addEventListener('pointerup', finishVisualDrag);
        visualImage.addEventListener('pointercancel', finishVisualDrag);
        visualImage.addEventListener('lostpointercapture', () => { karaokeVisualDrag = null; });
    }
    $('karaokeSyncDelay')?.addEventListener('input', event => {
        karaokeSyncDelayMs = Math.round(Math.min(350, Math.max(0, Number(event.target.value) || 0)) / 10) * 10;
        persistKaraokeSetting('syncDelay', karaokeSyncDelayMs);
        applyKaraokeVisualSettings();
        if (currentLyricsData.length) updateLyricsHighlight(getPlaybackPositionSeconds(), 'auto');
        publishKaraokeWallpaperState(false);
    });
    $('karaokeBgColor')?.addEventListener('input', event => {
        const value = String(event.target.value || '').toLowerCase();
        if (!/^#[0-9a-f]{6}$/i.test(value)) return;
        karaokeBackgroundColor = value;
        persistKaraokeSetting('background', value);
        applyKaraokeVisualSettings();
    });
    $('karaokePadding')?.addEventListener('input', event => {
        karaokePadding = Math.round(Math.min(180, Math.max(12, Number(event.target.value) || 64)));
        persistKaraokeSetting('padding', karaokePadding);
        applyKaraokeVisualSettings();
    });
    $('karaokePickVisualBtn')?.addEventListener('click', async () => {
        const button = $('karaokePickVisualBtn');
        const status = $('karaokeWallpaperStatus');
        if (button) button.disabled = true;
        try {
            const result = await window.vibeAPI?.pickKaraokeWallpaperVisual?.();
            if (!result || result.canceled) return;
            if (!result.success) {
                if (status) status.textContent = result.error || 'Не удалось загрузить изображение.';
                return;
            }
            karaokeCustomVisualUrl = result.displayUrl || '';
            karaokeWallpaperVisualUrl = result.wallpaperUrl || '';
            persistKaraokeSetting('visual', karaokeCustomVisualUrl);
            const fileName = $('karaokeVisualFileName');
            if (fileName) fileName.textContent = result.filename || 'Собственное изображение';
            if (result.bridgeStarted) {
                wallpaperBridgeActive = true;
                startKaraokeWallpaperPublisher();
            }
            applyKaraokeVisualSettings();
            publishKaraokeWallpaperState(true);
            if (status && result.error) status.textContent = `Картинка загружена в Wavely. ${result.error}`;
        } catch (error) {
            if (status) status.textContent = `Не удалось загрузить картинку: ${error?.message || 'ошибка'}`;
        } finally {
            if (button) button.disabled = false;
        }
    });
    $('karaokeUseArtworkBtn')?.addEventListener('click', async () => {
        karaokeCustomVisualUrl = '';
        karaokeWallpaperVisualUrl = '';
        persistKaraokeSetting('visual', '');
        try { await window.vibeAPI?.clearKaraokeWallpaperVisual?.(); } catch {}
        const fileName = $('karaokeVisualFileName');
        if (fileName) fileName.textContent = 'Обложка текущего трека';
        applyKaraokeVisualSettings();
        publishKaraokeWallpaperState(true);
    });
    $('karaokeResetLayoutBtn')?.addEventListener('click', async () => {
        karaokeLayout = 'image-left';
        karaokeMotionMode = 'word';
        karaokeBackgroundColor = '#080910';
        karaokePadding = 64;
        karaokeSyncDelayMs = 90;
        karaokeVisualOffsetX = 0;
        karaokeVisualOffsetY = 0;
        karaokePositioningEnabled = false;
        karaokeCustomVisualUrl = '';
        karaokeWallpaperVisualUrl = '';
        try { await window.vibeAPI?.clearKaraokeWallpaperVisual?.(); } catch {}
        persistKaraokeSetting('layout', karaokeLayout);
        persistKaraokeSetting('motion', karaokeMotionMode);
        persistKaraokeSetting('background', karaokeBackgroundColor);
        persistKaraokeSetting('padding', karaokePadding);
        persistKaraokeSetting('syncDelay', karaokeSyncDelayMs);
        persistKaraokeSetting('visualOffsetX', 0);
        persistKaraokeSetting('visualOffsetY', 0);
        persistKaraokeSetting('visual', '');
        const fileName = $('karaokeVisualFileName');
        if (fileName) fileName.textContent = 'Обложка текущего трека';
        applyKaraokeVisualSettings();
        if (currentLyricsData.length) renderSyncedLyrics();
        publishKaraokeWallpaperState(true);
    });
    $('karaokeWallpaperOpenPreviewBtn')?.addEventListener('click', async () => {
        const status = $('karaokeWallpaperStatus');
        const installButton = $('karaokeWallpaperOpenPreviewBtn');
        if (wallpaperDesktopActive) {
            try {
                await window.vibeAPI?.stopKaraokeWallpaper?.();
                wallpaperDesktopActive = false;
                persistKaraokeSetting('desktopEnabled', 'false');
                stopKaraokeWallpaperPublisher();
                if (installButton) installButton.textContent = 'Установить на рабочий стол';
                if (status) status.textContent = 'Караоке-обои сняты. Текущий фон рабочего стола восстановлен автоматически.';
            } catch (error) {
                if (status) status.textContent = error?.message || 'Не удалось снять караоке-обои.';
            }
            return;
        }
        if (installButton) installButton.disabled = true;
        try {
            const started = await window.vibeAPI?.startKaraokeWallpaper?.();
            if (!started?.success) { if (status) status.textContent = started?.error || 'Не удалось подготовить караоке-обои.'; return; }
            wallpaperStateUrl = started.url || wallpaperStateUrl;
            wallpaperHtmlPath = started.htmlPath || wallpaperHtmlPath;
            if (started.visualUrl) karaokeWallpaperVisualUrl = started.visualUrl;
            startKaraokeWallpaperPublisher();
            applyKaraokeVisualSettings();
            publishKaraokeWallpaperState(true);
            const installed = await window.vibeAPI?.installKaraokeWallpaperDesktop?.();
            if (!installed?.success) {
                if (status) {
                    const detail = installed?.error || 'Не удалось установить на рабочий стол.';
                    status.textContent = installed?.previewOpened
                        ? `${detail}`
                        : `${detail} Нажми «Предпросмотр», чтобы открыть обычное окно караоке.`;
                }
                return;
            }
            wallpaperDesktopActive = true;
            persistKaraokeSetting('desktopEnabled', 'true');
            if (installButton) installButton.textContent = 'Снять с рабочего стола';
            if (status) status.textContent = installed.message || 'Караоке-обои включены. Wallpaper Engine не требуется.';
        } catch (error) {
            if (status) status.textContent = error?.message || 'Ошибка установки караоке-обоев.';
        } finally {
            if (installButton) installButton.disabled = false;
        }
    });

    $('karaokeWallpaperOpenPreviewWindowBtn')?.addEventListener('click', async () => {
        const status = $('karaokeWallpaperStatus');
        try {
            const started = await window.vibeAPI?.startKaraokeWallpaper?.();
            if (!started?.success) { if (status) status.textContent = started?.error || 'Не удалось подготовить предпросмотр.'; return; }
            wallpaperStateUrl = started.url || wallpaperStateUrl;
            wallpaperHtmlPath = started.htmlPath || wallpaperHtmlPath;
            if (started.visualUrl) karaokeWallpaperVisualUrl = started.visualUrl;
            startKaraokeWallpaperPublisher();
            publishKaraokeWallpaperState(true);
            const opened = await window.vibeAPI?.openKaraokeWallpaperPreview?.();
            if (status) status.textContent = opened?.success ? 'Предпросмотр открыт. Рабочие обои Windows не изменялись.' : (opened?.error || 'Не удалось открыть предпросмотр.');
        } catch (error) {
            if (status) status.textContent = error?.message || 'Ошибка предпросмотра.';
        }
    });

    $('karaokeWallpaperShowProjectBtn')?.addEventListener('click', async () => {
        const status = $('karaokeWallpaperStatus');
        const ok = await window.vibeAPI?.showKaraokeWallpaperProject?.();
        if (status) status.textContent = ok
            ? 'Папка проекта открыта. Перетащи index.html в «Создать обои» Wallpaper Engine. Чтобы видеть текущий трек и текст, Wavely должен быть запущен; подключение включится автоматически.'
            : 'Не удалось открыть папку проекта.';
    });
    applyKaraokeVisualSettings();
    if (restoreKaraokeSetting('wallpaperEnabled', 'false') === 'true') {
        void (async () => {
            try {
                const started = await window.vibeAPI?.startKaraokeWallpaper?.();
                if (!started?.success) throw new Error(started?.error || 'Не удалось запустить локальный мост обоев.');
                wallpaperStateUrl = started.url || '';
                wallpaperHtmlPath = started.htmlPath || '';
                if (started.visualUrl) karaokeWallpaperVisualUrl = started.visualUrl;
                startKaraokeWallpaperPublisher();
                applyKaraokeVisualSettings();
                publishKaraokeWallpaperState(true);
                if (restoreKaraokeSetting('desktopEnabled', 'false') === 'true') {
                    const installed = await window.vibeAPI?.installKaraokeWallpaperDesktop?.();
                    if (!installed?.success) {
                        console.warn('[Karaoke Wallpaper] Не удалось автоматически установить слой рабочего стола:', installed?.error || 'неизвестная ошибка');
                    } else {
                        wallpaperDesktopActive = true;
                        const installButton = $('karaokeWallpaperOpenPreviewBtn');
                        if (installButton) installButton.textContent = 'Снять с рабочего стола';
                    }
                }
            } catch (error) {
                console.warn('[Karaoke Wallpaper] Не удалось автоматически подключить обои:', error?.message || error);
            }
        })();
    }
}

setupKaraokeControls();
window.addEventListener('beforeunload', () => {
    if (wallpaperPublisherTimer) clearInterval(wallpaperPublisherTimer);
    if (wallpaperBridgeActive) {
        try { window.vibeAPI?.stopKaraokeWallpaper?.(); } catch {}
    }
});

const PARTICLE_TYPE_LABELS = {
    none: 'Отключено',
    snow: 'Снег',
    rain: 'Дождь',
    circle: 'Круги',
    square: 'Квадраты',
    stardust: 'Звёздная пыль',
    custom: 'Своя картинка'
};
const PARTICLE_MODES = new Set(['fall', 'float']);
let currentParticleType = 'none', currentParticleMode = 'fall';

function getParticleSettings() {
    if (!DB.settings || typeof DB.settings !== 'object' || Array.isArray(DB.settings)) DB.settings = {};
    if (!DB.settings.particles || typeof DB.settings.particles !== 'object' || Array.isArray(DB.settings.particles)) {
        DB.settings.particles = {};
    }
    return DB.settings.particles;
}

function setupCustomSelects() {
    const typeWrapper = $('customParticleType'), modeWrapper = $('customParticleMode'); if (!typeWrapper || !modeWrapper) return;
    const tBtn = typeWrapper.querySelector('.custom-select-btn'), tMenu = typeWrapper.querySelector('.custom-select-menu');
    const mBtn = modeWrapper.querySelector('.custom-select-btn'), mMenu = modeWrapper.querySelector('.custom-select-menu');
    if (tBtn) tBtn.addEventListener('click', (e) => { e.stopPropagation(); if (mMenu) mMenu.classList.remove('open'); tMenu.classList.toggle('open'); });
    if (mBtn) mBtn.addEventListener('click', (e) => { e.stopPropagation(); if (tMenu) tMenu.classList.remove('open'); mMenu.classList.toggle('open'); });
    document.addEventListener('click', () => { if (tMenu) tMenu.classList.remove('open'); if (mMenu) mMenu.classList.remove('open'); });
    typeWrapper.querySelectorAll('.custom-select-item').forEach(item => { item.addEventListener('click', async (e) => {
        e.stopPropagation();
        tMenu.classList.remove('open');
        const type = item.getAttribute('data-val');
        if (type === 'custom') {
            particleFileInput?.click();
            return;
        }
        currentParticleType = Object.prototype.hasOwnProperty.call(PARTICLE_TYPE_LABELS, type) ? type : 'none';
        await updateParticleSettingsAndReload();
    }); });
    modeWrapper.querySelectorAll('.custom-select-item').forEach(item => { item.addEventListener('click', async (e) => {
        e.stopPropagation();
        mMenu.classList.remove('open');
        const mode = item.getAttribute('data-val');
        currentParticleMode = PARTICLE_MODES.has(mode) ? mode : 'fall';
        await updateParticleSettingsAndReload();
    }); });
}

async function updateParticleSettingsAndReload() {
    const previousSettings = getParticleSettings();
    DB.settings.particles = {
        ...previousSettings,
        type: currentParticleType,
        mode: PARTICLE_MODES.has(currentParticleMode) ? currentParticleMode : 'fall',
        count: particleCount?.value || previousSettings.count || '30',
        speed: particleSpeed?.value || previousSettings.speed || '5'
    };
    loadParticles();
    await syncSaveDB();
}

function loadParticles() {
    if (!particlesContainer) return;
    const ps = getParticleSettings();
    currentParticleType = Object.prototype.hasOwnProperty.call(PARTICLE_TYPE_LABELS, ps.type) ? ps.type : 'none';
    currentParticleMode = PARTICLE_MODES.has(ps.mode) ? ps.mode : 'fall';
    const parsedCount = Number.parseInt(ps.count, 10);
    const parsedSpeed = Number.parseInt(ps.speed, 10);
    const count = Math.max(10, Math.min(150, Number.isFinite(parsedCount) ? parsedCount : 30));
    const speed = Math.max(1, Math.min(10, Number.isFinite(parsedSpeed) ? parsedSpeed : 5));
    const customImg = typeof ps.customImg === 'string' ? ps.customImg : '';
    const ts = $('ptSelectedText'), ms = $('pmSelectedText');
    if (ts) ts.innerText = PARTICLE_TYPE_LABELS[currentParticleType];
    if (ms) ms.innerText = currentParticleMode === 'float' ? 'Парение' : 'Падение';
    if (particleCount) { particleCount.value = String(count); forceSliderUpdate(particleCount); }
    if (particleCountVal) particleCountVal.innerText = String(count);
    if (particleSpeed) { particleSpeed.value = String(speed); forceSliderUpdate(particleSpeed); }
    if (particleSpeedVal) particleSpeedVal.innerText = String(speed);
    particlesContainer.replaceChildren();
    if (currentParticleType === 'none') return;
    for (let i = 0; i < count; i++) createParticle(currentParticleType, currentParticleMode, speed, customImg);
}

function createParticle(type, mode, speed, customImg) {
    if (!particlesContainer || !Object.prototype.hasOwnProperty.call(PARTICLE_TYPE_LABELS, type) || type === 'none') return;
    const safeMode = PARTICLE_MODES.has(mode) ? mode : 'fall';
    const safeSpeed = Math.max(1, Math.min(10, Number.isFinite(Number(speed)) ? Number(speed) : 5));
    const p = document.createElement('div');
    p.className = `particle active ${type}`;
    const size = Math.random() * 15 + 5;
    p.style.width = `${size}px`;
    p.style.height = `${size}px`;
    p.style.left = `${Math.random() * 100}%`;
    p.style.top = safeMode === 'float' ? `${Math.random() * 100}%` : '-150px';

    if (type === 'snow') {
        p.style.backgroundColor = 'rgba(255,255,255,0.9)';
        p.style.borderRadius = '50%';
        p.style.boxShadow = '0 0 6px rgba(255,255,255,0.35)';
    } else if (type === 'rain') {
        p.style.width = '2px';
        p.style.height = `${size * 3}px`;
        p.style.background = 'linear-gradient(to bottom, rgba(255,255,255,0), rgba(185,220,255,0.9))';
        p.style.borderRadius = '0';
    } else if (type === 'circle') {
        p.style.width = `${size * 2}px`;
        p.style.height = `${size * 2}px`;
        p.style.border = '2px solid rgba(255,255,255,0.65)';
        p.style.borderRadius = '50%';
        p.style.backgroundColor = 'rgba(255,255,255,0.04)';
    } else if (type === 'square') {
        p.style.backgroundColor = 'rgba(255,255,255,0.45)';
        p.style.border = '1px solid rgba(255,255,255,0.6)';
        p.style.borderRadius = `${Math.max(1, size / 8)}px`;
    } else if (type === 'stardust') {
        p.style.width = `${Math.max(3, size / 2)}px`;
        p.style.height = `${Math.max(3, size / 2)}px`;
        p.style.backgroundColor = '#fff';
        p.style.borderRadius = '50%';
        p.style.boxShadow = `0 0 ${size}px ${size / 2}px rgba(100,180,255,0.75)`;
    } else if (type === 'custom') {
        p.style.width = `${size * 2}px`;
        p.style.height = `${size * 2}px`;
        p.style.backgroundColor = 'rgba(255,255,255,0.8)';
        p.style.backgroundImage = customImg ? `url("${customImg}")` : 'radial-gradient(circle, #fff 0%, rgba(255,255,255,0) 72%)';
        p.style.backgroundPosition = 'center';
        p.style.backgroundRepeat = 'no-repeat';
        p.style.backgroundSize = 'contain';
    }

    const duration = 22 - (safeSpeed - 1) * 2;
    p.style.animationName = safeMode === 'fall' ? 'fall' : 'float';
    p.style.animationDuration = `${type === 'rain' ? Math.max(0.35, duration * 0.25) : duration}s`;
    p.style.animationTimingFunction = safeMode === 'fall' ? 'linear' : 'ease-in-out';
    p.style.animationIterationCount = 'infinite';
    p.style.animationDirection = safeMode === 'float' ? 'alternate' : 'normal';
    p.style.animationDelay = `${-Math.random() * duration}s`;
    particlesContainer.appendChild(p);
}

if (particleCount) particleCount.addEventListener('change', updateParticleSettingsAndReload);
if (particleSpeed) particleSpeed.addEventListener('change', updateParticleSettingsAndReload);
if (particleCount) particleCount.addEventListener('input', () => { if (particleCountVal) particleCountVal.innerText = particleCount.value; });
if (particleSpeed) particleSpeed.addEventListener('input', () => { if (particleSpeedVal) particleSpeedVal.innerText = particleSpeed.value; });
if (particleFileInput) particleFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    particleFileInput.value = '';
    if (file.type && !file.type.startsWith('image/')) {
        console.error('Выбранный файл не является изображением частиц.');
        return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
        if (typeof reader.result !== 'string') {
            console.error('Не удалось прочитать изображение частиц.');
            return;
        }
        getParticleSettings().customImg = reader.result;
        currentParticleType = 'custom';
        await updateParticleSettingsAndReload();
    };
    reader.onerror = () => console.error('Не удалось прочитать изображение частиц:', reader.error);
    reader.readAsDataURL(file);
});

function loadScWidgetScript() {
    if (window.SC && window.SC.Widget) { initWidget(); return Promise.resolve(widget); }
    if (scWidgetLoadPromise) return scWidgetLoadPromise;
    scWidgetLoadPromise = new Promise(resolve => {
        const script = document.createElement('script');
        script.src = 'https://w.soundcloud.com/player/api.js';
        script.async = true;
        script.onload = () => { initWidget(); resolve(widget); };
        script.onerror = error => { console.error('Не удалось загрузить SoundCloud Player API:', error); resolve(null); };
        document.head.appendChild(script);
    });
    return scWidgetLoadPromise;
}

function getSpotifyTrackId(trackUrl) {
    const match = String(trackUrl || '').match(/(?:open\.)?spotify\.com\/(?:embed\/)?track\/([a-zA-Z0-9]+)/i);
    return match?.[1] || null;
}

function loadSpotifyIframeApi() {
    if (window.SpotifyIframeAPI) return Promise.resolve(window.SpotifyIframeAPI);
    if (spotifyIframeApiPromise) return spotifyIframeApiPromise;
    spotifyIframeApiPromise = new Promise(resolve => {
        let settled = false;
        const finish = api => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutId);
            if (!api) spotifyIframeApiPromise = null;
            resolve(api || null);
        };
        const timeoutId = setTimeout(() => {
            console.warn('[Spotify] Не удалось загрузить Embed API; используется обычный плеер.');
            script.remove();
            finish(null);
        }, 1200);
        const previousReadyHandler = window.onSpotifyIframeApiReady;
        window.onSpotifyIframeApiReady = api => {
            window.SpotifyIframeAPI = api;
            try {
                if (typeof previousReadyHandler === 'function') previousReadyHandler(api);
            } catch (error) {
                console.warn('[Spotify] Ошибка обработчика Embed API:', error?.message || error);
            } finally {
                finish(api);
            }
        };
        let script = document.getElementById('spotifyIframeApiScript');
        if (!script) {
            script = document.createElement('script');
            script.id = 'spotifyIframeApiScript';
            script.src = 'https://open.spotify.com/embed/iframe-api/v1';
            script.async = true;
            script.onerror = () => {
                console.warn('[Spotify] Embed API недоступен; используется обычный плеер.');
                script.remove();
                finish(null);
            };
            document.head.appendChild(script);
        }
    });
    return spotifyIframeApiPromise;
}

function ensureSpotifyEmbedController(trackId) {
    if (spotifyEmbedController) return Promise.resolve(spotifyEmbedController);
    if (spotifyControllerPromise) return spotifyControllerPromise;
    spotifyControllerPromise = loadSpotifyIframeApi().then(api => {
        const mount = $('spotifyEmbedMount');
        if (!api || !mount) return null;
        return new Promise(resolve => {
            let settled = false;
            const finish = controller => {
                if (settled) return;
                settled = true;
                clearTimeout(timeoutId);
                resolve(controller || null);
            };
            const timeoutId = setTimeout(() => finish(null), 1500);
            try {
                api.createController(mount, {
                    uri: `spotify:track:${trackId}`,
                    width: '100%',
                    height: 152
                }, controller => {
                    if (!controller) return finish(null);
                    spotifyEmbedController = controller;
                    try {
                        controller.addListener('playback_update', event => {
                            if (!spotifyEmbedActive || currentTrack?.source !== 'spotify') return;
                            const playingUri = String(event.data?.playingURI || '');
                            const currentId = getSpotifyTrackId(currentTrack.url);
                            if (playingUri && currentId && !playingUri.endsWith(`:${currentId}`)) return;
                            const positionMs = Number(event.data?.position);
                            if (!Number.isFinite(positionMs) || positionMs < 0) return;
                            setPlaybackPositionSeconds(positionMs / 1000, true, 'auto');
                            if (typeof event.data?.isPaused === 'boolean') {
                                const currentlyPlaying = !event.data.isPaused;
                                if (currentlyPlaying !== isPlaying) {
                                    isPlaying = currentlyPlaying;
                                    playbackDesiredPlaying = isPlaying;
                                    updatePlayButtonIcon(isPlaying);
                                    sendMiniState({ playing: isPlaying });
                                }
                            }
                            const durationMs = Number(event.data?.duration);
                            if (Number.isFinite(durationMs) && durationMs > 0) {
                                currentTrackDurationMs = durationMs;
                                if (durationTimeText) durationTimeText.innerText = formatTime(durationMs / 1000);
                                if (seekbarRange) {
                                    seekbarRange.value = String(Math.max(0, Math.min(100, (positionMs / durationMs) * 100)));
                                    forceSliderUpdate(seekbarRange);
                                }
                            }
                            if (currentTimeText) currentTimeText.innerText = formatTime(positionMs / 1000);
                            sendMiniProgress();
                            persistPlaybackState();
                        });
                    } catch (error) {
                        console.warn('[Spotify] Не удалось подписаться на позицию трека:', error?.message || error);
                        return finish(null);
                    }
                    finish(controller);
                });
            } catch (error) {
                console.warn('[Spotify] Не удалось создать Embed Controller:', error?.message || error);
                finish(null);
            }
        });
    }).then(controller => {
        if (!controller) spotifyControllerPromise = null;
        return controller;
    });
    return spotifyControllerPromise;
}

function hideSpotifyPlayer() {
    const container = $('spotifyPlayerContainer');
    const iframe = $('spotifyEmbedFrame');
    const mount = $('spotifyEmbedMount');
    if (spotifyEmbedController && spotifyEmbedActive) {
        try { spotifyEmbedController.pause(); } catch {}
    }
    spotifyEmbedActive = false;
    $('playerWrapper')?.classList.remove('spotify-playing');
    if (container) container.style.display = 'none';
    if (iframe) iframe.src = 'about:blank';
    if (iframe) iframe.style.display = 'block';
    if (mount) mount.style.display = 'none';
}

function getCurrentVolume() { return volumeRange ? Number(volumeRange.value) : 80; }
function getEffectiveVolume() { return isAmbientMode ? AMBIENT_VOLUME : getCurrentVolume(); }

function applyVolumeToPlayers(volume) {
    const boundedVolume = Math.max(0, Math.min(200, volume));
    currentPlaybackVolume = boundedVolume;
    
    const linearValue = Math.min(boundedVolume, 100) / 100;
    const logVolume = linearValue === 0 ? 0 : Math.pow(linearValue, 3);

    if (widget && typeof widget.setVolume === 'function') {
        try { widget.setVolume(Math.max(0, Math.round(linearValue * 100))); } catch (e) {}
    }
    
    // Если аудиограф создан (узлы Web Audio API существуют)
    if (masterGainNode && audioCtx) {
        // 1. Управляем громкостью через GainNode
        masterGainNode.gain.setTargetAtTime(logVolume, audioCtx.currentTime, 0.05);
        
        // 2. На самих плеерах ставим 100%, чтобы они не резали звук дважды
        fallbackAudioPlayer.volume = 1.0;
        if (hlsAudioElement) hlsAudioElement.volume = 1.0;
    } else {
        // Если аудиограф почему-то не создан, используем стандартную громкость
        fallbackAudioPlayer.volume = logVolume;
        if (hlsAudioElement) hlsAudioElement.volume = logVolume;
    }
    
    // Обработка Super Boost (усиление выше 100%)
    if (boundedVolume > 100 && isUsingFallback) {
        if (!eqSourceConnected && !initEqualizer()) { }
        else if (masterGainNode && compressorNode && audioCtx) {
            const boostMultiplier = linearValue; 
            masterGainNode.gain.setTargetAtTime(boostMultiplier, audioCtx.currentTime, 0.1);
            compressorNode.threshold.setTargetAtTime(-24 - Math.min((boundedVolume - 100) * 0.5, 10), audioCtx.currentTime, 0.1);
        }
    } else if (masterGainNode && compressorNode && audioCtx) {
        compressorNode.threshold.setTargetAtTime(-24, audioCtx.currentTime, 0.1);
    }
}

function applyCurrentVolume() {
    const vol = getEffectiveVolume();
    applyVolumeToPlayers(vol);
}

function setVolumeSmoothly(targetVolume) {
    if (volumeTransitionId !== null) clearInterval(volumeTransitionId);
    const startVolume = currentPlaybackVolume;
    const endVolume = Math.max(0, Math.min(200, targetVolume));
    const startedAt = performance.now();
    const duration = 300;
    volumeTransitionId = setInterval(() => {
        const progress = Math.min((performance.now() - startedAt) / duration, 1);
        const volume = startVolume + (endVolume - startVolume) * progress;
        applyVolumeToPlayers(volume);
        if (progress === 1) { clearInterval(volumeTransitionId); volumeTransitionId = null; sendMiniState(); }
    }, 25);
}

function updateAmbientModeUI() {
    ambientBtn?.classList.toggle('active', isAmbientMode);
    if (ambientBtn) ambientBtn.innerHTML = isAmbientMode ? '<span>☀️</span> Обычный' : '<span>🌙</span> Фон';
    playerContainer?.classList.toggle('ambient-active', isAmbientMode);
    const menuItem = contextMenu?.querySelector('[data-action="ambient"]');
    if (menuItem) { menuItem.setAttribute('aria-pressed', String(isAmbientMode)); menuItem.classList.toggle('active', isAmbientMode); }
}

function setAmbientMode(enabled) {
    isAmbientMode = enabled;
    updateAmbientModeUI();
    if (!DB.settings) DB.settings = {};
    DB.settings.ambientMode = enabled;
    setVolumeSmoothly(getEffectiveVolume());
    syncSaveDB().catch(error => console.error('Не удалось сохранить режим фонового воспроизведения:', error));
}

function restoreAmbientMode() {
    isAmbientMode = DB.settings?.ambientMode === true;
    updateAmbientModeUI();
    if (isAmbientMode) setVolumeSmoothly(AMBIENT_VOLUME);
    else applyCurrentVolume();
}

let unavailableToastTimer = null;
const unavailableShakeTimers = new WeakMap();

function showUnavailableNotice(target, featureName) {
    const shakeTarget = target?.closest?.('.dynamic-toggle-row, .context-item, button') || target;
    if (shakeTarget instanceof HTMLElement) {
        const oldTimer = unavailableShakeTimers.get(shakeTarget);
        if (oldTimer) clearTimeout(oldTimer);
        shakeTarget.classList.remove('feature-unavailable-shake');
        // Перезапускаем короткую анимацию при каждом нажатии, не двигая сам layout.
        void shakeTarget.offsetWidth;
        shakeTarget.classList.add('feature-unavailable-shake');
        const timer = setTimeout(() => shakeTarget.classList.remove('feature-unavailable-shake'), 560);
        unavailableShakeTimers.set(shakeTarget, timer);
    }

    let toast = document.getElementById('featureUnavailableToast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'featureUnavailableToast';
        toast.className = 'feature-unavailable-toast';
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        toast.innerHTML = '<span class="feature-unavailable-icon" aria-hidden="true">!</span><span class="feature-unavailable-copy"><strong>Функция недоступна</strong><small></small></span>';
        document.body.appendChild(toast);
    }
    const detail = toast.querySelector('small');
    if (detail) detail.textContent = `${featureName} временно отключена — мы вернём её после исправления.`;
    clearTimeout(unavailableToastTimer);
    toast.classList.remove('visible');
    void toast.offsetWidth;
    toast.classList.add('visible');
    unavailableToastTimer = setTimeout(() => toast.classList.remove('visible'), 2800);
}

function animateWindowMode(_isMaximized) {
    // Intentionally no renderer transform: native Windows/Electron window bounds should
    // animate without scaling the page, which caused the old wobble/pulsing effect.
}

function updateSpatialAudioUI() {
    if (spatialToggle) spatialToggle.checked = isSpatialAudio;
    const spatialButton = $('spatialAudioBtn');
    if (spatialButton) { spatialButton.classList.toggle('active', isSpatialAudio); spatialButton.innerHTML = isSpatialAudio ? '<span></span> Обычный' : '<span>🎧</span> 3D Звук'; }
    document.querySelectorAll('[data-action="spatial"]').forEach(item => { item.setAttribute('aria-pressed', String(isSpatialAudio)); item.classList.toggle('active', isSpatialAudio); });
}

function setSpatialAudio(enabled, triggerElement = spatialToggle) {
    if (enabled) {
        isSpatialAudio = false;
        if (!DB.settings) DB.settings = {};
        DB.settings.spatialAudio = false;
        setSpatialMotion(false);
        disconnectSpatialEffects();
        updateSpatialAudioUI();
        void syncSaveDB();
        showUnavailableNotice(triggerElement, 'Пространственный звук');
        return;
    }

    isSpatialAudio = false;
    if (!DB.settings) DB.settings = {};
    DB.settings.spatialAudio = false;
    setSpatialMotion(false);
    disconnectSpatialEffects();
    updateSpatialAudioUI();
    void syncSaveDB();
}

function toggleSpatialAudio(triggerElement) {
    setSpatialAudio(true, triggerElement || spatialToggle);
}

function restoreSpatialAudio() {
    // Этот эффект временно скрыт, чтобы приложение не обещало работу там, где источник её не поддерживает.
    isSpatialAudio = false;
    if (!DB.settings) DB.settings = {};
    DB.settings.spatialAudio = false;
    updateSpatialAudioUI();
}

function createSpatialChain() {
    if (!audioCtx) return null;
    if (spatialChain) return spatialChain;
    try {
        const input = audioCtx.createGain();

        // Сохраняем исходное стерео как основной сигнал — не сводим всю музыку в моно.
        const dryMix = audioCtx.createGain();
        dryMix.gain.value = 0.84;
        input.connect(dryMix);

        // Отдельная моно-копия используется только для HRTF-позиционирования и отражений.
        const monoSum = audioCtx.createGain();
        monoSum.channelCount = 1;
        monoSum.channelCountMode = 'explicit';
        input.connect(monoSum);

        const panner = audioCtx.createPanner();
        panner.panningModel = 'HRTF';
        panner.distanceModel = 'inverse';
        panner.refDistance = 1;
        panner.maxDistance = 100;
        panner.rolloffFactor = 0;
        panner.positionX.setValueAtTime(0, audioCtx.currentTime);
        panner.positionY.setValueAtTime(0, audioCtx.currentTime);
        panner.positionZ.setValueAtTime(-1, audioCtx.currentTime);

        const motionOscillator = audioCtx.createOscillator();
        const motionDepth = audioCtx.createGain();
        motionOscillator.type = 'sine';
        motionOscillator.frequency.value = 0.12;
        motionDepth.gain.value = isSpatialAudio ? 1.8 : 0;
        motionOscillator.connect(motionDepth);
        motionDepth.connect(panner.positionX);
        motionOscillator.start();

        const spatialSend = audioCtx.createGain();
        spatialSend.gain.value = 0.24;
        monoSum.connect(spatialSend);
        spatialSend.connect(panner);

        const reverbInput = audioCtx.createGain();
        monoSum.connect(reverbInput);
        const delays = [];
        const delayTimes = [0.089, 0.137, 0.197, 0.263];
        const feedbackGains = [0.36, 0.32, 0.28, 0.24];
        delayTimes.forEach((time, index) => {
            const delay = audioCtx.createDelay(2);
            delay.delayTime.value = time;
            const feedback = audioCtx.createGain();
            feedback.gain.value = feedbackGains[index];
            const output = audioCtx.createGain();
            output.gain.value = 0.055;
            reverbInput.connect(delay);
            delay.connect(feedback);
            feedback.connect(delay);
            delay.connect(output);
            delays.push({ delay, feedback, output });
        });

        const reflections = [
            [0.023, 0.10],
            [0.041, 0.07],
            [0.067, 0.045]
        ].map(([time, level]) => {
            const delay = audioCtx.createDelay(0.5);
            delay.delayTime.value = time;
            const gain = audioCtx.createGain();
            gain.gain.value = level;
            monoSum.connect(delay);
            delay.connect(gain);
            return { delay, gain };
        });

        const wetMix = audioCtx.createGain();
        wetMix.gain.value = 0.18;
        const masterOutput = audioCtx.createGain();
        masterOutput.gain.value = 0.9;

        reflections.forEach(reflection => reflection.gain.connect(wetMix));
        delays.forEach(delay => delay.output.connect(wetMix));
        wetMix.connect(panner);
        dryMix.connect(masterOutput);
        panner.connect(masterOutput);

        spatialChain = {
            input,
            output: masterOutput,
            nodes: {
                monoSum, panner, spatialSend, motionOscillator, motionDepth,
                reverbInput, delays, reflections, wetMix, dryMix, masterOutput
            }
        };
        console.log('[Spatial] Стерео-сигнал сохранён, HRTF-ветвь и отражения готовы.');
        return spatialChain;
    } catch (error) {
        console.error('[Spatial] Не удалось создать цепочку эффектов:', error);
        return null;
    }
}
function setSpatialMotion(enabled) {
    const motionDepth = spatialChain?.nodes.motionDepth;
    if (!motionDepth || !audioCtx) return;
    motionDepth.gain.setTargetAtTime(enabled ? 1.8 : 0, audioCtx.currentTime, 0.18);
}

function connectSourceToSpatial(source) {
    if (!spatialChain || !source || !audioSourceNode || !audioCtx || !outputLimiterNode || spatialConnected) return;
    try {
        // Убираем только прямую связь с общим лимитером, затем вставляем пространственную ветвь.
        try { source.disconnect(outputLimiterNode); } catch {}
        source.connect(spatialChain.input);
        spatialChain.output.connect(outputLimiterNode);
        spatialConnected = true;
        console.log('[Spatial] Цепочка подключена перед общим лимитером.');
    } catch (error) {
        console.error('[Spatial] Не удалось подключить эффекты:', error);
        try { source.connect(outputLimiterNode); } catch {}
    }
}

function disconnectSpatialEffects() {
    if (!spatialChain || !compressorNode || !audioCtx || !outputLimiterNode || !spatialConnected) return;
    try {
        compressorNode.disconnect(spatialChain.input);
        spatialChain.output.disconnect(outputLimiterNode);
        compressorNode.connect(outputLimiterNode);
        spatialConnected = false;
        console.log('[Spatial] Обычный стереовыход восстановлен.');
    } catch (error) {
        console.error('[Spatial] Не удалось отключить эффекты:', error);
    }
}
function onTrackSourceCreated(source) {
    audioSourceNode = source;
    if (isSpatialAudio && spatialChain && compressorNode) {
        connectSourceToSpatial(compressorNode);
    }
}

if (spatialToggle) spatialToggle.addEventListener('change', () => setSpatialAudio(spatialToggle.checked, spatialToggle));

if (playerContainer && contextMenu) {
    playerContainer.addEventListener('contextmenu', event => {
        event.preventDefault();
        contextMenu.hidden = false;
        const menuWidth = contextMenu.offsetWidth;
        const menuHeight = contextMenu.offsetHeight;
        const left = Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8));
        const top = Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8));
        contextMenu.style.left = `${left}px`;
        contextMenu.style.top = `${top}px`;
        contextMenu.style.transformOrigin = `${event.clientX > left ? 'right' : 'left'} ${event.clientY > top ? 'bottom' : 'top'}`;
    });
    contextMenu.addEventListener('click', event => event.stopPropagation());
    contextMenu.querySelectorAll('.context-item').forEach(item => {
        item.addEventListener('click', () => {
            if (item.dataset.action === 'spatial') {
                toggleSpatialAudio(item);
                // Оставляем меню открытым на время красной анимации отказа.
                setTimeout(() => { contextMenu.hidden = true; }, 520);
                return;
            }
            if (item.dataset.action === 'ambient') setAmbientMode(!isAmbientMode);
            contextMenu.hidden = true;
        });
    });
    document.addEventListener('click', () => { contextMenu.hidden = true; });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') contextMenu.hidden = true; });
    window.addEventListener('blur', () => { contextMenu.hidden = true; });
}

function updatePlayButtonIcon(playing) {
    playPauseBtn?.classList.toggle('playing', playing);
    if (playIconSVG && pauseIconSVG) {
        playIconSVG.style.display = playing ? 'none' : 'block';
        pauseIconSVG.style.display = playing ? 'block' : 'none';
    }
    updateAlbumCoverState(playing);
}

function setPlaybackState(playing) {
    isPlaying = Boolean(playing);
    playbackDesiredPlaying = Boolean(playing);
    if (!playing) { playbackLoadInProgress = false; clearTimeout(playbackLoadWatchdog); playbackLoadWatchdog = null; }
    updatePlayButtonIcon(playing);
    updateDashboardNowPlaying();
    sendMiniState({ playing });
}

function initWidget() {
    if (widget) return widget; if (!iframeElement) return null;
    if (window.SC && window.SC.Widget) { try { widget = SC.Widget(iframeElement); bindWidgetEvents(); } catch (e) { console.error("Widget Err:", e); } } return widget;
}

function bindWidgetEvents() {
    if (!widget) return;
    widget.bind(SC.Widget.Events.READY, () => applyCurrentVolume());

    widget.bind(SC.Widget.Events.PLAY, () => {
        if (isUsingHls) { try { widget.pause(); } catch {} return; }
        if (isUsingFallback) return;
        // Old PLAY/PAUSE events may arrive after a track has already changed.
        // During the short handoff, the current load callback owns state.
        if (performance.now() < ignoreWidgetProgressUntil) {
            if (!playbackDesiredPlaying) { try { widget.pause(); } catch {} }
            return;
        }
        if (!playbackDesiredPlaying || isRestoredPausedTrack) {
            try { widget.pause(); } catch {}
            isPlaying = false;
            updatePlayButtonIcon(false);
            sendMiniState({ playing: false });
            updateDashboardNowPlaying();
            return;
        }
        isPlaying = true;
        updatePlayButtonIcon(true);
        sendMiniState({ playing: true });
        updateDashboardNowPlaying();
    });

    widget.bind(SC.Widget.Events.PAUSE, () => {
        if (isUsingFallback || isUsingHls) return;
        if (performance.now() < ignoreWidgetProgressUntil) return;
        // During a load the widget may report PAUSE for the previous track.
        // The UI/button already owns the user's intent in this phase.
        if (playbackLoadInProgress) return;
        isPlaying = false;
        playbackDesiredPlaying = false;
        updatePlayButtonIcon(false);
        sendMiniState({ playing: false });
        updateDashboardNowPlaying();
    });

    widget.bind(SC.Widget.Events.FINISH, () => {
        if (isUsingFallback || isUsingHls) return;
        if (performance.now() < Math.max(ignoreWidgetProgressUntil, ignoreWidgetFinishUntil) || playbackLoadInProgress || !playbackDesiredPlaying) return;
        const finishedRequestId = playbackRequestId;
        if (widget._finishTimeout) clearTimeout(widget._finishTimeout);
        widget._finishTimeout = setTimeout(() => {
            if (finishedRequestId !== playbackRequestId || isUsingFallback || isUsingHls || playbackLoadInProgress || !playbackDesiredPlaying || performance.now() < ignoreWidgetFinishUntil) return;
            isPlaying = false;
            playbackDesiredPlaying = false;
            updatePlayButtonIcon(false);
            if (seekbarRange) { seekbarRange.value = 0; forceSliderUpdate(seekbarRange); }
            if (currentTimeText) currentTimeText.innerText = '0:00';
            setPlaybackPositionSeconds(0, true, 'auto');
            sendMiniState({ playing: false, progress: 0, current: 0 });
            playNextTrack(false);
        }, 50);
    });

    widget.bind(SC.Widget.Events.ERROR, () => { void handleSoundCloudWidgetError(); });

    widget.bind(SC.Widget.Events.PLAY_PROGRESS, data => {
        if (isUsingFallback || isUsingHls || performance.now() < ignoreWidgetProgressUntil) return;
        // SoundCloud may deliver one or two queued progress events after pause.
        if (!playbackDesiredPlaying && !playbackLoadInProgress) return;
        const positionMs = Number(data?.currentPosition);
        if (!Number.isFinite(positionMs) || positionMs < 0) return;
        setPlaybackPositionSeconds(positionMs / 1000, true, 'auto');
        if (playbackDesiredPlaying && !playbackLoadInProgress) isPlaying = true;
        if (currentTrackDurationMs > 0) {
            const progress = Math.max(0, Math.min(100, (positionMs / currentTrackDurationMs) * 100));
            if (seekbarRange && document.activeElement !== seekbarRange) {
                seekbarRange.value = String(progress);
                forceSliderUpdate(seekbarRange);
            }
        }
        if (currentTimeText) currentTimeText.innerText = formatTime(positionMs / 1000);
        sendMiniProgress();
        persistPlaybackState();
    });

    if (SC.Widget.Events.SEEK) {
        widget.bind(SC.Widget.Events.SEEK, data => {
            if (isUsingFallback || isUsingHls || !Number.isFinite(data?.currentPosition)) return;
            ignoreWidgetProgressUntil = 0;
            setPlaybackPositionSeconds(data.currentPosition / 1000, true, 'auto');
        });
    }
}

fallbackAudioPlayer.addEventListener('timeupdate', () => {
    if (!isUsingFallback || !fallbackAudioPlayer.duration) return;
    setPlaybackPositionSeconds(fallbackAudioPlayer.currentTime);
    persistPlaybackState();
    const progress = (fallbackAudioPlayer.currentTime / fallbackAudioPlayer.duration) * 100;
    if (seekbarRange) { seekbarRange.value = progress; forceSliderUpdate(seekbarRange); }
    if (currentTimeText) currentTimeText.innerText = formatTime(fallbackAudioPlayer.currentTime);
    if (durationTimeText) durationTimeText.innerText = formatTime(fallbackAudioPlayer.duration);
    sendMiniProgress();
});

fallbackAudioPlayer.addEventListener('ended', () => { if (!isUsingFallback || !fallbackAudioPlayer.ended) return; isPlaying = false; playbackDesiredPlaying = false; updatePlayButtonIcon(false); sendMiniState({ playing: false }); playNextTrack(false); });

function applyPendingSeek() {
    seekApplyRaf = 0;
    if (pendingSeekSeconds === null) return;
    const targetPosition = pendingSeekSeconds;
    pendingSeekSeconds = null;

    if (isUsingHls && Number.isFinite(hlsAudioElement.duration) && hlsAudioElement.duration > 0) {
        hlsAudioElement.currentTime = Math.min(targetPosition, Math.max(0, hlsAudioElement.duration - 0.05));
    } else if (isUsingFallback && Number.isFinite(fallbackAudioPlayer.duration) && fallbackAudioPlayer.duration > 0) {
        fallbackAudioPlayer.currentTime = Math.min(targetPosition, Math.max(0, fallbackAudioPlayer.duration - 0.05));
    } else if (currentTrack?.source === 'spotify' && spotifyEmbedActive && spotifyEmbedController) {
        try { spotifyEmbedController.seek(Math.floor(targetPosition)); } catch (error) { console.warn('[Spotify] Не удалось перемотать трек:', error?.message || error); }
    } else {
        const w = initWidget();
        if (w && currentTrackDurationMs > 0) {
            ignoreWidgetProgressUntil = performance.now() + 450;
            try { w.seekTo(targetPosition * 1000); } catch (error) { console.warn('[Seek] Не удалось перемотать трек:', error?.message || error); }
        }
    }
}

if (seekbarRange) seekbarRange.addEventListener('input', e => {
    const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    forceSliderUpdate(seekbarRange);
    let duration = 0;
    if (isUsingHls && Number.isFinite(hlsAudioElement.duration)) duration = hlsAudioElement.duration;
    else if (isUsingFallback && Number.isFinite(fallbackAudioPlayer.duration)) duration = fallbackAudioPlayer.duration;
    else duration = currentTrackDurationMs / 1000;

    const targetPosition = duration > 0 ? (val / 100) * duration : 0;
    pendingSeekSeconds = targetPosition;
    setPlaybackPositionSeconds(targetPosition, true, 'auto');
    if (currentTimeText && duration > 0) currentTimeText.innerText = formatTime(targetPosition);
    // A range slider can emit hundreds of input events during a drag. Keep the
    // UI responsive and only issue one actual seek per display frame.
    if (!seekApplyRaf) seekApplyRaf = requestAnimationFrame(applyPendingSeek);
});

if (seekbarRange) seekbarRange.addEventListener('change', () => {
    if (seekApplyRaf) { cancelAnimationFrame(seekApplyRaf); seekApplyRaf = 0; }
    applyPendingSeek();
    persistPlaybackState(true, pendingSeekSeconds);
});

function persistVolume() {
    if (!volumeRange) return;
    if (!DB.settings) DB.settings = {};
    DB.settings.volume = getCurrentVolume();
    clearTimeout(volumeSaveTimeout);
    volumeSaveTimeout = setTimeout(() => {
        syncSaveDB().catch(error => console.error('Не удалось сохранить громкость:', error));
    }, 300);
}

let volumeRafId = null;

if (volumeRange) volumeRange.addEventListener('input', () => {
    if (isAmbientMode) setAmbientMode(false);
    
    // Мгновенно обновляем только визуальную полоску
    forceSliderUpdate(volumeRange);
    
    // А тяжелые функции применяем максимум раз в кадр
    if (!volumeRafId) {
        volumeRafId = requestAnimationFrame(() => {
            applyCurrentVolume();
            persistVolume();
            sendMiniState();
            volumeRafId = null;
        });
    }
});

function cancelBoostTimer() {
    if (boostTimer !== null) { clearTimeout(boostTimer); boostTimer = null; }
}

function activateSuperBoost() {
    if (!volumeRange || isSuperBoost) return;
    isSuperBoost = true;
    volumeRange.max = '200';
    volumeRange.classList.add('super-boost-active');
    if (getCurrentVolume() < 100) volumeRange.value = '120';
    if (isAmbientMode) setAmbientMode(false);
    if (volumeTransitionId !== null) { clearInterval(volumeTransitionId); volumeTransitionId = null; }
    applyCurrentVolume();
    forceSliderUpdate(volumeRange);
    persistVolume();
    console.log('[SECRET] Super Boost activated. Maximum volume: 200%.');
}

function resetSuperBoost() {
    if (!volumeRange || !isSuperBoost) return;
    isSuperBoost = false;
    volumeRange.max = '100';
    volumeRange.classList.remove('super-boost-active');
    volumeRange.value = String(Math.min(getCurrentVolume(), 100));
    applyCurrentVolume();
    forceSliderUpdate(volumeRange);
    persistVolume();
    sendMiniState();
    console.log('[SECRET] Super Boost reset. Maximum volume: 100%.');
}

let boostStartX = 0;
let boostStartY = 0;

if (volumeRange) {
    volumeRange.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        boostStartX = event.clientX;
        boostStartY = event.clientY;
        
        cancelBoostTimer();
        boostTimer = setTimeout(() => {
            boostTimer = null;
            if (isSuperBoost) resetSuperBoost();
            else activateSuperBoost();
        }, isSuperBoost ? 3000 : BOOST_THRESHOLD_MS);
    });

    // Если пользователь сдвинул мышь больше, чем на 5 пикселей — отменяем активацию
    volumeRange.addEventListener('pointermove', event => {
        if (boostTimer !== null) {
            const dx = Math.abs(event.clientX - boostStartX);
            const dy = Math.abs(event.clientY - boostStartY);
            if (dx > 5 || dy > 5) {
                cancelBoostTimer();
            }
        }
    });

    volumeRange.addEventListener('pointerleave', cancelBoostTimer);
    window.addEventListener('pointerup', cancelBoostTimer);
    window.addEventListener('pointercancel', cancelBoostTimer);
    window.addEventListener('blur', cancelBoostTimer);
}

if (ambientBtn) ambientBtn.addEventListener('click', () => setAmbientMode(!isAmbientMode));
// --- СКОРОСТЬ (ПЕРЕТАСКИВАЕМОЕ ОКНО) ---
const speedBtn = $('speedBtn');
const speedPopover = $('speedPopover');
const speedSlider = $('speedSlider');
const speedValueDisplay = $('speedValueDisplay');
const speedDragHandle = $('speedDragHandle');
let playbackSpeed = 1.0;
let widgetSpeedApplyTimer = null;

if (speedBtn && speedPopover) {
    // Открытие/закрытие
    speedBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = speedPopover.style.display === 'none';
        speedPopover.style.display = isHidden ? 'block' : 'none';
        
        // Если открываем впервые, ставим по центру экрана
        if (isHidden && speedPopover.style.top === '50%') {
             speedPopover.style.top = '50%';
             speedPopover.style.left = '50%';
             speedPopover.style.transform = 'translate(-50%, -50%)';
        }
    });
    
    document.addEventListener('click', (e) => {
        if (!speedPopover.contains(e.target) && e.target !== speedBtn) {
            speedPopover.style.display = 'none';
        }
    });

    // ЛОГИКА ПЕРЕТАСКИВАНИЯ
    let isDragging = false, startX, startY, startLeft, startTop;

    speedDragHandle.addEventListener('mousedown', (e) => {
        isDragging = true;
        speedDragHandle.style.cursor = 'grabbing';
        startX = e.clientX;
        startY = e.clientY;
        
        const rect = speedPopover.getBoundingClientRect();
        // Переводим из translate(-50%) в фиксированные координаты для удобства
        speedPopover.style.transform = 'none';
        speedPopover.style.left = rect.left + 'px';
        speedPopover.style.top = rect.top + 'px';
        
        startLeft = rect.left;
        startTop = rect.top;
    });

    window.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        speedPopover.style.left = `${startLeft + dx}px`;
        speedPopover.style.top = `${startTop + dy}px`;
    });

    window.addEventListener('mouseup', () => {
        isDragging = false;
        speedDragHandle.style.cursor = 'grab';
    });
}

// Применение скорости
// Вспомогательная функция для обновления заливки слайдера
function forceSliderUpdate(el) {
    if (!el) return;
    const min = Number(el.min) || 0;
    const max = Number(el.max) || 100;
    const val = Number(el.value) || 0;
    const percent = ((val - min) / (max - min)) * 100;
    el.style.setProperty('--range-val', percent + '%');
}

// Применение скорости
async function applySpeed(newSpeed) {
    playbackSpeed = newSpeed;
    
    // Обновляем текст
    if (speedValueDisplay) speedValueDisplay.textContent = playbackSpeed.toFixed(2) + 'x';
    if (speedBtn) {
        speedBtn.textContent = playbackSpeed.toFixed(2) + 'x';
        speedBtn.classList.toggle('active-speed', playbackSpeed !== 1.0);
    }
    
    // Обновляем слайдер и ЕГО ЗАЛИВКУ
    if (speedSlider) {
        speedSlider.value = playbackSpeed;
        forceSliderUpdate(speedSlider); // <-- Вот это чинит полоску
    }

    // Применяем к плееру
    if (isUsingHls && hlsAudioElement) {
        hlsAudioElement.playbackRate = playbackSpeed;
    } else if (isUsingFallback && fallbackAudioPlayer) {
        fallbackAudioPlayer.playbackRate = playbackSpeed;
    } else if (widget && currentTrack?.source === 'soundcloud' && window.vibeAPI?.setWidgetPlaybackRate) {
        clearTimeout(widgetSpeedApplyTimer);
        const speedAtSchedule = playbackSpeed;
        widgetSpeedApplyTimer = setTimeout(() => {
            if (speedAtSchedule === playbackSpeed && !isUsingFallback && !isUsingHls) {
                window.vibeAPI.setWidgetPlaybackRate(speedAtSchedule).catch(() => {});
            }
        }, 120);
    }
}

let speedSliderRaf = 0;
let pendingSpeedValue = 1;
if (speedSlider) {
    speedSlider.addEventListener('input', (e) => {
        pendingSpeedValue = Math.max(0.5, Math.min(2, Number.parseFloat(e.target.value) || 1));
        if (speedValueDisplay) speedValueDisplay.textContent = pendingSpeedValue.toFixed(2) + 'x';
        forceSliderUpdate(speedSlider);
        if (!speedSliderRaf) {
            speedSliderRaf = requestAnimationFrame(() => {
                speedSliderRaf = 0;
                applySpeed(pendingSpeedValue);
            });
        }
    });
    speedSlider.addEventListener('change', () => applySpeed(pendingSpeedValue));
}

document.querySelectorAll('.speed-preset').forEach(btn => {
    btn.addEventListener('click', () => applySpeed(parseFloat(btn.dataset.speed)));
});
if (playPauseBtn) playPauseBtn.addEventListener('click', async () => {
    if (!currentTrack) return;

    const shouldPlay = playbackLoadInProgress ? !playbackDesiredPlaying : !isPlaying;
    playbackDesiredPlaying = shouldPlay;
    isRestoredPausedTrack = !shouldPlay;

    // Freeze the widget clock before changing state so lyric sync doesn't jump
    // forward while paused or restart from an old progress callback.
    setPlaybackPositionSeconds(getPlaybackPositionSeconds(), true, 'auto');

    if (!shouldPlay) {
        const spotifyFrame = $('spotifyEmbedFrame');
        if (spotifyEmbedActive && spotifyEmbedController) {
            try { spotifyEmbedController.pause(); } catch {}
        } else if (currentTrack.source === 'spotify' && spotifyFrame && spotifyFrame.src.includes('open.spotify.com/embed/track/')) {
            const id = getSpotifyTrackId(currentTrack.url);
            if (id) spotifyFrame.src = `https://open.spotify.com/embed/track/${id}?theme=0&autoplay=0`;
        }
        try { fallbackAudioPlayer.pause(); } catch {}
        try { hlsAudioElement.pause(); } catch {}
        try { if (widget) widget.pause(); } catch {}
        isPlaying = false;
        updatePlayButtonIcon(false);
        sendMiniState({ playing: false });
        updateDashboardNowPlaying();
        void persistPlaybackState(true);
        return;
    }

    if (playbackLoadInProgress) {
        // The currently-loading track will observe playbackDesiredPlaying just
        // before it starts. Do not race its shared Audio element here.
        isPlaying = true;
        updatePlayButtonIcon(true);
        sendMiniState({ playing: true });
        return;
    }

    if (isUsingHls) {
        if (audioCtx && audioCtx.state === 'suspended') {
            try { await audioCtx.resume(); } catch (e) {}
        }
        if (!playbackDesiredPlaying) return;
        try {
            hlsAudioElement.playbackRate = playbackSpeed;
            await hlsAudioElement.play();
            isPlaying = true;
            setPlaybackPositionSeconds(hlsAudioElement.currentTime || 0, true, 'auto');
            updatePlayButtonIcon(true);
            sendMiniState({ playing: true });
        } catch (err) {
            console.error('[HLS] Ошибка play:', err);
            isPlaying = false;
            updatePlayButtonIcon(false);
        }
        return;
    }

    if (isUsingFallback) {
        if (audioCtx && audioCtx.state === 'suspended') {
            try { await audioCtx.resume(); } catch (e) {}
        }
        if (!playbackDesiredPlaying) return;
        try {
            await fallbackAudioPlayer.play();
            if (!playbackDesiredPlaying) { fallbackAudioPlayer.pause(); return; }
            isPlaying = true;
            setPlaybackPositionSeconds(fallbackAudioPlayer.currentTime || 0, true, 'auto');
            updatePlayButtonIcon(true);
            sendMiniState({ playing: true });
        } catch (err) {
            console.error('[Fallback] Ошибка play:', err);
            isPlaying = false;
            updatePlayButtonIcon(false);
        }
        return;
    }

    // Spotify embeds are reloaded with autoplay off/on as a safe fallback when
    // no local media source is active; SoundCloud uses its widget API directly.
    const spotifyFrame = $('spotifyEmbedFrame');
    if (currentTrack.source === 'spotify' && spotifyEmbedActive && spotifyEmbedController) {
        try { spotifyEmbedController.play(); } catch (error) { console.warn('[Spotify] Не удалось продолжить:', error?.message || error); }
        isPlaying = true;
        updatePlayButtonIcon(true);
        sendMiniState({ playing: true });
        return;
    }
    if (currentTrack.source === 'spotify' && spotifyFrame && spotifyFrame.src.includes('open.spotify.com/embed/track/')) {
        const id = getSpotifyTrackId(currentTrack.url);
        if (id) spotifyFrame.src = `https://open.spotify.com/embed/track/${id}?theme=0&autoplay=1`;
        isPlaying = true;
        updatePlayButtonIcon(true);
        sendMiniState({ playing: true });
        return;
    }

    const w = initWidget();
    if (w) {
        try { w.play(); } catch (error) { console.warn('[Widget] Не удалось продолжить:', error?.message || error); }
        isPlaying = true;
        setPlaybackPositionSeconds(getPlaybackPositionSeconds(), false);
        updatePlayButtonIcon(true);
        sendMiniState({ playing: true });
    }
});


// Tracks already processed by Smart Fallback: prevents recursive replacement loops.
const smartFallbackTriedTracks = new WeakSet();
// URLs already attempted with the SoundCloud widget. If that widget errors, we try a direct
// progressive stream or another candidate, but never bounce between widget and HTML Audio forever.
const soundCloudWidgetAttemptedUrls = new Set();
function markSoundCloudWidgetAttempt(url) {
    const key = String(url || '').trim();
    if (!key) return;
    soundCloudWidgetAttemptedUrls.add(key);
    // Avoid unbounded growth during long sessions.
    if (soundCloudWidgetAttemptedUrls.size > 500) {
        soundCloudWidgetAttemptedUrls.delete(soundCloudWidgetAttemptedUrls.values().next().value);
    }
}
function isHlsStreamUrl(url) {
    try { return new URL(String(url || '')).pathname.toLowerCase().endsWith('.m3u8'); }
    catch { return false; }
}
async function playFallback(track, requestId = playbackRequestId, startPosition = 0, autoPlay = true, preserveCurrentPlayback = false) {
    if (requestId !== playbackRequestId) return false;
    const requestWantsPlayback = () => wantsPlaybackRequest(requestId);
    clearTimeout(fallbackRetryTimeout);
    // В начале playTrack или перед загрузкой трека в виджет
if (widget) {
    try { widget.setVolume(getEffectiveVolume()); } catch (e) {}
}
    // Если умный фоллбэк не сработал, пробуем получить прямой поток
    let preservedWidgetPaused = false;
    if (!preserveCurrentPlayback) {
        if (widget) widget.pause();
        fallbackAudioPlayer.pause();
    }

    const streams = [];
    let lastError = null;

    if (track.source === 'saavn' && track.url) streams.unshift(track.url);

    let soundCloudSource = null;
    try {
        const urlKey = String(track.url || '');
        const excludeUrl = track.source === 'soundcloud' && soundCloudWidgetAttemptedUrls.has(urlKey) ? track.url : undefined;
        const isExactSoundCloudTrack = track.source === 'soundcloud'
            && /^https?:\/\/(?:www\.)?soundcloud\.com\//i.test(String(track.url || ''))
            && !/\/(?:search|sets)\b/i.test(new URL(track.url).pathname);
        const streamLookup = isExactSoundCloudTrack ? track.url : (track.fallbackQuery || `${track.author} - ${track.title}`);
        soundCloudSource = await window.vibeAPI.getFallbackPlaybackSource(streamLookup, excludeUrl);
        if (!soundCloudSource && isExactSoundCloudTrack) {
            const fallbackQuery = track.fallbackQuery || `${track.searchArtist || track.author} - ${track.title}`;
            soundCloudSource = await window.vibeAPI.getFallbackPlaybackSource(fallbackQuery, track.url);
        }
    } catch (error) {
        lastError = error;
    }
    if (requestId !== playbackRequestId) return false;

    // An exact SoundCloud URL gets first chance; searching first can replace it
    // with an unrelated upload and delays every track switch.
    if (!soundCloudSource && streams.length === 0 && !smartFallbackTriedTracks.has(track) &&
        (track.source === 'soundcloud' || track.source === 'deezer' || track.source === 'saavn' || track.source === 'spotify' || track.isFallbackOnly || (track.url && track.url.includes('/search?q=')))) {
        try {
            const cTitle = cleanTrackTitle(track.title);
            const cAuthor = cleanTrackTitle(track.searchArtist || track.author);
            console.log(`[Smart Fallback] Ищем точное совпадение: "${cAuthor} - ${cTitle}" (EQ:${eqEnabled})`);
            const scTrack = await window.vibeAPI.findSoundCloudOriginal(cAuthor, cTitle);

            if (scTrack && scTrack.url && scTrack.url !== track.url && requestId === playbackRequestId) {
                console.log('[Smart Fallback] Найдена версия с подходящим названием и исполнителем.');
                const newTrack = {
                    ...track,
                    ...scTrack,
                    source: 'soundcloud',
                    isFallbackOnly: false,
                    fallbackQuery: `${scTrack.searchArtist || scTrack.author || track.searchArtist || track.author} - ${scTrack.title || track.title}`.trim()
                };
                smartFallbackTriedTracks.add(newTrack);
                currentQueue = currentQueue.map(queuedTrack => queuedTrack.url === track.url ? newTrack : queuedTrack);
                originalQueue = originalQueue.map(queuedTrack => queuedTrack.url === track.url ? newTrack : queuedTrack);
                currentTrack = newTrack;
                renderQueue();
                if (nowPlayingText) nowPlayingText.innerHTML = `<b style="font-size:15px;">${escapeHtml(newTrack.title)}</b><div style="font-size:13px;color:var(--accent-color);margin-top:2px;">${escapeHtml(newTrack.author)}</div>`;
                updateAlbumCover(newTrack);
                if (typeof updateNowPlayingLikeBtn === 'function') updateNowPlayingLikeBtn();
                return await playTrack(newTrack, startPosition, autoPlay, preserveCurrentPlayback);
            }
        } catch (error) {
            console.warn('[Smart Fallback] Не удалось найти другую версию:', error?.message || error);
        }
    }

    if (soundCloudSource?.url && !streams.some(source => (typeof source === 'string' ? source : source.url) === soundCloudSource.url)) streams.push(soundCloudSource);
    if (!streams.length && !lastError) lastError = new Error('Не найден ни один доступный аудиопоток');

    for (const streamSource of streams) {
        if (requestId !== playbackRequestId) return false;
        try {
            const stream = typeof streamSource === 'string' ? streamSource : streamSource.url;
            if (streamSource?.protocol === 'hls' || isHlsStreamUrl(stream)) {
                const started = await playHlsStream(stream, { requestId, startPosition, autoPlay: requestWantsPlayback() });
                if (requestId !== playbackRequestId) return false;
                if (!started) throw new Error('Не удалось запустить HLS-поток');
                isPlaying = requestWantsPlayback();
                updatePlayButtonIcon(isPlaying);
                if (playPauseBtn) playPauseBtn.disabled = false;
                sendMiniState({ playing: isPlaying });
                updateDashboardNowPlaying();
                return true;
            }

            fallbackAudioPlayer.pause();
            fallbackAudioPlayer.removeAttribute('src');
            fallbackAudioPlayer.load(); 
            
            fallbackAudioPlayer.crossOrigin = 'anonymous';
            fallbackAudioPlayer.src = stream;

            await new Promise((resolve, reject) => {
                if (requestId !== playbackRequestId) { resolve(); return; }
                if (fallbackAudioPlayer.readyState >= 3) { resolve(); return; }
                let timeoutId;
                const cleanup = () => {
                    clearTimeout(timeoutId);
                    fallbackAudioPlayer.removeEventListener('canplay', onCanPlay);
                    fallbackAudioPlayer.removeEventListener('error', onError);
                };
                const onCanPlay = () => { cleanup(); resolve(); };
                const onError = () => { cleanup(); reject(new Error(`Аудиоформат не поддерживается (код ${fallbackAudioPlayer.error?.code})`)); };
                timeoutId = setTimeout(() => { cleanup(); reject(new Error('Истекло время ожидания')); }, 12000);
                fallbackAudioPlayer.addEventListener('canplay', onCanPlay, { once: true });
                fallbackAudioPlayer.addEventListener('error', onError, { once: true });
                fallbackAudioPlayer.load();
                if (fallbackAudioPlayer.readyState >= 3) onCanPlay();
            });

            if (requestId !== playbackRequestId) return false;

            if (startPosition > 0) {
                const duration = fallbackAudioPlayer.duration;
                fallbackAudioPlayer.currentTime = Number.isFinite(duration) ? Math.min(startPosition, Math.max(0, duration - 0.1)) : startPosition;
            }

            if (Number.isFinite(fallbackAudioPlayer.duration)) {
                if (durationTimeText) durationTimeText.innerText = formatTime(fallbackAudioPlayer.duration);
                if (seekbarRange) {
                    seekbarRange.value = String(fallbackAudioPlayer.duration > 0 ? (fallbackAudioPlayer.currentTime / fallbackAudioPlayer.duration) * 100 : 0);
                    forceSliderUpdate(seekbarRange);
                }
            }

            if (requestId !== playbackRequestId) return false;
            isUsingFallback = true;
            isRestoredPausedTrack = !requestWantsPlayback();
            fallbackAudioPlayer.playbackRate = playbackSpeed;
            applyCurrentVolume();

            const audioProcessingRequested = eqEnabled || isNormalizerEnabled || isSpatialAudio;
            if (audioProcessingRequested && !initEqualizer()) {
                throw new Error('Не удалось инициализировать аудиообработку');
            }
            if (requestWantsPlayback()) {
                if (audioCtx && audioCtx.state === 'suspended') await audioCtx.resume();
                if (requestId !== playbackRequestId) return false;
                if (!requestWantsPlayback()) { fallbackAudioPlayer.pause(); }
                else {
                    if (preserveCurrentPlayback && widget) { widget.pause(); preservedWidgetPaused = true; }
                    await fallbackAudioPlayer.play();
                    if (requestId !== playbackRequestId) return false;
                    if (!requestWantsPlayback()) fallbackAudioPlayer.pause();
                }
            } else {
                fallbackAudioPlayer.pause();
            }

            if (requestId !== playbackRequestId) return false;
            isPlaying = requestWantsPlayback() && !fallbackAudioPlayer.paused;
            if (track.isPreview && stream === track.url) showPreviewWarning(track);
            updatePlayButtonIcon(isPlaying);
            if (playPauseBtn) playPauseBtn.disabled = false;
            sendMiniState({ playing: isPlaying });
            updateDashboardNowPlaying();
            return true;

        } catch (error) {
            // A stale request shares the same HTMLAudioElement with the new
            // request. It must never pause/remove the new track's source.
            if (requestId !== playbackRequestId) return false;
            lastError = error;
            if (!String(error?.message || '').includes('истекло время') && !String(error?.message || '').includes('код 4')) {
                console.warn(`[Fallback] Источник недоступен, пробую следующий.`);
            }
            fallbackAudioPlayer.pause();
            fallbackAudioPlayer.removeAttribute('src');
            fallbackAudioPlayer.load();
            isUsingFallback = false;
        }
    }

    // Резервный вариант через виджет, если вообще ничего не вышло
    if (track.source === 'soundcloud' && track.url && requestId === playbackRequestId && (!soundCloudWidgetAttemptedUrls.has(String(track.url)) || preserveCurrentPlayback)) {
        const w = initWidget();
        if (w) {
            markSoundCloudWidgetAttempt(track.url);
            try {
                fallbackAudioPlayer.pause();
                fallbackAudioPlayer.removeAttribute('src');
                fallbackAudioPlayer.load();
                isUsingFallback = false;
                isRestoredPausedTrack = !autoPlay;
                console.log('[PlayTrack] Loading widget with intent:', requestWantsPlayback());
                w.load(track.url, {
                    auto_play: false,
                    show_artwork: false,
                    callback: () => {
                        if (requestId !== playbackRequestId) return;
                        applyCurrentVolume();
                        if (startPosition > 0) {
                            w.seekTo(startPosition * 1000);
                            setPlaybackPositionSeconds(startPosition);
                        }
                        w.getDuration(durationMs => {
                            if (requestId !== playbackRequestId) return;
                            currentTrackDurationMs = durationMs || 0;
                            if (durationTimeText) durationTimeText.innerText = formatTime(currentTrackDurationMs / 1000);
                        });
                        if (requestWantsPlayback()) w.play();
                        else w.pause();
                    }
                });
                isPlaying = requestWantsPlayback();
                updatePlayButtonIcon(isPlaying);
                if (playPauseBtn) playPauseBtn.disabled = false;
                sendMiniState({ playing: isPlaying });
                updateDashboardNowPlaying();
                return true;
            } catch (widgetError) {
                console.warn('[Fallback] SoundCloud widget fallback failed:', widgetError?.message || widgetError);
            }
        }
    }

    if (lastError) console.warn('[Fallback] Не удалось запустить трек после всех доступных попыток.', lastError.message || lastError);
    if (requestId !== playbackRequestId) return false;
    
    if (preserveCurrentPlayback) {
        if (preservedWidgetPaused && widget) { isUsingFallback = false; widget.play(); }
        return false;
    }

    isUsingFallback = false;
    updatePlayButtonIcon(false); 
    isPlaying = false; 
    return false;
}

async function handleSoundCloudWidgetError() {
    if (isUsingHls || isUsingFallback || currentTrack?.source !== 'soundcloud') return;

    const requestId = playbackRequestId;
    if (widgetErrorFallbackRequestId === requestId) return;
    widgetErrorFallbackRequestId = requestId;

    const failedTrack = currentTrack;
    const startPosition = getPlaybackPositionSeconds();
    console.warn(`[SoundCloud] Widget не смог воспроизвести "${failedTrack.title}", пробую найти другой источник.`);

    try {
        const recovered = await playFallback(failedTrack, requestId, startPosition, playbackDesiredPlaying);
        if (requestId !== playbackRequestId) return;
        if (recovered) return;
        playbackDesiredPlaying = false;
        isPlaying = false;
        updatePlayButtonIcon(false);
        sendMiniState({ playing: false });
        showAudioEffectsNotice(`Не удалось воспроизвести "${failedTrack.title}". Попробуйте другой трек.`);
    } catch (error) {
        if (requestId !== playbackRequestId) return;
        console.error('[SoundCloud] Не удалось запустить fallback после ошибки виджета:', error);
        playbackDesiredPlaying = false;
        isPlaying = false;
        updatePlayButtonIcon(false);
        sendMiniState({ playing: false });
        showAudioEffectsNotice(`Не удалось воспроизвести "${failedTrack.title}". Попробуйте другой трек.`);
    } finally {
        if (requestId === playbackRequestId) {
            playbackLoadInProgress = false;
            clearTimeout(playbackLoadWatchdog);
            playbackLoadWatchdog = null;
        }
    }
}

function showAudioEffectsNotice(message) {
    let notice = document.getElementById('wavelyAudioEffectsNotice');
    if (!notice) {
        notice = document.createElement('div');
        notice.id = 'wavelyAudioEffectsNotice';
        notice.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:100000;max-width:min(600px,90vw);padding:11px 16px;border-radius:12px;background:rgba(18,22,32,.94);border:1px solid rgba(255,255,255,.18);color:#f1f5f9;font:500 13px/1.45 system-ui,sans-serif;box-shadow:0 10px 35px rgba(0,0,0,.35);text-align:center;pointer-events:none;';
        document.body.appendChild(notice);
    }
    notice.textContent = message;
    notice.style.opacity = '1';
    clearTimeout(notice._hideTimer);
    notice._hideTimer = setTimeout(() => { if (notice.isConnected) { notice.style.transition = 'opacity .25s ease'; notice.style.opacity = '0'; } }, 5200);
}

function showPreviewWarning(track) {
    const warning = document.createElement('div');
    warning.style.cssText = 'position:fixed;top:20px;right:20px;background:rgba(255,165,0,0.9);color:#fff;padding:12px 20px;border-radius:8px;font-size:13px;font-weight:600;z-index:99999;max-width:300px;';
    const heading = document.createElement('div');
    heading.textContent = '⚠️ Доступно только превью';
    heading.style.marginBottom = '4px';
    const details = document.createElement('div');
    details.textContent = `"${track.title}" — 30 сек`;
    details.style.cssText = 'font-size:11px;opacity:0.9;';
    warning.append(heading, details);
    document.body.appendChild(warning);
    setTimeout(() => {
        warning.style.opacity = '0';
        warning.style.transition = 'opacity 0.3s';
        setTimeout(() => warning.remove(), 300);
    }, 3000);
}

async function playTrack(track, startPosition = 0, autoPlay = true, preserveCurrentPlayback = false, preferredElement = null) {
    if (!isPlayableTrack(track)) return false;
    if (!track.source && isSoundCloudTrackUrl(track.url)) track = { ...track, source: 'soundcloud' };
    // Invalidate previous async loads synchronously, before AudioContext.resume,
    // database writes or any other await. The old order allowed two requests to
    // claim the shared HTMLAudioElement out of order.
    const requestId = ++playbackRequestId;
    clearTimeout(playbackLoadWatchdog);
    playbackDesiredPlaying = Boolean(autoPlay);
    playbackLoadInProgress = true;
    const finishLoad = () => {
        if (requestId !== playbackRequestId) return;
        playbackLoadInProgress = false;
        clearTimeout(playbackLoadWatchdog);
        playbackLoadWatchdog = null;
    };
    playbackLoadWatchdog = setTimeout(() => {
        if (requestId === playbackRequestId) { playbackLoadInProgress = false; playbackLoadWatchdog = null; }
    }, 12000);
    if (currentTrack && currentTrack.source === 'spotify' && currentTrack.url !== track.url) {
        if (spotifyEmbedActive && spotifyEmbedController) {
            try { spotifyEmbedController.pause(); } catch {}
            spotifyEmbedActive = false;
        }
        const oldSpotifyFrame = $('spotifyEmbedFrame');
        if (oldSpotifyFrame && oldSpotifyFrame.src.includes('open.spotify.com/embed/track/')) oldSpotifyFrame.src = 'about:blank';
    }
    // Ignore late events produced by the track being replaced.
    ignoreWidgetProgressUntil = performance.now() + 700;
    ignoreWidgetFinishUntil = performance.now() + 1_400;
    if (seekApplyRaf) { cancelAnimationFrame(seekApplyRaf); seekApplyRaf = 0; }
    pendingSeekSeconds = null;
    currentTrack = track;
    if (preferredElement?.isConnected) {
        document.querySelector('.track-card.playing, .track-item.playing')?.classList.remove('playing');
        preferredElement.classList.add('playing');
    }

    // 1. Сброс HLS-плеера
    isUsingHls = false;
    currentHlsUrl = null;
    if (hlsAudioElement) {
        hlsAudioElement.pause();
        hlsAudioElement.removeAttribute('src');
        hlsAudioElement.load();
    }
    if (hlsInstance) {
        hlsInstance.destroy();
        hlsInstance = null;
    }

    if (autoPlay && audioCtx && audioCtx.state === 'suspended') {
        try { await audioCtx.resume(); } catch (error) { console.warn('[Audio] Не удалось возобновить AudioContext:', error); }
    }
    if (requestId !== playbackRequestId) return false;
    resetNormalizerGain();
    
    const spotifyTrackId = track.source === 'spotify' ? getSpotifyTrackId(track.url) : null;
    const spotifyContainer = $('spotifyPlayerContainer');
    const spotifyFrame = $('spotifyEmbedFrame');
    const playerWrapper = $('playerWrapper');
    
    const needsAudioGraph = eqEnabled || isNormalizerEnabled || isSpatialAudio || (playbackSpeed !== 1.0);
    
    if (!spotifyTrackId || !spotifyContainer || !spotifyFrame || needsAudioGraph) hideSpotifyPlayer();
    
    updateAlbumCover(track);
    setPlaybackPositionSeconds(startPosition, false);
    if (queueModal && queueModal.style.display === 'flex') renderQueue();
    
    isPlaying = playbackDesiredPlaying;
    isUsingFallback = false;
    isRestoredPausedTrack = !playbackDesiredPlaying;
    
    if (playPauseBtn) playPauseBtn.disabled = false;
    persistPlaybackState(true, startPosition);
    currentTrackDurationMs = 0;
    clearTimeout(fallbackRetryTimeout);
    
    window.vibeAPI.updateDiscordPresence(playbackDesiredPlaying ? { title: track.title, author: track.author } : null).catch(error => console.error('Не удалось обновить Discord статус:', error));
    
    if (!preserveCurrentPlayback) {
        try { fallbackAudioPlayer.pause(); } catch {}
        try { if (widget) widget.pause(); } catch {}
    }
    
    if (!preferredElement?.isConnected) {
        document.querySelectorAll('.track-card, .track-item').forEach(el => { 
            if (el._trackData && el._trackData.url === track.url) el.classList.add('playing'); 
            else el.classList.remove('playing'); 
        });
    }
    
    try { 
        if (currentUser && DB.users[currentUser]) { 
            const u = DB.users[currentUser]; 
            if (!u.history) u.history = []; 
            u.history = u.history.filter(t => t && t.url !== track.url); 
            u.history.unshift({...track, playedAt: Date.now()}); 
            if (u.history.length > 100) u.history.pop(); 
            scheduleDatabaseSave();
            updateDashboardStats(); 
        } 
    } catch (e) { console.error('[Playback] Не удалось обновить историю:', e); }
    
    if (requestId !== playbackRequestId) return false;
    
    fetchAndShowLyrics(track);
    
    if (nowPlayingText) nowPlayingText.innerHTML = `<b style="font-size:15px;">${escapeHtml(track.title)}</b><div style="font-size:13px;color:var(--accent-color);margin-top:2px;">${escapeHtml(track.author)}</div>`;
    updateNowPlayingLikeBtn();
    updatePlayButtonIcon(playbackDesiredPlaying);
    updateDashboardNowPlaying();
    
    if (currentTimeText) currentTimeText.innerText = formatTime(startPosition); 
    if (durationTimeText) durationTimeText.innerText = '0:00'; 
    if (seekbarRange) { seekbarRange.value = 0; forceSliderUpdate(seekbarRange); }
    
    if (dynamicBgEnabled && track.artwork) setDynamicBackground(track.artwork);
    
    // --- SPOTIFY IFRAME ---
    if (spotifyTrackId && spotifyContainer && spotifyFrame && !needsAudioGraph) {
        if (widget) widget.pause();
        fallbackAudioPlayer.pause();
        isUsingFallback = false;
        spotifyContainer.style.display = 'block';
        playerWrapper?.classList.add('spotify-playing');
        spotifyEmbedActive = false;
        const spotifyController = await ensureSpotifyEmbedController(spotifyTrackId);
        if (requestId !== playbackRequestId) return false;
        const spotifyMount = $('spotifyEmbedMount');
        if (spotifyController && spotifyMount) {
            spotifyFrame.style.display = 'none';
            spotifyFrame.src = 'about:blank';
            spotifyMount.style.display = 'block';
            try {
                spotifyController.loadEntity(`spotify:track:${spotifyTrackId}`, false, Math.floor(Math.max(0, startPosition)));
                setPlaybackPositionSeconds(startPosition, false);
                if (startPosition > 0) {
                    try { spotifyController.seek(Math.floor(startPosition)); } catch (error) {
                        console.warn('[Spotify] Embed не принял начальную позицию, применена точка запуска:', error?.message || error);
                    }
                }
                spotifyEmbedActive = true;
                if (playbackDesiredPlaying) spotifyController.play();
                else spotifyController.pause();
            } catch (error) {
                console.warn('[Spotify] Не удалось восстановить позицию через Embed API:', error?.message || error);
                spotifyEmbedActive = false;
                spotifyMount.style.display = 'none';
                spotifyFrame.style.display = 'block';
                spotifyFrame.src = `https://open.spotify.com/embed/track/${spotifyTrackId}?theme=0&autoplay=${playbackDesiredPlaying ? 1 : 0}`;
            }
        } else {
            if (spotifyMount) spotifyMount.style.display = 'none';
            spotifyFrame.style.display = 'block';
            spotifyFrame.src = `https://open.spotify.com/embed/track/${spotifyTrackId}?theme=0&autoplay=${playbackDesiredPlaying ? 1 : 0}`;
        }
        if (playPauseBtn) playPauseBtn.disabled = false;
        isPlaying = playbackDesiredPlaying;
        sendMiniState({ playing: playbackDesiredPlaying });
        finishLoad();
        return true;
    }
    
    // --- SOUNDCLOUD HLS ---
    if (track.source === 'soundcloud' && needsAudioGraph) {
        const w = initWidget();
        if (w) {
            try { w.setVolume(0); } catch(e){}
            w.load(track.url, { auto_play: false, show_artwork: false, callback: () => {
                if (requestId !== playbackRequestId) return;
                if (playbackDesiredPlaying) w.play(); else w.pause();
                finishLoad();
            }});
            return;
        }
    }
    
    // --- FALLBACK / ДРУГИЕ ИСТОЧНИКИ ---
    if (needsAudioGraph || track.source === 'deezer' || track.source === 'saavn' || track.isFallbackOnly || (track.url && track.url.includes('/search?q='))) {
        const processed = await playFallback(track, requestId, startPosition, playbackDesiredPlaying, preserveCurrentPlayback);
        if (requestId !== playbackRequestId) return false;
        if (processed) { finishLoad(); return true; }

        if (track.source === 'spotify' && spotifyTrackId && requestId === playbackRequestId) {
            hideSpotifyPlayer();
            if (spotifyContainer && spotifyFrame) {
                spotifyContainer.style.display = 'block';
                playerWrapper?.classList.add('spotify-playing');
                spotifyFrame.src = `https://open.spotify.com/embed/track/${spotifyTrackId}?theme=0&autoplay=${playbackDesiredPlaying ? 1 : 0}`;
            }
            isUsingFallback = false;
            isPlaying = playbackDesiredPlaying;
            updatePlayButtonIcon(playbackDesiredPlaying);
            if (playPauseBtn) playPauseBtn.disabled = false;
            showAudioEffectsNotice('Для этого трека Spotify не удалось получить прямой поток.');
            sendMiniState({ playing: playbackDesiredPlaying });
            finishLoad();
            return true;
        }
        finishLoad();
        return false;
    }
    
    // Обычное воспроизведение через виджет
    const w = initWidget();
    if (!w) {
        const fallbackResult = await playFallback(track, requestId, startPosition, playbackDesiredPlaying, preserveCurrentPlayback);
        if (requestId === playbackRequestId) finishLoad();
        return fallbackResult;
    }
    try {
        markSoundCloudWidgetAttempt(track.url);
        w.load(track.url, {
            auto_play: false,
            show_artwork: false,
            callback: () => {
                applyCurrentVolume();
                if (startPosition > 0) {
                    w.seekTo(startPosition * 1000);
                    setPlaybackPositionSeconds(startPosition);
                }
                if (requestId !== playbackRequestId) return;
                if (playbackDesiredPlaying) {
                    w.play();
                    isPlaying = true;
                    updatePlayButtonIcon(true);
                } else {
                    w.pause();
                    const confirmPaused = attempt => {
                        if (requestId !== playbackRequestId) return;
                        w.isPaused(paused => {
                            if (paused) {
                                isPlaying = false;
                                updatePlayButtonIcon(false);
                                if (playPauseBtn) playPauseBtn.disabled = false;
                                sendMiniState({ playing: false });
                                updateDashboardNowPlaying();
                            } else if (attempt < 10) {
                                w.pause();
                                setTimeout(() => confirmPaused(attempt + 1), 100);
                            }
                        });
                    };
                    confirmPaused(0);
                }
                w.getDuration(durationMs => {
                    if (requestId !== playbackRequestId) return;
                    currentTrackDurationMs = durationMs || 0;
                    if (durationTimeText) durationTimeText.innerText = formatTime(currentTrackDurationMs / 1000);
                    if (seekbarRange && currentTrackDurationMs > 0) {
                        seekbarRange.value = String((startPosition * 1000 / currentTrackDurationMs) * 100);
                        forceSliderUpdate(seekbarRange);
                    }
                });
            }
        });
        applyCurrentVolume();
        isPlaying = playbackDesiredPlaying;
        sendMiniState({ playing: playbackDesiredPlaying });
        if (!playbackDesiredPlaying) w.pause();
        // `load` finishes asynchronously; the callback owns the eventual state.
    } catch (err) {
        if (requestId !== playbackRequestId) return false;
        if (!playbackDesiredPlaying && playPauseBtn) playPauseBtn.disabled = false;
        await playFallback(track, requestId, startPosition, playbackDesiredPlaying, preserveCurrentPlayback);
    } finally {
        // Keep the pending flag while asynchronous widget loading is in flight;
        // use a short bounded handoff so fast user clicks are applied to it.
        if (requestId === playbackRequestId) {
            setTimeout(() => finishLoad(), 450);
        }
    }
}


function getBgFilterString() { const b = Number(bgBlur?.value ?? 0), s = Number(bgSat?.value ?? 100); return (dynamicBgEnabled && lastDynamicArt) ? `blur(${b}px) saturate(${s}%) brightness(0.50)` : `blur(${b}px) saturate(${s}%)`; }
let filterRafId = null;

function applyFilters() {
    if (filterRafId) return; // Если уже запланировано обновление, пропускаем
    
    filterRafId = requestAnimationFrame(() => {
        const filterStr = getBgFilterString();
        const vig = Number(bgVig?.value ?? 0);
        const isDynamic = dynamicBgEnabled && !!lastDynamicArt;
        const transform = isDynamic ? 'scale(1.15)' : 'none';

        [bgLayer, bgLayer2].forEach(layer => { 
            if (!layer) return; 
            if (layer.style.filter !== filterStr) layer.style.setProperty('filter', filterStr); 
            if (layer.style.transform !== transform) layer.style.setProperty('transform', transform); 
        });

        if (vignetteLayer) {
            const background = `radial-gradient(circle, transparent 40%, rgba(0,0,0,${vig / 100}) 150%)`;
            if (vignetteLayer.style.background !== background) vignetteLayer.style.background = background;
        }

        // Обновляем текстовые значения рядом с ползунками
        if (valBlur) valBlur.innerText = `${bgBlur.value}px`;
        if (valSat) valSat.innerText = `${bgSat.value}%`;
        if (valVig) valVig.innerText = `${bgVig.value}%`;

        if (!DB.settings) DB.settings = {}; 
        if (bgBlur) DB.settings.blur = bgBlur.value; 
        if (bgSat) DB.settings.sat = bgSat.value; 
        if (bgVig) DB.settings.vig = bgVig.value; 
        
        scheduleDatabaseSave();
        
        filterRafId = null;
    });
}


function loadFilters() { if (bgBlur) { bgBlur.value = DB.settings?.blur || '0'; forceSliderUpdate(bgBlur); } if (bgSat) { bgSat.value = DB.settings?.sat || '100'; forceSliderUpdate(bgSat); } if (bgVig) { bgVig.value = DB.settings?.vig || '0'; forceSliderUpdate(bgVig); } applyFilters(); }
if (bgBlur) bgBlur.addEventListener('input', () => { forceSliderUpdate(bgBlur); applyFilters(); });
if (bgSat) bgSat.addEventListener('input', () => { forceSliderUpdate(bgSat); applyFilters(); });
if (bgVig) bgVig.addEventListener('input', () => { forceSliderUpdate(bgVig); applyFilters(); });
function setDynamicBackground(artworkUrl) {
    if (!dynamicBgEnabled || !artworkUrl || artworkUrl === lastDynamicArt || !bgLayer || !bgLayer2) return;
    lastDynamicArt = artworkUrl;
    const swapToken = ++dynamicBgSwapToken;
    clearTimeout(dynamicBgSwapTimer);
    bgLayer2.style.backgroundImage = `url("${artworkUrl}")`;
    bgLayer2.style.setProperty('filter', getBgFilterString());
    bgLayer2.style.setProperty('transform', 'scale(1.15)');
    bgLayer2.style.opacity = '0';
    requestAnimationFrame(() => {
        if (swapToken !== dynamicBgSwapToken) return;
        bgLayer2.style.opacity = '1';
        bgLayer.style.opacity = '0';
    });
    dynamicBgSwapTimer = setTimeout(() => {
        if (swapToken !== dynamicBgSwapToken) return;
        bgLayer.style.backgroundImage = bgLayer2.style.backgroundImage;
        bgLayer.style.setProperty('filter', getBgFilterString());
        bgLayer.style.setProperty('transform', 'scale(1.15)');
        bgLayer.style.opacity = '1';
        bgLayer2.style.opacity = '0';
        document.body.classList.add('dynamic-bg-active', 'has-custom-bg');
        updateIconColor();
        dynamicBgSwapTimer = null;
    }, 900);
    updateIconColor();
}


function clearDynamicBackground() {
    clearTimeout(dynamicBgSwapTimer);
    dynamicBgSwapTimer = null;
    dynamicBgSwapToken++;
    lastDynamicArt = null;
    document.body.classList.remove('dynamic-bg-active');
    if (bgLayer) {
        bgLayer.style.opacity = '1';
        bgLayer.style.setProperty('transform', 'none');
    }
    if (bgLayer2) {
        bgLayer2.style.opacity = '0';
        bgLayer2.style.setProperty('transform', 'none');
        bgLayer2.style.backgroundImage = 'none';
    }
    const savedBg = currentUser && DB.users[currentUser] ? DB.users[currentUser].activeBg : null;
    if (savedBg) {
        if (bgLayer) bgLayer.style.backgroundImage = `url("${savedBg}")`;
        document.body.classList.add('has-custom-bg');
    } else {
        if (bgLayer) bgLayer.style.backgroundImage = 'none';
        document.body.classList.remove('has-custom-bg');
    }
    applyFilters();
    updateIconColor();
}

function updateBackgroundGallerySelection(activeBackground) {
    if (!bgGallery) return;
    bgGallery.querySelectorAll('.bg-thumb').forEach(thumb => {
        thumb.classList.toggle('active', thumb._backgroundUrl === activeBackground);
    });
}

function selectBackground(activeBackground) {
    if (!currentUser || !DB.users[currentUser]) return;
    DB.users[currentUser].activeBg = activeBackground || null;
    if (activeBackground) {
        dynamicBgEnabled = false;
        if (dynamicBgToggle) dynamicBgToggle.checked = false;
        if (!DB.settings) DB.settings = {};
        DB.settings.dynamicBg = false;
        clearDynamicBackground();
    } else if (!dynamicBgEnabled) {
        clearDynamicBackground();
    }
    updateBackgroundGallerySelection(activeBackground || null);
    applyFilters();
    scheduleDatabaseSave();
}

function loadBackgrounds(renderGallery = true) {
    if (!currentUser || !DB.users[currentUser]) return;
    const list = DB.users[currentUser].backgrounds || [];
    const active = DB.users[currentUser].activeBg || null;

    // Если выбраны статичные обои — dynamicBg несовместим с ними, выключаем.
    if (active && dynamicBgEnabled) {
        dynamicBgEnabled = false;
        if (dynamicBgToggle) dynamicBgToggle.checked = false;
        if (!DB.settings) DB.settings = {};
        DB.settings.dynamicBg = false;
    }

    if (active) {
        if (bgLayer) {
            bgLayer.style.backgroundImage = `url("${active}")`;
            // Гарантируем видимость, даже если раньше bgLayer был скрыт dynamicBg.
            bgLayer.style.opacity = '1';
            bgLayer.style.setProperty('transform', 'none');
        }
        document.body.classList.add('has-custom-bg');
    } else if (!dynamicBgEnabled) {
        if (bgLayer) bgLayer.style.backgroundImage = 'none';
        document.body.classList.remove('has-custom-bg');
    }

    if (bgGallery && !renderGallery) {
        // Do not leave the previous user's thumbnails visible while the next gallery is lazy-built.
        bgGallery.replaceChildren();
    }
    if (bgGallery && renderGallery) {
        bgGallery.innerHTML = '';
        const def = document.createElement('div');
        def.className = 'bg-thumb' + (!active ? ' active' : '');
        def._backgroundUrl = null;
        def.innerHTML = `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#111;color:#aaa;font-size:11px;">Сток</div>`;
        def.onclick = () => selectBackground(null);
        bgGallery.appendChild(def);
        list.forEach((src, i) => {
            const t = document.createElement('div');
            t.className = 'bg-thumb' + (active === src ? ' active' : '');
            t._backgroundUrl = src;
            t.innerHTML = `<button class="bg-delete">✖</button><img loading="lazy" decoding="async" src="${src}">`;
            t.onclick = () => selectBackground(src);
            const delBtn = t.querySelector('.bg-delete');
            if (delBtn) delBtn.onclick = async (e) => {
                e.stopPropagation();
                list.splice(i, 1);
                if (DB.users[currentUser].activeBg === src) DB.users[currentUser].activeBg = null;
                loadBackgrounds();
                applyFilters();
                scheduleDatabaseSave();
            };
            bgGallery.appendChild(t);
        });
        updateIconColor();
    }
}

async function saveBg(data) {
    if (!currentUser || !DB.users[currentUser]) return;
    if (!DB.users[currentUser].backgrounds) DB.users[currentUser].backgrounds = [];
    DB.users[currentUser].backgrounds.push(data);
    DB.users[currentUser].activeBg = data;
    // Статичные обои несовместимы с dynamicBg — выключаем, иначе их не видно.
    dynamicBgEnabled = false;
    if (dynamicBgToggle) dynamicBgToggle.checked = false;
    if (!DB.settings) DB.settings = {};
    DB.settings.dynamicBg = false;
    clearDynamicBackground();
    loadBackgrounds();
    applyFilters();
    scheduleDatabaseSave();
}
if (uploadBgBtn) uploadBgBtn.addEventListener('click', () => { if (bgFileInput) bgFileInput.click(); });
if (bgFileInput) bgFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0]; if (!file) return; const reader = new FileReader();
    reader.onload = ev => { if (file.type === 'image/gif') saveBg(ev.target.result); else { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); let w = img.width, h = img.height; const max = 1600; if (w > max || h > max) { if (w > h) { h = Math.round(h * max / w); w = max; } else { w = Math.round(w * max / h); h = max; } } c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h); saveBg(c.toDataURL('image/jpeg', 0.8)); }; img.src = ev.target.result; } };
    reader.readAsDataURL(file); bgFileInput.value = '';
});

function loadMiniBackgrounds() {
    if (!currentUser || !DB.users[currentUser]) return; const list = DB.users[currentUser].miniBackgrounds || [], active = DB.users[currentUser].activeMiniBg || null;
    if (miniBgGallery) {
        miniBgGallery.innerHTML = ''; const def = document.createElement('div'); def.className = 'bg-thumb' + (!active ? ' active' : '');
        def._miniBackgroundUrl = null;
        def.innerHTML = `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#111;color:#aaa;font-size:11px;">Сток</div>`;
        def.onclick = () => selectMiniBackground(null); miniBgGallery.appendChild(def);
        list.forEach((src, i) => { const t = document.createElement('div'); t.className = 'bg-thumb' + (active === src ? ' active' : ''); t._miniBackgroundUrl = src; t.innerHTML = `<button class="bg-delete">✖</button><img loading="lazy" decoding="async" src="${src}">`;
        t.onclick = () => selectMiniBackground(src);
        const delBtn = t.querySelector('.bg-delete'); if (delBtn) delBtn.onclick = (e) => { e.stopPropagation(); list.splice(i, 1); if (DB.users[currentUser].activeMiniBg === src) DB.users[currentUser].activeMiniBg = null; loadMiniBackgrounds(); sendMiniState(); scheduleDatabaseSave(); }; miniBgGallery.appendChild(t);
        });
    }
}

function selectMiniBackground(activeBackground) {
    if (!currentUser || !DB.users[currentUser]) return;
    DB.users[currentUser].activeMiniBg = activeBackground || null;
    miniBgGallery?.querySelectorAll('.bg-thumb').forEach(thumb => {
        thumb.classList.toggle('active', thumb._miniBackgroundUrl === (activeBackground || null));
    });
    sendMiniState();
    scheduleDatabaseSave();
}

async function saveMiniBg(data) { if (!currentUser || !DB.users[currentUser]) return; if (!DB.users[currentUser].miniBackgrounds) DB.users[currentUser].miniBackgrounds = []; DB.users[currentUser].miniBackgrounds.push(data); DB.users[currentUser].activeMiniBg = data; loadMiniBackgrounds(); sendMiniState(); scheduleDatabaseSave(); }
if (uploadMiniBgBtn) uploadMiniBgBtn.addEventListener('click', () => { if (miniBgFileInput) miniBgFileInput.click(); });
if (miniBgFileInput) miniBgFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0]; if (!file) return; const reader = new FileReader();
    reader.onload = ev => { if (file.type === 'image/gif') saveMiniBg(ev.target.result); else { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); let w = img.width, h = img.height; const max = 800; if (w > max || h > max) { if (w > h) { h = Math.round(h * max / w); w = max; } else { w = Math.round(w * max / h); h = max; } } c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h); saveMiniBg(c.toDataURL('image/jpeg', 0.8)); }; img.src = ev.target.result; } };
    reader.readAsDataURL(file); miniBgFileInput.value = '';
});

function getUserPlaylists() { return currentUser && DB.users[currentUser] ? DB.users[currentUser].playlists || [] : []; }
async function saveUserPlaylists(pls) {
    if (currentUser && DB.users[currentUser]) {
        DB.users[currentUser].playlists = pls;
        await syncSaveDB();
        renderSpotifyLibrary();
        renderSpotifyHomeCollections();
    }
}

function openPlaylistModal(mode) {
    modalMode = mode;
    if (plModalTitle) plModalTitle.innerText = mode === 'create' ? 'Создать плейлист' : 'Импорт Плейлиста';
    if (newPlaylistName) {
        newPlaylistName.placeholder = mode === 'create' ? 'Название' : 'Ссылка или код плейлиста';
        newPlaylistName.value = '';
    }
    if (savePlaylistBtn) savePlaylistBtn.innerText = mode === 'create' ? 'Создать' : 'Импортировать';
    if (playlistModal) playlistModal.style.display = 'flex';
    requestAnimationFrame(() => newPlaylistName?.focus());
}

if (createPlaylistBtn) createPlaylistBtn.addEventListener('click', () => openPlaylistModal('create'));
if (importPlaylistBtn) importPlaylistBtn.addEventListener('click', () => openPlaylistModal('import'));
if (closeModalBtn) closeModalBtn.addEventListener('click', () => { if (playlistModal) playlistModal.style.display = 'none'; });

if (savePlaylistBtn) savePlaylistBtn.addEventListener('click', async () => {
    const val = newPlaylistName?.value.trim(); 
    if (!val) return;
    
    if (modalMode === 'create') { 
        const pls = getUserPlaylists(); 
        pls.push({ id: 'pl_' + Date.now(), name: val, tracks: [] }); 
        await saveUserPlaylists(pls); 
        if (playlistModal) playlistModal.style.display = 'none'; 
        renderPlaylistsGrid(); 
    }
    else {
        const origText = savePlaylistBtn.innerText;
        savePlaylistBtn.innerText = 'Импортируем...';
        savePlaylistBtn.disabled = true;
        try {
            if (/^[A-Z0-9]{6}$/i.test(val)) {
                if (!currentUser || !DB.users[currentUser]) { alert('Войдите в аккаунт'); return; }
                const result = await window.vibeAPI.getSharedPlaylist(val);
                if (result.error) { alert(result.error); return; }
                if (!result.success || !Array.isArray(result.tracks)) { alert('Не удалось загрузить'); return; }
                
                const playlists = getUserPlaylists();
                playlists.push({ id: 'shared_' + Date.now(), name: `${result.name || 'Плейлист'} (импорт)`, tracks: result.tracks, createdAt: Date.now(), source: 'shared', sharedBy: result.createdBy });
                await saveUserPlaylists(playlists);
                if (playlistModal) playlistModal.style.display = 'none';
                renderPlaylistsGrid();
                alert(`✅ Плейлист "${result.name}" импортирован! (${result.tracks.length} треков)`);
            } else {
                const data = await window.vibeAPI.importPlaylistUrl(val);
                
                if (data.error) {
                    alert(data.error);
                } else if (data.tracks && data.tracks.length > 0) {
                    const pls = getUserPlaylists();
                    pls.push({ id: 'pl_' + Date.now(), name: data.name || 'Импорт', tracks: data.tracks, sourceUrl: val });
                    await saveUserPlaylists(pls);
                    if (playlistModal) playlistModal.style.display = 'none';
                    renderPlaylistsGrid();
                    alert(`Добавлено "${data.name}": ${data.tracks.length} доступных треков`);
                } else {
                    alert('В этом плейлисте не найдено доступных для воспроизведения треков. Возможно, они удалены или скрыты автором.');
                }
            }
        } catch (e) {
            alert('Ошибка импорта: ' + (e.message || e));
        } finally {
            savePlaylistBtn.disabled = false;
            savePlaylistBtn.innerText = origText;
        }
    }
});

function getLiked() { return currentUser && DB.users[currentUser] ? DB.users[currentUser].liked || [] : []; }
function isLiked(url) { return getLiked().some(t => t.url === url); }

async function toggleLike(track, btn, isCardBtn) {
    if (!currentUser || !DB.users[currentUser]) return; let liked = DB.users[currentUser].liked || []; const idx = liked.findIndex(t => t.url === track.url);
    if (idx > -1) { liked.splice(idx, 1); btn.classList.remove('liked'); btn.innerHTML = ICONS.heart; } else { liked.push(track); btn.classList.add('liked'); btn.innerHTML = isCardBtn ? ICONS.heartActive : ICONS.heart; }
    DB.users[currentUser].liked = liked; await syncSaveDB(); if (idx === -1) createConfetti(btn); updateDashboardStats(); if (currentView === 'liked') renderLikedTracks();
if (currentTrack && currentTrack.url === track.url) updateNowPlayingLikeBtn();
}

async function toggleLike(track, btn, isCardBtn) {
    if (!currentUser || !DB.users[currentUser]) return; 
    let liked = DB.users[currentUser].liked || []; 
    const idx = liked.findIndex(t => t.url === track.url);
    
    if (idx > -1) { 
        liked.splice(idx, 1); 
        btn.classList.remove('liked'); 
        btn.innerHTML = ICONS.heart; 
    } else { 
        liked.push(track); 
        btn.classList.add('liked'); 
        btn.innerHTML = isCardBtn ? ICONS.heartActive : ICONS.heart; 
    }
    
    DB.users[currentUser].liked = liked; 
    await syncSaveDB(); 
    if (idx === -1) createConfetti(btn); 
    updateDashboardStats(); 
    if (currentView === 'liked') renderLikedTracks();
    if (currentTrack && currentTrack.url === track.url) updateNowPlayingLikeBtn();
}

function renderLikedTracks() { 
    const liked = getLiked(); 
    if (tracksTitleText) tracksTitleText.innerHTML = `Любимые треки`; 
    if (resultsList) resultsList.innerHTML = ''; 
    if (!liked.length) { 
        if (resultsList) resultsList.innerHTML = `<div class="empty-state">Нет любимых треков</div>`; 
        return; 
    } 
    // Добавляем i + 1 и queue: liked
    liked.forEach((t, i) => createTrackElement(t, { format: 'list', index: i + 1, queue: liked }, resultsList)); 
}

function createTrackElement(itemData, options = {}, container) {
    if (!container) return; 
    const isPlaylist = itemData.type === 'playlists', isCard = options.format === 'card';
    const item = document.createElement('div'); 
    const likedClass = isLiked(itemData.url) ? 'liked' : '', heartSvg = isLiked(itemData.url) ? ICONS.heartActive : ICONS.heart; 
    item._trackData = itemData;
    
    // Бейджи источников
    const sourceBadge = itemData.source === 'spotify'
        ? `<span style="background:#1DB954;color:#000;padding:2px 6px;border-radius:4px;font-size:9px;font-weight:800;margin-left:6px;">SPOTIFY</span>`
        : itemData.source === 'soundcloud'
        ? `<span style="background:#ff5500;color:#fff;padding:2px 6px;border-radius:4px;font-size:9px;font-weight:800;margin-left:6px;">SOUNDCLOUD</span>`
        : itemData.source === 'deezer'
        ? `<span style="background:#1D79E2;color:#fff;padding:2px 6px;border-radius:4px;font-size:9px;font-weight:800;margin-left:6px;">DEEZER</span>`
        : itemData.source === 'saavn'
        ? `<span style="background:#ff5722;color:#fff;padding:2px 6px;border-radius:4px;font-size:9px;font-weight:800;margin-left:6px;">SAAVN</span>`
        : '';

    // Бейджи качества
    const qualityBadge = itemData.isPreview
        ? `<span style="background:rgba(255,165,0,0.2);color:#ffa500;padding:2px 8px;border-radius:4px;font-size:10px;margin-left:8px;">PREVIEW</span>`
        : (itemData.source === 'soundcloud' || itemData.source === 'saavn')
        ? `<span style="background:rgba(168,85,247,0.2);color:#a855f7;padding:2px 8px;border-radius:4px;font-size:10px;margin-left:8px;">FULL</span>`
        : '';

    // --- РЕНДЕР КАРТОЧКИ (Card) ---
    if (isCard) {
        item.className = 'track-card'; 
        if (currentTrack && currentTrack.url === itemData.url && !isPlaylist) item.classList.add('playing');
        
        const art = itemData.artwork ? `<img class="track-card-art" src="${escapeHtml(itemData.artwork)}" referrerpolicy="no-referrer" loading="lazy">` : `<div class="track-card-art-box" style="display:flex;align-items:center;justify-content:center;">${isPlaylist ? ICONS.playlist : ICONS.music}</div>`;
        const actionHtml = isPlaylist ? `<div style="font-size:11px;font-weight:bold;">ОТКРЫТЬ</div>` : `<button class="action-btn add-btn" title="Добавить в плейлист" aria-label="Добавить в плейлист">${ICONS.plus}</button><button class="action-btn like-btn ${likedClass}" title="Нравится">${heartSvg}</button>`;
        
        // Обертка <span> для клика только по тексту
        item.innerHTML = `
            <div class="track-card-art-box">${art}<div class="track-card-overlay">${actionHtml}</div></div>
            <div class="track-card-title">${escapeHtml(itemData.title)}${sourceBadge}${qualityBadge}</div>
            <div class="track-card-author" style="overflow: hidden; white-space: nowrap; text-overflow: ellipsis;"><span class="clickable-artist" data-author="${escapeHtml(itemData.author)}" style="cursor:pointer; transition:0.2s; display: inline-block; padding: 2px 6px; margin-left: -6px; border-radius: 4px;">${escapeHtml(itemData.author)}</span></div>
        `;
        
        if (itemData.isPreview) item.appendChild(createFindFullVersionButton(itemData, options, item, container));
        
        const cardAuthor = item.querySelector('.clickable-artist');
        if (cardAuthor) {
            cardAuthor.addEventListener('click', (e) => {
                e.stopPropagation();
                if (typeof openArtistProfile === 'function') openArtistProfile(cardAuthor.dataset.author);
            });
            cardAuthor.addEventListener('mouseenter', () => cardAuthor.style.color = 'var(--accent-color)');
            cardAuthor.addEventListener('mouseleave', () => cardAuthor.style.color = 'var(--text-muted)');
        }

        if (!isPlaylist) { 
            const likeBtn = item.querySelector('.like-btn'), addBtn = item.querySelector('.add-btn'); 
            if (likeBtn) likeBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleLike(itemData, e.currentTarget, true); }); 
            if (addBtn) addBtn.addEventListener('click', (e) => showAddToPlaylistMenu(e, itemData));
            
            item.addEventListener('click', () => { 
                if (options.queue) {
                    setPlaybackQueue(options.queue, itemData);
                } else if (container) { 
                    const tracks = [...container.querySelectorAll('.track-card, .track-item')].map(el => el._trackData).filter(Boolean); 
                    setPlaybackQueue(tracks, itemData); 
                } 
                playTrack(itemData, 0, true, false, item); 
            });
        } else {
            item.addEventListener('click', () => openSoundCloudPlaylist(itemData)); 
        }
        container.appendChild(item); 
        return item;
    }

    // --- РЕНДЕР СПИСКА (List) ---
    item.className = 'track-item'; 
    if (currentTrack && currentTrack.url === itemData.url && !isPlaylist) item.classList.add('playing');
    
    const indexHtml = options.index ? `<div style="color:var(--text-muted); width:24px; text-align:right; margin-right:12px;">${options.index}</div>` : '';
    const art = itemData.artwork ? `<img class="track-art" src="${escapeHtml(itemData.artwork)}" referrerpolicy="no-referrer" loading="lazy">` : `<div class="track-art" style="display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.05);">${isPlaylist ? ICONS.playlist : ICONS.music}</div>`;
    const titleBadge = isPlaylist ? `<span style="background:var(--accent-color);color:white;padding:2px 8px;border-radius:6px;font-size:10px;margin-left:10px;vertical-align:middle;">ПЛЕЙЛИСТ</span>` : '';
    const actionHtml = isPlaylist ? `<div style="font-size:12px; color:var(--text-muted);">Кликни чтобы открыть</div>` : (options.inPlaylistId ? `<button class="action-btn remove-from-pl-btn" style="color:#ff4757;">${ICONS.cross}</button>` : `<button class="action-btn add-btn" title="Добавить в плейлист" aria-label="Добавить в плейлист">${ICONS.plus}</button>`);
    
    item.innerHTML = `
        <div class="track-info" style="display:flex; align-items:center;">
            ${indexHtml}
            <div class="track-art-box">${art}</div>
            <div class="track-text">
                <div class="track-title">${escapeHtml(itemData.title)}${titleBadge}${sourceBadge}${qualityBadge}</div>
                <div class="track-author"><span class="clickable-artist" data-author="${escapeHtml(itemData.author)}" style="cursor:pointer; transition:0.2s; display: inline-block; padding: 2px 6px; margin-left: -6px; border-radius: 4px;">${escapeHtml(itemData.author)}</span></div>
            </div>
        </div>
        <div class="track-actions">
            ${actionHtml}${itemData.isPreview ? '<button class="glass-btn find-full-version-btn" style="padding:4px 10px;font-size:11px;margin-left:8px;">🔍 Найти полную</button>' : ''}
            ${!isPlaylist ? `<button class="action-btn like-btn ${likedClass}">${heartSvg}</button>` : ''}
        </div>
    `;

    const listAuthor = item.querySelector('.clickable-artist');
    if (listAuthor) {
        listAuthor.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof openArtistProfile === 'function') openArtistProfile(listAuthor.dataset.author);
        });
        listAuthor.addEventListener('mouseenter', () => listAuthor.style.color = 'var(--accent-color)');
        listAuthor.addEventListener('mouseleave', () => listAuthor.style.color = 'var(--text-muted)');
    }

    if (!isPlaylist) { 
        const likeBtn = item.querySelector('.like-btn'), addBtn = item.querySelector('.add-btn'), rmBtn = item.querySelector('.remove-from-pl-btn');
        if (likeBtn) likeBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleLike(itemData, e.currentTarget, false); });
        if (options.inPlaylistId && rmBtn) rmBtn.addEventListener('click', async (e) => { e.stopPropagation(); const pls = getUserPlaylists(); const pl = pls.find(p => p.id === options.inPlaylistId); if (pl) { pl.tracks = pl.tracks.filter(t => t.url !== itemData.url); await saveUserPlaylists(pls); openMyPlaylistDetail(pl); } });
        else if (addBtn) addBtn.addEventListener('click', (e) => showAddToPlaylistMenu(e, itemData));
        
        const findFullBtn = item.querySelector('.find-full-version-btn');
        if (findFullBtn) findFullBtn.addEventListener('click', event => {
            event.stopPropagation();
            void findFullVersion(itemData, options, item, container, findFullBtn);
        });
        
        item.addEventListener('click', () => { 
            if (options.queue) {
                setPlaybackQueue(options.queue, itemData);
            } else if (container) { 
                const tracks = [...container.querySelectorAll('.track-card, .track-item')].map(el => el._trackData).filter(Boolean); 
                setPlaybackQueue(tracks, itemData); 
            } 
            playTrack(itemData, 0, true, false, item); 
        });
    } else {
        item.addEventListener('click', () => openSoundCloudPlaylist(itemData)); 
    }
    
    container.appendChild(item); 
    return item;
}

async function findFullVersion(track, options, item, container, button) {
    const originalUrl = track.url;
    button.disabled = true;
    button.textContent = 'Поиск...';
    try {
        const result = await window.vibeAPI.findSoundCloudOriginal(track.author, track.title);
        if (!result) {
            button.textContent = 'Не найдено';
            setTimeout(() => { button.textContent = '🔍 Найти полную'; button.disabled = false; }, 2000);
            return;
        }
        const replacement = { ...track, ...result, id: track.id || result.id, source: 'soundcloud', type: 'tracks', isPreview: false, isFallbackOnly: false };
        const user = currentUser && DB.users[currentUser];
        if (user) {
            const replaceIn = list => { if (!Array.isArray(list)) return; list.forEach(savedTrack => { if (savedTrack?.url === originalUrl) Object.assign(savedTrack, replacement); }); };
            (user.playlists || []).forEach(playlist => replaceIn(playlist.tracks));
            replaceIn(user.liked);
            replaceIn(user.history);
            await syncSaveDB();
        }
        [currentQueue, originalQueue].forEach(queue => {
            queue.forEach(queuedTrack => { if (queuedTrack?.url === originalUrl) Object.assign(queuedTrack, replacement); });
        });
        Object.assign(track, replacement);
        void persistPlaybackState(true);
        const replacementContainer = document.createElement('div');
        const replacementElement = createTrackElement(track, options, replacementContainer);
        if (!replacementElement) throw new Error('Не удалось обновить карточку трека');
        const savedPlaylist = options.inPlaylistId ? getUserPlaylists().find(playlist => playlist.id === options.inPlaylistId) : null;
        if (savedPlaylist) openMyPlaylistDetail(savedPlaylist);
        else item.replaceWith(replacementElement);
    } catch (error) {
        console.error('Не удалось найти полную версию трека:', error);
        button.textContent = 'Ошибка поиска';
        setTimeout(() => { button.textContent = '🔍 Найти полную'; button.disabled = false; }, 2000);
    }
}

let addToPlaylistMenu = null;
function closeAddToPlaylistMenu() { if (addToPlaylistMenu) addToPlaylistMenu.style.display = 'none'; }
document.addEventListener('click', closeAddToPlaylistMenu);
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeAddToPlaylistMenu(); });
window.addEventListener('resize', closeAddToPlaylistMenu);
window.addEventListener('scroll', closeAddToPlaylistMenu, true);

function showAddToPlaylistMenu(event, track) {
    event.stopPropagation();
    const playlists = getUserPlaylists();
    if (!addToPlaylistMenu) {
        addToPlaylistMenu = document.createElement('div');
        addToPlaylistMenu.className = 'playlist-picker-menu';
        addToPlaylistMenu.setAttribute('role', 'dialog');
        addToPlaylistMenu.setAttribute('aria-label', 'Добавить трек в плейлист');
        addToPlaylistMenu.addEventListener('click', menuEvent => menuEvent.stopPropagation());
        document.body.appendChild(addToPlaylistMenu);
    }
    addToPlaylistMenu.replaceChildren();
    const header = document.createElement('div');
    header.className = 'playlist-picker-header';
    const heading = document.createElement('div');
    heading.className = 'playlist-picker-heading';
    heading.textContent = 'Добавить в плейлист';
    const subtitle = document.createElement('div');
    subtitle.className = 'playlist-picker-subtitle';
    subtitle.textContent = track.title || 'Выберите плейлист';
    header.append(heading, subtitle);
    addToPlaylistMenu.appendChild(header);
    const list = document.createElement('div');
    list.className = 'playlist-picker-list';
    if (!playlists.length) {
        const empty = document.createElement('div');
        empty.className = 'playlist-picker-empty';
        empty.textContent = 'У вас пока нет плейлистов';
        list.appendChild(empty);
    } else {
        playlists.forEach(playlist => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'playlist-picker-item';
            button.textContent = playlist.name || 'Без названия';
            const count = document.createElement('span');
            count.className = 'playlist-picker-count';
            count.textContent = String(playlist.tracks?.length || 0);
            button.appendChild(count);
            button.addEventListener('click', async () => {
                const allPlaylists = getUserPlaylists();
                const targetPlaylist = allPlaylists.find(item => item.id === playlist.id);
                if (!targetPlaylist) { closeAddToPlaylistMenu(); return; }
                if (!Array.isArray(targetPlaylist.tracks)) targetPlaylist.tracks = [];
                if (targetPlaylist.tracks.some(item => item.url === track.url)) {
                    button.classList.add('already-added');
                    button.textContent = 'Трек уже в плейлисте';
                    setTimeout(closeAddToPlaylistMenu, 900);
                    return;
                }
                targetPlaylist.tracks.push(track);
                await saveUserPlaylists(allPlaylists);
                button.classList.add('added');
                button.textContent = 'Добавлено';
                setTimeout(closeAddToPlaylistMenu, 700);
            });
            list.appendChild(button);
        });
    }
    addToPlaylistMenu.appendChild(list);
    const anchor = event.currentTarget.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 24);
    addToPlaylistMenu.style.width = `${width}px`;
    addToPlaylistMenu.style.maxHeight = `${Math.max(160, window.innerHeight - 24)}px`;
    addToPlaylistMenu.style.display = 'flex';
    addToPlaylistMenu.style.visibility = 'hidden';
    const menuHeight = addToPlaylistMenu.getBoundingClientRect().height;
    const left = Math.max(12, Math.min(anchor.right - width, window.innerWidth - width - 12));
    const below = anchor.bottom + 8;
    const top = below + menuHeight <= window.innerHeight - 12 ? below : Math.max(12, anchor.top - menuHeight - 8);
    addToPlaylistMenu.style.left = `${left}px`;
    addToPlaylistMenu.style.top = `${top}px`;
    addToPlaylistMenu.style.visibility = 'visible';
}

function renderPlaylistsGrid() {
    renderSpotifyLibrary();
    if (!playlistsGrid) return; playlistsGrid.innerHTML = ''; const pls = getUserPlaylists(); if (!pls.length) { playlistsGrid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Нет плейлистов</div>`; return; }
    pls.forEach(pl => { const card = document.createElement('div'); card.className = 'playlist-card'; card.dataset.playlistId = String(pl.id || ''); let art = `<div style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;">${ICONS.playlist}</div>`; if (pl.tracks?.[0]?.artwork) art = `<img src="${escapeHtml(pl.tracks[0].artwork)}" referrerpolicy="no-referrer">`;
    card.innerHTML = `<button class="delete-pl-btn" title="Удалить">${ICONS.cross}</button><button class="playlist-share-btn" title="Поделиться" aria-label="Поделиться плейлистом"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92 1.61 0 2.92-1.31 2.92-2.92s-1.31-2.92-2.92-2.92z"/></svg></button><div class="pl-icon">${art}</div><div class="pl-title" style="font-weight:700;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(pl.name)}</div><div class="pl-count" style="font-size:12px;color:var(--text-muted);">${pl.tracks?.length || 0} треков</div>`;
    const shareBtn = card.querySelector('.playlist-share-btn');
    if (shareBtn) shareBtn.onclick = async e => {
        e.stopPropagation();
        if (!currentUser) return;
        shareBtn.disabled = true;
        const sharePlaylistModal = $('sharePlaylistModal');
        const shareCodeDisplay = $('shareCodeDisplay');
        if (sharePlaylistModal) sharePlaylistModal.style.display = 'flex';
        if (shareCodeDisplay) shareCodeDisplay.innerText = '...';
        try {
            const result = await window.vibeAPI.sharePlaylist({ name: pl.name, tracks: pl.tracks || [], createdBy: currentUser });
            if (!result.success) throw new Error(result.error || 'Не удалось поделиться плейлистом');
            if (shareCodeDisplay) shareCodeDisplay.innerText = result.code;
        } catch (error) {
            if (sharePlaylistModal) sharePlaylistModal.style.display = 'none';
            alert('Ошибка: ' + (error.message || error));
        } finally {
            shareBtn.disabled = false;
        }
    };
    const delBtn = card.querySelector('.delete-pl-btn'); if (delBtn) delBtn.onclick = async (e) => { e.stopPropagation(); if (confirm('Удалить плейлист?')) { await saveUserPlaylists(getUserPlaylists().filter(p => p.id !== pl.id)); renderPlaylistsGrid(); } };
    card.onclick = () => openMyPlaylistDetail(pl); playlistsGrid.appendChild(card);
    });
}

const shareCodeDisplay = $('shareCodeDisplay');
const copyShareCodeBtn = $('copyShareCodeBtn');
const closeShareModalBtn = $('closeShareModalBtn');
const sharePlaylistModal = $('sharePlaylistModal');

if (copyShareCodeBtn) copyShareCodeBtn.addEventListener('click', async () => {
    const code = shareCodeDisplay?.innerText;
    if (!code || code === '...' || code === '------') return;
    try {
        await navigator.clipboard.writeText(code);
        copyShareCodeBtn.innerText = '✅ Скопировано!';
        copyShareCodeBtn.style.background = 'rgba(46, 213, 115, 0.2)';
        copyShareCodeBtn.style.color = '#2ed573';
        setTimeout(() => { copyShareCodeBtn.innerText = '📋 Скопировать код'; copyShareCodeBtn.style.background = ''; copyShareCodeBtn.style.color = ''; }, 3000);
    } catch (error) {
        console.error('Не удалось скопировать код плейлиста:', error);
        alert('Не удалось скопировать код. Выделите его и скопируйте вручную.');
    }
});

if (shareCodeDisplay) shareCodeDisplay.addEventListener('click', () => copyShareCodeBtn?.click());
if (closeShareModalBtn) closeShareModalBtn.addEventListener('click', () => { if (sharePlaylistModal) sharePlaylistModal.style.display = 'none'; });
if (sharePlaylistModal) sharePlaylistModal.addEventListener('click', e => { if (e.target === sharePlaylistModal) sharePlaylistModal.style.display = 'none'; });

async function openArtistProfile(artistName) {
    if (!artistName) return;
    currentView = 'artist_detail';
    
    // Переключаем вью
    if (dashboardView) dashboardView.classList.remove('active');
    if (playlistsView) playlistsView.classList.remove('active');
    if (tracksView) tracksView.classList.add('active');
    
    // Настраиваем кнопку "Назад" (возвращаем в поиск)
    if (backToPlBtn) {
        backToPlBtn.style.display = 'inline-flex';
        backToPlBtn.onclick = () => switchView('search');
    }
    
    if (tracksTitleText) tracksTitleText.innerHTML = `Артист: ${escapeHtml(artistName)}`;
    if (resultsList) resultsList.innerHTML = `<div class="empty-state">Загрузка треков артиста...</div>`;

    try {
        const tracks = await window.vibeAPI.getArtistTracks(artistName);
        if (resultsList) resultsList.innerHTML = '';
        if (!tracks?.length) {
            if (resultsList) resultsList.innerHTML = `<div class="empty-state">Треки этого артиста не найдены</div>`;
            return;
        }
        tracks.forEach((track, i) => createTrackElement(track, { format: 'list', index: i + 1 }, resultsList));
    } catch (e) {
        if (resultsList) resultsList.innerHTML = `<div class="empty-state" style="color:#ff4757">Ошибка загрузки</div>`;
    }
}

function openMyPlaylistDetail(pl) { currentView = 'playlist_detail'; if (playlistsView) playlistsView.classList.remove('active'); if (tracksView) tracksView.classList.add('active'); if (backToPlBtn) { backToPlBtn.style.display = 'inline-flex'; backToPlBtn.onclick = () => switchView('playlists'); } if (tracksTitleText) tracksTitleText.innerHTML = `${escapeHtml(pl.name)}`; if (resultsList) resultsList.innerHTML = ''; if (!pl.tracks?.length) { if (resultsList) resultsList.innerHTML = `<div class="empty-state">Плейлист пуст</div>`; return; } pl.tracks.forEach((track, i) => createTrackElement(track, { format: 'list', inPlaylistId: pl.id, index: i + 1, queue: pl.tracks }, resultsList)); }

async function openSoundCloudPlaylist(plData) { currentView = 'playlist_detail'; if (playlistsView) playlistsView.classList.remove('active'); if (tracksView) tracksView.classList.add('active'); if (backToPlBtn) { backToPlBtn.style.display = 'inline-flex'; backToPlBtn.onclick = () => switchView('search'); } if (tracksTitleText) tracksTitleText.innerHTML = `${escapeHtml(plData.title)}`; if (resultsList) resultsList.innerHTML = `<div class="empty-state">Загрузка треков...</div>`; try { const tracks = await window.vibeAPI.getPlaylistTracks(plData.url); if (resultsList) resultsList.innerHTML = ''; if (!tracks?.length) { if (resultsList) resultsList.innerHTML = `<div class="empty-state">Не удалось получить треки</div>`; return; } tracks.forEach((track, i) => createTrackElement(track, { format: 'list', index: i + 1, queue: tracks }, resultsList)); } catch(e) { if (resultsList) resultsList.innerHTML = `<div class="empty-state" style="color:#ff4757">Ошибка загрузки</div>`; } }

function filterAndDisplayResults(tracks, { container = resultsList, clear = true, emptyMessage = 'Полноценные треки не найдены' } = {}) {
    if (!container) return [];
    const validTracks = (Array.isArray(tracks) ? tracks : []).filter(track => {
        if (!track?.url) return false;
        
        // Убрали жесткое требование track_token для Deezer
        // Теперь мы принимаем трек, если у него просто есть ссылка (превью)
        if (track.source === 'deezer' && !track.url) return false; 
        
        if (track.source === 'soundcloud' && (track.playable === false || track.hasPlayableTranscoding === false || (track.duration > 0 && track.duration < 60000))) return false;
        if (track.isFallbackOnly && !track.url) return false;
        return true;
    });
    
    if (clear) container.replaceChildren();
    // Передаем validTracks в queue:
    validTracks.forEach(track => createTrackElement(track, { format: 'list', queue: validTracks }, container));
    
    if (!validTracks.length) {
        const emptyState = document.createElement('div');
        emptyState.className = 'empty-state';
        emptyState.textContent = `${emptyMessage} 😔`;
        container.appendChild(emptyState);
    }
    return validTracks;
}

async function searchTracks() {
    const q = searchInput?.value.trim();
    clearTimeout(searchTimeout);
    const rid = ++searchRequestId;
    const type = searchType;
    if (!q) { void showTrendingOrRecommendations(); return; }
    searchTimeout = setTimeout(async () => {
        if (resultsList) resultsList.innerHTML = `<div class="empty-state">Поиск</div>`;
        try {
            const items = await window.vibeAPI.searchSoundCloud(q, type);
            if (rid !== searchRequestId) return;
            if (resultsList) resultsList.innerHTML = '';
            if (type === 'playlists') {
                if (!items?.length) { if (resultsList) resultsList.innerHTML = `<div class="empty-state">Ничего не найдено</div>`; return; }
                const row = document.createElement('div'); row.className = 'style-row';
                 items.forEach(i => createTrackElement(i, { format: 'card', queue: items }, row));
                   resultsList.appendChild(row);

                
            } else {
                filterAndDisplayResults(items, { emptyMessage: 'Совпадений не найдено — попробуйте уточнить название или исполнителя' });
            }
        } catch (e) {
            if (rid === searchRequestId && resultsList) resultsList.innerHTML = `<div class="empty-state" style="color:#ff4757">Ошибка поиска</div>`;
        }
    }, 250);
}

async function showTrendingOrRecommendations() {
    if (!resultsList) return;
    clearTimeout(searchTimeout);
    const rid = ++searchRequestId;
    const type = searchType;
    const user = DB.users[currentUser];
    resultsList.innerHTML = `<div class="empty-state" style="display:flex;flex-direction:column;align-items:center;justify-content:center;padding:60px 20px;"><div style="width:50px;height:50px;border:3px solid rgba(29,121,226,0.2);border-top-color:var(--accent-color);border-radius:50%;animation:spin 1s linear infinite;margin-bottom:16px;"></div><div style="color:var(--text-muted);font-size:14px;">Загружаем популярные треки...</div></div>`;
    try {
        const items = type === 'playlists' ? await window.vibeAPI.searchSoundCloud('', type) : await window.vibeAPI.getRecommendations(user?.history || [], user?.liked || []);
        if (rid !== searchRequestId) return;
        resultsList.innerHTML = '';
        const header = document.createElement('div');
        header.style.cssText = 'font-size:22px;font-weight:800;margin-bottom:20px;color:var(--text-main);display:flex;align-items:center;gap:12px;';
        header.innerHTML = type === 'playlists' ? '<span>🔥 Популярные плейлисты</span>' : `<span>🔥 Популярные треки</span><button id="refreshTrendsBtn" style="background:rgba(255,255,255,0.08);border:1px solid var(--glass-border);color:var(--text-muted);padding:6px 12px;border-radius:8px;font-size:12px;cursor:pointer;transition:0.2s;">Обновить</button>`;
        resultsList.appendChild(header);
        const refreshBtn = header.querySelector('#refreshTrendsBtn');
        if (refreshBtn) refreshBtn.addEventListener('click', async () => {
            refreshBtn.innerText = 'Загрузка...'; refreshBtn.disabled = true;
            try { await window.vibeAPI.refreshTrends(); if (rid === searchRequestId) await showTrendingOrRecommendations(); } 
            catch (e) { refreshBtn.innerText = 'Повторить'; refreshBtn.disabled = false; }
        });
        if (type === 'playlists') {
            if (!items?.length) { resultsList.innerHTML = `<div class="empty-state">Не удалось загрузить тренды</div>`; return; }
            const row = document.createElement('div'); row.className = 'style-row';
             items.forEach(i => createTrackElement(i, { format: 'card', queue: items }, row));
              resultsList.appendChild(row);

        } else {
            filterAndDisplayResults(items, { clear: false, emptyMessage: 'Не удалось загрузить полноценные треки' });
        }
    } catch {
        if (rid === searchRequestId) resultsList.innerHTML = `<div class="empty-state" style="color:#ff4757">Ошибка загрузки трендов</div>`;
    }
}

if (searchBtn) searchBtn.addEventListener('click', () => {
    if (document.body.dataset.uiStyle === 'spotify' && currentView !== 'search') switchView('search');
    searchTracks();
});
if (searchInput) {
    searchInput.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        if (document.body.dataset.uiStyle === 'spotify' && currentView !== 'search') switchView('search');
        searchTracks();
    });
    searchInput.addEventListener('input', () => { if (currentView === 'search') searchTracks(); });
}

const EQ_BANDS = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const EQ_LABELS = ['31', '63', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
const EQ_PRESETS = {
    Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], Bass: [8, 6, 4, 2, 0, 0, 0, 0, 0, 0],
    Treble: [0, 0, 0, 0, 0, 2, 4, 6, 8, 10], Vocal: [-2, -1, 0, 2, 4, 4, 2, 0, -1, -2],
    Pop: [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2], Rock: [5, 4, 3, 1, -1, -1, 1, 3, 4, 5],
    Jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3], Classical: [4, 3, 2, 1, -1, -1, 1, 2, 3, 4]
};

function createEqSliders() {
    const row = $('eqSlidersRow');
    if (!row) return;
    row.replaceChildren();
    EQ_BANDS.forEach((frequency, index) => {
        const wrapper = document.createElement('div');
        wrapper.className = 'eq-slider-container eq-slider-wrapper';
        const value = document.createElement('span');
        value.className = 'eq-value';
        value.dataset.valueFor = String(frequency);
        value.textContent = '0 dB';
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.className = 'eq-slider vertical';
        slider.min = '-12'; slider.max = '12'; slider.step = '1'; slider.value = '0';
        slider.dataset.band = String(frequency);
        slider.setAttribute('aria-label', `${frequency} Hz`);
        const label = document.createElement('div');
        label.className = 'eq-label';
        label.textContent = `${EQ_LABELS[index]}Hz`;
        wrapper.append(value, slider, label);
        row.appendChild(wrapper);
        slider.addEventListener('input', event => {
    const band = Number(event.currentTarget.dataset.band);
    const gain = Math.max(-12, Math.min(12, Number(event.currentTarget.value) || 0));
    
    if (!eqEnabled) {
        if (!initEqualizer()) return;
        eqEnabled = true;
        if (eqToggle) eqToggle.checked = true;
        if (!DB.settings) DB.settings = {};
        DB.settings.equalizerEnabled = true;

        // Build/route the graph once, but do not reload the current track on
        // every input event from a dragged slider.
        if (!isUsingHls && !isUsingFallback && currentTrack) {
            const pos = getPlaybackPositionSeconds();
            const wasPlaying = isPlaying;
            playTrack(currentTrack, pos, wasPlaying);
        }
    }
    
    eqValues[band] = gain;
    updateEQBand(band, gain);
    const valueLabel = document.querySelector(`[data-value-for="${band}"]`);
    if (valueLabel) valueLabel.textContent = `${gain > 0 ? '+' : ''}${gain} dB`;
    document.querySelectorAll('.eq-preset').forEach(button => button.classList.remove('active'));
    const presetName = $('eqPresetName');
    if (presetName) presetName.textContent = 'Настроен вручную';
    if (!eqCurveRaf) eqCurveRaf = requestAnimationFrame(() => { eqCurveRaf = 0; updateEqCurve(); });
    saveEqSettings();
});
    });
}
createEqSliders();

let audioCtx = null;
let sourceNode = null;
let compressorNode = null;
let masterGainNode = null;
let outputLimiterNode = null;
let eqSourceConnected = false;
const eqFilters = {};
const eqValues = Object.fromEntries(EQ_BANDS.map(frequency => [frequency, 0]));
let eqEnabled = false;

let masterInputNode = null; // Общая точка входа для всех плееров

function initEqualizer() {
    if (eqSourceConnected) return true;
    try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return false;
        
        audioCtx = audioCtx || new AudioContextClass();
        
        // 1. Создаем ОБЩИЙ узел для всех источников звука
        if (!masterInputNode) {
            masterInputNode = audioCtx.createGain();
        }

        // 2. Подключаем к нему наш fallbackAudioPlayer
        if (!sourceNode) {
            sourceNode = audioCtx.createMediaElementSource(fallbackAudioPlayer);
            sourceNode.connect(masterInputNode);
        }
        
        // Настройка нормализатора (если он нужен)
        if (!normalizerGainNode) {
            normalizerGainNode = audioCtx.createGain();
            normalizerGainNode.gain.value = 1.0;
        }

        // 3. Строим цепочку эквалайзера от masterInputNode
        let previousNode = masterInputNode;
        EQ_BANDS.forEach(frequency => {
            let filter = eqFilters[frequency];
            if (!filter) {
                filter = audioCtx.createBiquadFilter();
                filter.type = 'peaking';
                filter.frequency.value = frequency;
                filter.Q.value = 1.4;
                filter.gain.value = eqEnabled ? eqValues[frequency] : 0;
                eqFilters[frequency] = filter;
            }
            previousNode.connect(filter);
            previousNode = filter;
        });

        // 4. Выход эквалайзера -> Компрессор -> Лимитер -> Динамики
        compressorNode = compressorNode || audioCtx.createDynamicsCompressor();
        masterGainNode = masterGainNode || audioCtx.createGain();
        outputLimiterNode = outputLimiterNode || audioCtx.createDynamicsCompressor();
        
        if (!outputLimiterNode.__connected) {
            outputLimiterNode.connect(audioCtx.destination);
            outputLimiterNode.__connected = true;
        }

        previousNode.connect(masterGainNode);
        masterGainNode.connect(compressorNode);
        compressorNode.connect(outputLimiterNode);

        eqSourceConnected = true;
        console.log('[EQ] Аудиограф успешно собран.');
        return true;
    } catch (error) {
        console.error('Ошибка инициализации аудиографа:', error);
        return false;
    }
}

function updateEQBand(frequency, gainValue) {
    const filter = eqFilters[frequency];
    if (!filter || !audioCtx) return;
    const gain = eqEnabled ? Math.max(-20, Math.min(20, Number(gainValue) || 0)) : 0;
    filter.gain.setTargetAtTime(gain, audioCtx.currentTime, 0.1);
}

function saveEqSettings(immediate = false) {
    if (!DB.settings) DB.settings = {};
    DB.settings.equalizer = { ...eqValues };
    DB.settings.equalizerEnabled = eqEnabled;
    clearTimeout(eqSaveTimer);
    const persist = () => {
        eqSaveTimer = null;
        void syncSaveDB().catch(error => console.warn('[EQ] Не удалось сохранить настройки:', error?.message || error));
    };
    if (immediate) persist();
    else eqSaveTimer = setTimeout(persist, 250);
}

function loadEqSettings() {
    const savedSettings = DB.settings?.equalizer;
    const savedBands = savedSettings && typeof savedSettings === 'object' && !Array.isArray(savedSettings)
        ? Object.entries(savedSettings).map(([frequency, value]) => [Number(frequency), Number(value)]).filter(([frequency, value]) => Number.isFinite(frequency) && frequency > 0 && Number.isFinite(value)).sort(([frequencyA], [frequencyB]) => frequencyA - frequencyB)
        : [];
    EQ_BANDS.forEach(frequency => {
        const exactValue = savedSettings?.[frequency];
        if (Number.isFinite(Number(exactValue))) { eqValues[frequency] = Math.max(-12, Math.min(12, Number(exactValue))); return; }
        const lower = [...savedBands].reverse().find(([savedFrequency]) => savedFrequency < frequency);
        const upper = savedBands.find(([savedFrequency]) => savedFrequency > frequency);
        if (!lower) eqValues[frequency] = upper ? Math.max(-12, Math.min(12, upper[1])) : 0;
        else if (!upper) eqValues[frequency] = Math.max(-12, Math.min(12, lower[1]));
        else {
            const ratio = Math.log(frequency / lower[0]) / Math.log(upper[0] / lower[0]);
            eqValues[frequency] = Math.max(-12, Math.min(12, lower[1] + (upper[1] - lower[1]) * ratio));
        }
    });
    eqEnabled = DB.settings?.equalizerEnabled === true;
    if (eqToggle) eqToggle.checked = eqEnabled;

    const activePreset = Object.entries(EQ_PRESETS).find(([, values]) =>
    EQ_BANDS.every((frequency, index) => eqValues[frequency] === values[index])
    )?.[0] || null;
    updateEqControls(activePreset);

    // Если EQ должен быть включён — инициализируем граф сразу,
    // иначе фильтры будут с gain=0 до первого ручного изменения.
    if (eqEnabled) {
    if (initEqualizer()) {
        EQ_BANDS.forEach(frequency => updateEQBand(frequency, eqValues[frequency]));
    } else {
        eqEnabled = false;
        if (eqToggle) eqToggle.checked = false;
        DB.settings.equalizerEnabled = false;
    }
    } else {
    EQ_BANDS.forEach(frequency => updateEQBand(frequency, eqValues[frequency]));
}}
const normalizerToggle = $('normalizerToggle');
if (normalizerToggle) {
    normalizerToggle.addEventListener('change', () => {
        const requestedEnabled = normalizerToggle.checked;
        // Фиксируем выключенное состояние до тех пор, пока обработка не будет надёжно реализована.
        isNormalizerEnabled = false;
        normalizerToggle.checked = false;
        if (!DB.settings) DB.settings = {};
        DB.settings.normalizerEnabled = false;
        if (normalizerAnimFrame) cancelAnimationFrame(normalizerAnimFrame);
        normalizerAnimFrame = null;
        resetNormalizerGain();
        void syncSaveDB();
        if (requestedEnabled) showUnavailableNotice(normalizerToggle, 'Нормализация громкости');
    });
}
function setEqualizerEnabled(enabled) {
    const requested = Boolean(enabled);
    if (requested && !initEqualizer()) {
        if (eqToggle) eqToggle.checked = false;
        return;
    }
    
    eqEnabled = requested;
    if (eqToggle) eqToggle.checked = eqEnabled;
    EQ_BANDS.forEach(freq => updateEQBand(freq, eqValues[freq]));
    
    if (!DB.settings) DB.settings = {};
    DB.settings.equalizerEnabled = eqEnabled;
    void syncSaveDB();
    updateEqControls();
    animateEqCurve();

    // Если включили EQ, но играет HLS (или виджет), нужно перезапустить трек,
    // чтобы звук пошел через masterInputNode
    if (eqEnabled && !isUsingHls && !isUsingFallback && currentTrack) {
        const pos = getPlaybackPositionSeconds();
        const wasPlaying = isPlaying;
        showAudioEffectsNotice('Применяем EQ...');
        playTrack(currentTrack, pos, wasPlaying);
    }
}
function updateEqControls(activePreset = null) {
    const sliders = document.querySelectorAll('.eq-slider');
    sliders.forEach(slider => {
        const frequency = Number(slider.dataset.band);
        const value = eqValues[frequency] || 0;
        slider.value = String(value);
        const valueLabel = document.querySelector(`[data-value-for="${frequency}"]`);
        if (valueLabel) valueLabel.textContent = `${value > 0 ? '+' : ''}${value} dB`;
    });
    document.querySelectorAll('.eq-preset').forEach(button => { button.classList.toggle('active', button.dataset.preset === activePreset); });
    const presetName = $('eqPresetName');
    if (presetName) {
        const labels = { Flat: 'Ровный', Bass: 'Бас', Treble: 'Высокие', Vocal: 'Вокал', Pop: 'Поп', Rock: 'Рок', Jazz: 'Джаз', Classical: 'Классика' };
        presetName.textContent = labels[activePreset] || 'Настроен вручную';
    }
    updateEqCurve();
}

function updateEqCurve() {
    const curve = $('eqCurveLine');
    const svg = $('eqWaveSvg');
    if (!curve) return;
    const sliders = [...document.querySelectorAll('.eq-slider')];
    const svgRect = svg?.getBoundingClientRect();
    const matrix = svg?.getScreenCTM();
    const inverseMatrix = matrix?.inverse();
    const points = EQ_BANDS.map((frequency, index) => {
        const slider = sliders[index];
        const rect = slider?.getBoundingClientRect();
        const value = eqEnabled ? eqValues[frequency] : 0;
        const ratio = (value - Number(slider?.min ?? -12)) / (Number(slider?.max ?? 12) - Number(slider?.min ?? -12));
        if (!svg || !rect?.width || !rect.height || !inverseMatrix) return { x: 24 + index * (752 / (EQ_BANDS.length - 1)), y: 125 - value * (100 / 12) };
        const point = svg.createSVGPoint();
        point.x = rect.left + rect.width / 2;
        const thumbRadius = 8;
        point.y = rect.bottom - thumbRadius - ratio * Math.max(0, rect.height - thumbRadius * 2);
        const svgPoint = point.matrixTransform(inverseMatrix);
        return { x: svgPoint.x, y: svgPoint.y };
    });
    let path = `M ${points[0].x} ${points[0].y}`;
    for (let index = 0; index < points.length - 1; index++) {
        const previous = points[Math.max(0, index - 1)];
        const start = points[index];
        const end = points[index + 1];
        const next = points[Math.min(points.length - 1, index + 2)];
        const control1X = start.x + (end.x - previous.x) / 6;
        const control1Y = start.y + (end.y - previous.y) / 6;
        const control2X = end.x - (next.x - start.x) / 6;
        const control2Y = end.y - (next.y - start.y) / 6;
        path += ` C ${control1X} ${control1Y}, ${control2X} ${control2Y}, ${end.x} ${end.y}`;
    }
    curve.setAttribute('d', path);
    const pathLength = curve.getTotalLength();
    curve.style.setProperty('--eq-wave-length', `${pathLength}`);
}

function animateEqCurve() {
    const curve = $('eqCurveLine');
    if (!curve) return;
    curve.classList.remove('eq-wave-animating');
    void curve.offsetWidth; // форсируем reflow, иначе анимация не перезапустится
    const pathLength = curve.getTotalLength();
    curve.style.setProperty('--eq-wave-length', `${pathLength}`);
    curve.classList.add('eq-wave-animating');
}

const eqSaveBtn = $('eqSaveBtn');
if (eqSaveBtn) eqSaveBtn.addEventListener('click', () => {
    saveEqSettings(true);
    const originalLabel = eqSaveBtn.textContent;
    eqSaveBtn.textContent = 'Сохранено';
    eqSaveBtn.disabled = true;
    setTimeout(() => { eqSaveBtn.textContent = originalLabel; eqSaveBtn.disabled = false; }, 1300);
});
if (eqToggle) {
    eqToggle.addEventListener('change', () => setEqualizerEnabled(eqToggle.checked));
}

if (eqResetBtn) {
    eqResetBtn.addEventListener('click', () => {
        EQ_BANDS.forEach(freq => { eqValues[freq] = 0; updateEQBand(freq, 0); });
        updateEqControls('Flat');
        animateEqCurve();
        saveEqSettings();
    });
}
if (openEqBtn) openEqBtn.addEventListener('click', () => {
    if (eqModal) { eqModal.style.display = 'flex'; requestAnimationFrame(() => { updateEqCurve(); animateEqCurve(); }); }
});

if (closeEqBtn) closeEqBtn.addEventListener('click', () => { if (eqModal) eqModal.style.display = 'none'; });
document.querySelectorAll('.eq-preset').forEach(button => {
    button.addEventListener('click', () => {
        const preset = EQ_PRESETS[button.dataset.preset];
        if (!preset) return;
        EQ_BANDS.forEach((frequency, index) => { eqValues[frequency] = preset[index]; updateEQBand(frequency, preset[index]); });
        updateEqControls(button.dataset.preset);
        animateEqCurve();
        setEqualizerEnabled(button.dataset.preset !== 'Flat');
    });
});

const GAME_TIME_STAGES = [3, 5, 10, 15, 30];
let gameState = {
    mode: 'solo', online: false, roomId: null, isHost: false, active: false, round: 0, maxRounds: 10,
    players: [{name:'Игрок 1', score:0}, {name:'Игрок 2', score:0}],
    currentPlayerIndex: 0, currentTrack: null, currentStage: 0, guessed: false, trackPool: []
};
let isGameProcessing = false;
let savedMainState = null;
let roomUpdateListener = null;
let lastProcessedAnswerSubmissionId = null;
let gameSnippetTimeout = null;

function handleRoomUpdate(data) {
    if (!data) return;
    if (data.host && player1Label && player1Label.innerText !== data.host) { player1Label.innerText = data.host; gameState.players[0].name = data.host; }
    if (data.guest && player2Label && player2Label.innerText !== data.guest) { player2Label.innerText = data.guest; gameState.players[1].name = data.guest; if (player2ScoreBox) player2ScoreBox.style.display = 'block'; }
    if (data.players) {
        for (const [playerName, playerData] of Object.entries(data.players)) {
            const playerIndex = playerName === data.host ? 0 : playerName === data.guest ? 1 : -1;
            if (playerIndex !== -1 && gameState.players[playerIndex].name === playerName) gameState.players[playerIndex].score = playerData?.score || 0;
        }
        updateGameUI();
    }
    if (gameState.isHost && data.answerSubmission && data.answerSubmission.id !== lastProcessedAnswerSubmissionId) {
        lastProcessedAnswerSubmissionId = data.answerSubmission.id;
        if (gameState.active && data.answerSubmission.round === gameState.round && !gameState.guessed) completeCorrectAnswer([100, 75, 50, 25, 10][gameState.currentStage] || 10);
    }
    if (data.status === 'playing') {
        if (!gameState.isHost && !gameState.active && Array.isArray(data.trackPool)) {
            gameState.trackPool = data.trackPool;
            gameWaitingScreen.style.display = 'none';
            gamePlayArea.style.display = 'block';
            startOnlineGameAsGuest(Number.isInteger(data.round) ? data.round : 1);
        } else if (!gameState.isHost && gameState.active && Number.isInteger(data.round) && data.round > gameState.round) nextGameRound(data.round);
    }
    if (data.status === 'finished' && gameState.active) endGame();
}

function lockGameActions(ms = 800) { isGameProcessing = true; setTimeout(() => isGameProcessing = false, ms); }
function clearGameSnippetTimeout() { if (gameSnippetTimeout !== null) { clearTimeout(gameSnippetTimeout); gameSnippetTimeout = null; } }

function scheduleGameSnippetStop(duration, stage, round) {
    clearGameSnippetTimeout();
    gameSnippetTimeout = setTimeout(() => {
        gameSnippetTimeout = null;
        if (!gameState.active || gameState.guessed || gameState.round !== round || gameState.currentStage !== stage) return;
        if (isUsingFallback) fallbackAudioPlayer.pause();
        else if (widget) try { widget.pause(); } catch {}
        if (stage < GAME_TIME_STAGES.length - 1 && !gameLyricsBox.textContent.includes('Время вышло!')) gameLyricsBox.innerHTML += '<div style="color:var(--accent-color);margin-top:16px;font-size:14px;">Время вышло! Нажми "Повторить" или ответь</div>';
    }, duration * 1000);
}

if (gameSoloBtn) gameSoloBtn.addEventListener('click', () => {
    gameState.mode = 'solo'; gameState.online = false;
    gameModeSelect.style.display = 'none'; gamePlayArea.style.display = 'block'; player2ScoreBox.style.display = 'none';
    gameState.players[0].name = currentUser || 'Ты'; player1Label.innerText = gameState.players[0].name;
    startGame();
});

if (gameOnlineBtn) gameOnlineBtn.addEventListener('click', () => { gameModeSelect.style.display = 'none'; gameRoomSelect.style.display = 'block'; });

if (createRoomBtn) createRoomBtn.addEventListener('click', async () => {
    createRoomSection.style.display = 'block'; joinRoomSection.style.display = 'none'; roomCodeDisplay.innerText = '...';
    try {
        const result = await window.vibeAPI.createGameRoom(currentUser);
        gameState.roomId = result.roomId; gameState.isHost = true; gameState.online = true; lastProcessedAnswerSubmissionId = null;
        roomCodeDisplay.innerText = result.roomId;
        roomUpdateListener = (data) => {
            handleRoomUpdate(data);
            if (data?.guest && data.status === 'ready' && gameState.isHost && !gameState.active) {
                gameRoomSelect.style.display = 'none'; gamePlayArea.style.display = 'block'; startOnlineGame();
            }
        };
        window.vibeAPI.onRoomUpdated(roomUpdateListener);
    } catch (e) {
        console.error('Ошибка создания комнаты:', e); alert('Не удалось создать комнату. Проверь интернет.');
        gameRoomSelect.style.display = 'none'; gameModeSelect.style.display = 'block';
    }
});

if (copyRoomCodeBtn) {
    copyRoomCodeBtn.addEventListener('click', () => {
        const code = roomCodeDisplay.innerText;
        if (code && code !== '...') {
            navigator.clipboard.writeText(code).then(() => {
                const originalText = copyRoomCodeBtn.innerText;
                copyRoomCodeBtn.innerText = '✅ Скопировано! Отправь другу';
                copyRoomCodeBtn.style.background = 'rgba(46, 213, 115, 0.2)';
                copyRoomCodeBtn.style.color = '#2ed573';
                copyRoomCodeBtn.style.borderColor = 'rgba(46, 213, 115, 0.4)';
                setTimeout(() => { copyRoomCodeBtn.innerText = originalText; copyRoomCodeBtn.style.background = ''; copyRoomCodeBtn.style.color = ''; copyRoomCodeBtn.style.borderColor = ''; }, 3000);
            }).catch(err => { console.error('Не удалось скопировать:', err); alert('Код: ' + code + '\n(Скопируй его вручную)'); });
        }
    });
}

if (roomCodeDisplay) roomCodeDisplay.addEventListener('click', () => { if (copyRoomCodeBtn) copyRoomCodeBtn.click(); });
if (joinRoomBtn) joinRoomBtn.addEventListener('click', () => { createRoomSection.style.display = 'none'; joinRoomSection.style.display = 'block'; });

if (connectToRoomBtn) connectToRoomBtn.addEventListener('click', async () => {
    const roomCode = roomCodeInput.value.trim();
    if (!roomCode) { alert('Введи код комнаты'); return; }
    try {
        const result = await window.vibeAPI.joinGameRoom(roomCode, currentUser);
        if (result.error) { alert(result.error); return; }
        gameState.roomId = roomCode; gameState.isHost = false; gameState.online = true; lastProcessedAnswerSubmissionId = null;
        gameState.players[0].name = result.room.host; gameState.players[1].name = currentUser;
        player1Label.innerText = result.room.host; player2Label.innerText = currentUser; player2ScoreBox.style.display = 'block';
        gameRoomSelect.style.display = 'none'; gameWaitingScreen.style.display = 'block';
        roomUpdateListener = (data) => { handleRoomUpdate(data); };
        window.vibeAPI.onRoomUpdated(roomUpdateListener);
    } catch (e) { console.error('Ошибка подключения:', e); alert('Не удалось подключиться'); }
});

if (backToModeBtn) backToModeBtn.addEventListener('click', () => {
    gameRoomSelect.style.display = 'none'; gameModeSelect.style.display = 'block';
    createRoomSection.style.display = 'none'; joinRoomSection.style.display = 'none';
});

if (playAgainBtn) playAgainBtn.addEventListener('click', () => {
    gameResults.style.display = 'none'; gameModeSelect.style.display = 'block'; gameRoomSelect.style.display = 'none';
    gameState.players[0].score = 0; gameState.players[1].score = 0; gameState.online = false; gameState.roomId = null;
});

async function startGame() {
    gameState.active = true; gameState.round = 0; gameState.currentPlayerIndex = 0;
    gameState.players[0].score = 0; gameState.players[1].score = 0;
    savedMainState = { track: currentTrack, isPlaying: isPlaying };
    const user = DB.users[currentUser];
    let gameTracks = [];
    if (user) {
        const allTracks = [...(user.liked || []), ...(user.history || [])];
        const uniqueTracks = []; const seen = new Set();
        for (const track of allTracks) {
            const key = `${track.author} - ${track.title}`.toLowerCase().trim();
            if (!seen.has(key)) { seen.add(key); uniqueTracks.push(track); }
        }
        gameTracks = uniqueTracks;
    }
    if (gameTracks.length < 5) {
        gameLyricsBox.innerHTML = '<div style="color:var(--text-muted);">Загружаем популярные треки для игры...</div>';
        try { const popularTracks = await window.vibeAPI.getGameTracks(); if (popularTracks?.length > 0) gameTracks = popularTracks; } 
        catch (e) { console.error('Ошибка загрузки треков для игры:', e); }
    }
    if (gameTracks.length < 5) { gameLyricsBox.innerHTML = '<div style="color:var(--text-muted);">Не удалось загрузить треки. Попробуйте позже.</div>'; return; }
    gameState.trackPool = shuffleArray(gameTracks).slice(0, gameState.maxRounds);
    updateGameUI();
    await nextGameRound();
}

async function startOnlineGame() { return startGame(); }

async function startOnlineGameAsGuest(initialRound = 1) {
    gameState.active = true; gameState.round = 0; gameState.currentPlayerIndex = 0;
    savedMainState = { track: currentTrack, isPlaying };
    updateGameUI();
    nextGameRound(initialRound);
}

async function nextGameRound(remoteRound) {
    if (gameState.online && !gameState.isHost && !Number.isInteger(remoteRound)) return;
    const nextRound = Number.isInteger(remoteRound) ? remoteRound : gameState.round + 1;
    if (!gameState.active || nextRound <= gameState.round) return;
    if (nextRound > gameState.maxRounds) { if (gameState.isHost || !gameState.online) endGame(); return; }
    clearGameSnippetTimeout();
    gameState.round = nextRound; gameState.currentStage = 0; gameState.guessed = false; isGameProcessing = false;
    if (gameState.online) gameState.currentPlayerIndex = (gameState.round - 1) % 2;
    gameState.currentTrack = gameState.trackPool[gameState.round - 1];
    updateGameUI();
    if (gameAnswerInput) gameAnswerInput.disabled = false;
    if (gameSubmitBtn) gameSubmitBtn.disabled = false;
    if (gameSkipBtn) gameSkipBtn.disabled = gameState.currentStage >= GAME_TIME_STAGES.length - 1;
    if (gameGiveUpBtn) gameGiveUpBtn.disabled = false;
    if (gameReplayBtn) gameReplayBtn.disabled = false;
    if (gameAnswerInput) { gameAnswerInput.value = ''; gameAnswerInput.focus(); }
    if (gameResult) { gameResult.innerText = ''; gameResult.className = 'game-result'; }
    if (gameState.online && gameState.isHost) {
        try {
            const roomUpdate = { round: gameState.round };
            if (gameState.round === 1) roomUpdate.trackPool = gameState.trackPool;
            await window.vibeAPI.updateGameStatus(gameState.roomId, 'playing', roomUpdate);
        } catch (error) { console.error('Не удалось синхронизировать раунд:', error); }
    }
    await playGameSnippet();
}

async function playGameSnippet() {
    if (!gameState.currentTrack || !widget) return;
    clearGameSnippetTimeout();
    const stage = gameState.currentStage, duration = GAME_TIME_STAGES[stage] || 30;
    const round = gameState.round;
    if (widget) try { widget.pause(); } catch {}
    if (isUsingFallback) fallbackAudioPlayer.pause();
    const currentTurnName = gameState.mode === 'duo' || gameState.online ? gameState.players[gameState.currentPlayerIndex].name : 'Твой ход';
    gameLyricsBox.innerHTML = `<div style="font-size:18px;font-weight:700;margin-bottom:12px;color:var(--accent-color);">${currentTurnName}</div><div style="color:var(--text-muted);font-size:14px;">Фрагмент: ${duration} сек</div><div style="margin-top:20px;"><div style="width:60px;height:60px;border-radius:50%;background:var(--accent-gradient);margin:0 auto;display:flex;align-items:center;justify-content:center;animation:pulse 1s ease-in-out infinite;"><svg viewBox="0 0 24 24" width="30" height="30" fill="white"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg></div></div>`;
    gameAnswerInput.disabled = false; gameSubmitBtn.disabled = false;
    gameSkipBtn.disabled = stage >= GAME_TIME_STAGES.length - 1; gameGiveUpBtn.disabled = false; gameReplayBtn.disabled = false;
    gameAnswerInput.value = ''; gameAnswerInput.focus(); gameResult.innerText = ''; gameResult.className = 'game-result';
    try {
        if (gameState.currentTrack.isFallbackOnly || (gameState.currentTrack.url && gameState.currentTrack.url.includes('/search?q='))) {
            const query = gameState.currentTrack.fallbackQuery || `${gameState.currentTrack.author} - ${gameState.currentTrack.title}`;
            const audioUrl = await window.vibeAPI.getFallbackStream(query);
            if (!audioUrl) { gameLyricsBox.innerHTML = '<div style="color:var(--text-muted);">Не удалось загрузить аудио</div>'; setTimeout(nextGameRound, 2000); return; }
            isUsingFallback = true; 
        fallbackAudioPlayer.src = audioUrl; 
        fallbackAudioPlayer.currentTime = 0; 
        fallbackAudioPlayer.playbackRate = 1.0; // <-- Принудительно ставим нормальную скорость для игры
        await fallbackAudioPlayer.play();
            scheduleGameSnippetStop(duration, stage, round);
        } else {
            isUsingFallback = false;
            widget.load(gameState.currentTrack.url, { auto_play: true, callback: () => { scheduleGameSnippetStop(duration, stage, round); }});
        }
    } catch (e) { gameLyricsBox.innerHTML = '<div style="color:var(--text-muted);">Ошибка воспроизведения</div>'; setTimeout(nextGameRound, 2000); }
}

function completeCorrectAnswer(points) {
    if (gameState.guessed) return;
    clearGameSnippetTimeout();
    gameState.guessed = true; isGameProcessing = true;
    if (!gameState.online || gameState.isHost) {
        const player = gameState.players[gameState.currentPlayerIndex];
        player.score += points;
        if (gameState.online) window.vibeAPI.updatePlayerScore(gameState.roomId, player.name, player.score).catch(error => console.error('Не удалось обновить счёт игрока:', error));
    }
    if (widget) try { widget.pause(); } catch {}
    if (isUsingFallback) fallbackAudioPlayer.pause();
    if (gameResult) { gameResult.innerText = `Правильно! +${points} очков`; gameResult.className = 'game-result correct'; }
    if (gameAnswerInput) gameAnswerInput.disabled = true;
    if (gameSubmitBtn) gameSubmitBtn.disabled = true;
    if (gameSkipBtn) gameSkipBtn.disabled = true;
    if (gameGiveUpBtn) gameGiveUpBtn.disabled = true;
    if (gameReplayBtn) gameReplayBtn.disabled = true;
    updateGameUI();
    if (gameState.online && !gameState.isHost) {
        if (gameResult) gameResult.innerText = 'Ожидание следующего раунда...';
        const submission = { id: `${Date.now()}-${Math.random()}`, round: gameState.round };
        window.vibeAPI.updateGameStatus(gameState.roomId, 'playing', { answerSubmission: submission }).catch(error => console.error('Не удалось сообщить хосту об ответе:', error));
    } else {
        setTimeout(() => { if (gameState.active && gameState.guessed) nextGameRound(); }, 2500);
    }
}

function checkAnswer() {
    if (isGameProcessing || !gameState.currentTrack || gameState.guessed) return;
    const userInput = gameAnswerInput.value.trim();
    if (!userInput) return;
    isGameProcessing = true;
    if (gameAnswerInput) gameAnswerInput.disabled = true;
    if (gameSubmitBtn) gameSubmitBtn.disabled = true;
    const correctTitle = gameState.currentTrack.title;
    const correctAuthor = gameState.currentTrack.author;
    const clean = (str) => str.toLowerCase().replace(/[^\w\sа-яё]/gi, '').replace(/\s+/g, ' ').trim();
    const inputClean = clean(userInput);
    const titleClean = clean(correctTitle);
    const authorClean = clean(correctAuthor);
    let isCorrect = false;
    if (inputClean === titleClean || inputClean === authorClean || inputClean === `${authorClean} ${titleClean}` || inputClean === `${titleClean} ${authorClean}`) isCorrect = true;
    if (!isCorrect && inputClean.length > 3 && titleClean.includes(inputClean)) isCorrect = true;
    if (!isCorrect) {
        const inputWords = new Set(inputClean.split(' ').filter(w => w.length > 2));
        const titleWords = new Set(titleClean.split(' ').filter(w => w.length > 2));
        if (inputWords.size > 0 && titleWords.size > 0) {
            let matches = 0;
            inputWords.forEach(w => { if (titleWords.has(w)) matches++; });
            if (matches > 0 && (matches / inputWords.size) >= 0.5) isCorrect = true;
        }
    }
    if (!isCorrect && inputClean.length > 3 && levenshteinSimilarity(inputClean, titleClean) > 0.7) isCorrect = true;
    if (isCorrect) {
        const points = [100, 75, 50, 25, 10][gameState.currentStage] || 10;
        completeCorrectAnswer(points);
    } else {
        if (!gameState.online || gameState.isHost) {
            isGameProcessing = false;
            if (gameAnswerInput) gameAnswerInput.disabled = false;
            if (gameSubmitBtn) gameSubmitBtn.disabled = false;
        }
        if (gameResult) {
            gameResult.innerText = gameState.online && !gameState.isHost ? 'Неправильно, ждем хоста...' : 'Неправильно, попробуй ещё!';
            gameResult.className = 'game-result wrong';
        }
    }
}

async function replaySnippet() {
    if (isGameProcessing || !gameState.currentTrack || gameState.guessed) return;
    lockGameActions(500);
    clearGameSnippetTimeout();
    const stage = gameState.currentStage;
    const duration = GAME_TIME_STAGES[stage] || 30;
    const round = gameState.round;
    try {
        if (isUsingFallback) { fallbackAudioPlayer.currentTime = 0; await fallbackAudioPlayer.play(); scheduleGameSnippetStop(duration, stage, round); }
        else if (widget) { widget.seekTo(0); widget.play(); scheduleGameSnippetStop(duration, stage, round); }
    } catch (error) {
        console.error('Ошибка повтора фрагмента:', error);
        gameLyricsBox.innerHTML = '<div style="color:var(--text-muted);">Ошибка воспроизведения</div>';
    }
}

function skipToNextStage() { if (isGameProcessing || gameState.currentStage >= GAME_TIME_STAGES.length - 1) return; lockGameActions(); clearGameSnippetTimeout(); gameState.currentStage++; if (widget) try { widget.pause(); } catch {} if (isUsingFallback) fallbackAudioPlayer.pause(); playGameSnippet(); }
function giveUp() { if (isGameProcessing || !gameState.currentTrack) return; lockGameActions(); clearGameSnippetTimeout(); gameState.guessed = true; if (widget) try { widget.pause(); } catch {} if (isUsingFallback) fallbackAudioPlayer.pause(); gameResult.innerText = `Это была: ${gameState.currentTrack.title} - ${gameState.currentTrack.author}`; gameResult.className = 'game-result'; gameAnswerInput.disabled = true; gameSubmitBtn.disabled = true; gameSkipBtn.disabled = true; gameGiveUpBtn.disabled = true; gameReplayBtn.disabled = true; setTimeout(nextGameRound, 3000); }

function endGame() {
    const p1 = gameState.players[0]; const p2 = gameState.players[1];
    if (gameState.online || gameState.mode === 'duo') {
        if (p1.score > p2.score) playSound('win.mp3');
        else if (p2.score > p1.score) playSound('lose.mp3');
        else playSound('draw.mp3');
    } else if (p1.score > 0) playSound('win.mp3');
    const wasActive = gameState.active;
    clearGameSnippetTimeout();
    gameState.active = false; if (widget) try { widget.pause(); } catch {} if (isUsingFallback) fallbackAudioPlayer.pause();
    if (wasActive && gameState.online && gameState.isHost && gameState.roomId) {
        const roomId = gameState.roomId;
        window.vibeAPI.updateGameStatus(roomId, 'finished', {}).catch(error => console.error('Не удалось сообщить о завершении игры:', error));
        setTimeout(() => { window.vibeAPI.deleteGameRoom(roomId).catch(error => console.error('Не удалось удалить игровую комнату:', error)); }, 5000);
    }
    gamePlayArea.style.display = 'none'; gameResults.style.display = 'block'; let html = '';
    if (gameState.mode === 'duo' || gameState.online) {
        let winner = p1.score > p2.score ? `Победил: ${p1.name}` : (p2.score > p1.score ? `Победил: ${p2.name}` : 'Ничья!');
        html = `<div style="display:flex;gap:20px;justify-content:center;margin-bottom:20px;"><div style="flex:1;background:rgba(255,255,255,0.03);border:1px solid var(--glass-border);border-radius:16px;padding:20px;text-align:center;"><div style="font-size:14px;color:var(--text-muted);margin-bottom:8px;">${p1.name}</div><div style="font-size:32px;font-weight:800;color:var(--accent-color);">${p1.score}</div></div><div style="flex:1;background:rgba(255,255,255,0.03);border:1px solid var(--glass-border);border-radius:16px;padding:20px;text-align:center;"><div style="font-size:14px;color:var(--text-muted);margin-bottom:8px;">${p2.name}</div><div style="font-size:32px;font-weight:800;color:var(--accent-color);">${p2.score}</div></div></div><div style="text-align:center;font-size:20px;font-weight:700;color:#fff;">${winner}</div>`;
    } else {
        html = `<div style="text-align:center;"><div style="font-size:14px;color:var(--text-muted);margin-bottom:8px;">${p1.name}</div><div style="font-size:48px;font-weight:800;color:var(--accent-color);">${p1.score}</div></div>`;
    }
    finalResults.innerHTML = html;
    if (savedMainState && savedMainState.track) setTimeout(() => playTrack(savedMainState.track), 500);
}

function updateGameUI() { if (gameRound) gameRound.innerText = `${gameState.round}/${gameState.maxRounds}`; if (player1Score) player1Score.innerText = gameState.players[0].score; if (player2Score) player2Score.innerText = gameState.players[1].score; }
function levenshteinSimilarity(a, b) { if (a.length === 0) return b.length; if (b.length === 0) return a.length; const matrix = []; for (let i = 0; i <= b.length; i++) matrix[i] = [i]; for (let j = 0; j <= a.length; j++) matrix[0][j] = j; for (let i = 1; i <= b.length; i++) for (let j = 1; j <= a.length; j++) { if (b.charAt(i - 1) === a.charAt(j - 1)) matrix[i][j] = matrix[i - 1][j - 1]; else matrix[i][j] = Math.min(matrix[i - 1][j - 1] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j] + 1); } return 1 - (matrix[b.length][a.length] / Math.max(a.length, b.length)); }

if (gameSubmitBtn) gameSubmitBtn.addEventListener('click', checkAnswer);
if (gameAnswerInput) gameAnswerInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') checkAnswer(); });
if (gameSkipBtn) gameSkipBtn.addEventListener('click', skipToNextStage);
if (gameGiveUpBtn) gameGiveUpBtn.addEventListener('click', giveUp);
if (gameReplayBtn) gameReplayBtn.addEventListener('click', replaySnippet);

if (openGameBtn) openGameBtn.addEventListener('click', () => {
    if (gameModal) gameModal.style.display = 'flex';
    gameModeSelect.style.display = 'block'; gameRoomSelect.style.display = 'none'; gameWaitingScreen.style.display = 'none';
    createRoomSection.style.display = 'none'; joinRoomSection.style.display = 'none'; gamePlayArea.style.display = 'none'; gameResults.style.display = 'none';
});

if (closeGameBtn) closeGameBtn.addEventListener('click', () => {
    if (gameModal) gameModal.style.display = 'none';
    clearGameSnippetTimeout(); gameState.active = false;
    if (widget) try { widget.pause(); } catch {}
    if (isUsingFallback) fallbackAudioPlayer.pause();
    if (gameState.online && gameState.roomId) window.vibeAPI.deleteGameRoom(gameState.roomId);
    gameState.online = false; gameState.roomId = null;
    if (savedMainState && savedMainState.track) setTimeout(() => playTrack(savedMainState.track), 300);
});

function renderStats() {
    if (!currentUser || !DB.users[currentUser]) return; const user = DB.users[currentUser];
    const history = user.history || [], liked = user.liked || [], friends = user.friends || [];
    const totalSeconds = history.length * 210;
    if (statTotalTime) statTotalTime.innerText = `${Math.floor(totalSeconds / 3600)}ч ${Math.floor((totalSeconds % 3600) / 60)}м`;
    if (statTracksCount) statTracksCount.innerText = history.length; if (statLikesCount) statLikesCount.innerText = liked.length; if (statFriendsCount) statFriendsCount.innerText = friends.length;
    const artistCount = {}; history.forEach(track => { const artist = track.author || 'Неизвестный'; artistCount[artist] = (artistCount[artist] || 0) + 1; });
    const topArtists = Object.entries(artistCount).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (topArtistsList) { topArtistsList.innerHTML = ''; if (!topArtists.length) topArtistsList.innerHTML = '<div style="color:var(--text-muted);padding:20px;text-align:center;">Пока нет данных</div>'; else { const maxCount = topArtists[0][1]; topArtists.forEach(([artist, count], i) => { const item = document.createElement('div'); item.className = 'top-item'; item.innerHTML = `<div class="top-rank">${i + 1}</div><div class="top-art"><svg viewBox="0 0 24 24" width="20" height="20" fill="rgba(255,255,255,0.5)"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg></div><div class="top-info"><div class="top-name">${escapeHtml(artist)}</div><div class="top-sub">${count} треков</div><div class="top-bar"><div class="top-bar-fill" style="width:${(count / maxCount) * 100}%"></div></div></div>`; topArtistsList.appendChild(item); }); } }
    const trackCount = {}; history.forEach(track => { const key = track.title + ' - ' + track.author; trackCount[key] = (trackCount[key] || 0) + 1; });
    const topTracks = Object.entries(trackCount).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (topTracksList) { topTracksList.innerHTML = ''; if (!topTracks.length) topTracksList.innerHTML = '<div style="color:var(--text-muted);padding:20px;text-align:center;">Пока нет данных</div>'; else { const maxCount = topTracks[0][1]; topTracks.forEach(([trackName, count], i) => { const item = document.createElement('div'); item.className = 'top-item'; item.innerHTML = `<div class="top-rank">${i + 1}</div><div class="top-art"><svg viewBox="0 0 24 24" width="20" height="20" fill="rgba(255,255,255,0.5)"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg></div><div class="top-info"><div class="top-name">${escapeHtml(trackName)}</div><div class="top-sub">${count} прослушиваний</div><div class="top-bar"><div class="top-bar-fill" style="width:${(count / maxCount) * 100}%"></div></div></div>`; topTracksList.appendChild(item); }); } }
    if (weekChart) { weekChart.innerHTML = ''; const days = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'], today = new Date(), weekData = []; for (let i = 6; i >= 0; i--) { const date = new Date(today); date.setDate(date.getDate() - i); const dateStr = date.toISOString().split('T')[0]; const dayTracks = history.filter(t => new Date(t.playedAt || Date.now()).toISOString().split('T')[0] === dateStr).length; weekData.push({ day: days[date.getDay() === 0 ? 6 : date.getDay() - 1], count: dayTracks }); } const maxCount = Math.max(...weekData.map(d => d.count), 1); weekData.forEach(d => { const bar = document.createElement('div'); bar.className = 'week-bar'; bar.innerHTML = `<div class="week-bar-fill" style="height:${(d.count / maxCount) * 100}%"></div><div class="week-bar-label">${d.day}</div>`; weekChart.appendChild(bar); }); }
}

function searchUsers(query) { if (!query || query.length < 2) return []; const results = []; Object.keys(DB.users).forEach(username => { if (username !== currentUser && username.toLowerCase().includes(query.toLowerCase())) results.push(username); }); return results.slice(0, 10); }

function renderFriendSearchResults(results) {
    if (!friendSearchResults) return; friendSearchResults.innerHTML = ''; if (!results.length) { friendSearchResults.innerHTML = '<div style="color:var(--text-muted);padding:20px;text-align:center;">Пользователи не найдены</div>'; return; }
    results.forEach(username => { const user = DB.users[username]; const card = document.createElement('div'); card.className = 'friend-card'; const avatarHtml = user.avatar ? `<img src="${user.avatar}">` : `<svg viewBox="0 0 24 24" width="22" height="22" fill="white"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>`;
    card.innerHTML = `<div class="friend-avatar">${avatarHtml}</div><div class="friend-info"><div class="friend-name">${escapeHtml(username)}</div><div class="friend-sub">${user.liked?.length || 0} любимых треков</div></div><div class="friend-actions"><button class="friend-btn accept" title="Добавить"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg></button></div>`;
    card.querySelector('.friend-btn.accept').onclick = async (e) => { e.stopPropagation(); await sendFriendRequest(username); }; friendSearchResults.appendChild(card);
    });
}

async function sendFriendRequest(toUser) {
    if (!currentUser || !DB.users[currentUser]) return; const user = DB.users[currentUser]; if (!user.friendRequests) user.friendRequests = []; if (!user.friends) user.friends = [];
    if (user.friendRequests.some(r => r.to === toUser)) { alert('Запрос уже отправлен!'); return; } if (user.friends.includes(toUser)) { alert('Вы уже друзья!'); return; }
    user.friendRequests.push({ to: toUser, from: currentUser, timestamp: Date.now() }); if (!DB.users[toUser].incomingRequests) DB.users[toUser].incomingRequests = []; DB.users[toUser].incomingRequests.push({ from: currentUser, timestamp: Date.now() });
    await syncSaveDB(); alert(`Запрос отправлен пользователю ${toUser}`); renderFriends();
}

function renderFriends() {
    if (!currentUser || !DB.users[currentUser]) return; const user = DB.users[currentUser]; const incomingRequests = user.incomingRequests || [], friends = user.friends || [];
    if (friendsBadge) { if (incomingRequests.length > 0) { friendsBadge.innerText = incomingRequests.length; friendsBadge.style.display = 'block'; } else friendsBadge.style.display = 'none'; }
    if (friendRequestsList) { friendRequestsList.innerHTML = ''; if (requestsCount) requestsCount.innerText = incomingRequests.length > 0 ? `(${incomingRequests.length})` : ''; if (!incomingRequests.length) friendRequestsList.innerHTML = '<div style="color:var(--text-muted);padding:20px;text-align:center;">Нет новых запросов</div>';
    else incomingRequests.forEach((req, i) => { const fromUser = DB.users[req.from]; if (!fromUser) return; const card = document.createElement('div'); card.className = 'friend-card'; const avatarHtml = fromUser.avatar ? `<img src="${fromUser.avatar}">` : `<svg viewBox="0 0 24 24" width="22" height="22" fill="white"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>`;
    card.innerHTML = `<div class="friend-avatar">${avatarHtml}</div><div class="friend-info"><div class="friend-name">${escapeHtml(req.from)}</div><div class="friend-sub">Хочет добавить тебя</div></div><div class="friend-actions"><button class="friend-btn accept" title="Принять"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg></button><button class="friend-btn reject" title="Отклонить"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg></button></div>`;
    card.querySelector('.friend-btn.accept').onclick = async (e) => { e.stopPropagation(); await acceptFriendRequest(i); }; card.querySelector('.friend-btn.reject').onclick = async (e) => { e.stopPropagation(); await rejectFriendRequest(i); }; friendRequestsList.appendChild(card);
    });
    }
    if (friendsList) { friendsList.innerHTML = ''; if (!friends.length) friendsList.innerHTML = '<div style="color:var(--text-muted);padding:20px;text-align:center;">У тебя пока нет друзей</div>';
    else friends.forEach(friendName => { const friend = DB.users[friendName]; if (!friend) return; const card = document.createElement('div'); card.className = 'friend-card'; const avatarHtml = friend.avatar ? `<img src="${friend.avatar}">` : `<svg viewBox="0 0 24 24" width="22" height="22" fill="white"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>`;
    card.innerHTML = `<div class="friend-avatar">${avatarHtml}</div><div class="friend-info"><div class="friend-name">${escapeHtml(friendName)}</div><div class="friend-sub">${friend.liked?.length || 0} любимых треков</div></div><div class="friend-actions"><button class="friend-btn" title="Профиль"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg></button></div>`;
    card.querySelector('.friend-btn').onclick = (e) => { e.stopPropagation(); showFriendProfile(friendName); }; friendsList.appendChild(card);
    });
    }
}

async function acceptFriendRequest(index) { if (!currentUser || !DB.users[currentUser]) return; const user = DB.users[currentUser], req = user.incomingRequests[index]; if (!req) return; if (!user.friends) user.friends = []; user.friends.push(req.from); if (!DB.users[req.from].friends) DB.users[req.from].friends = []; DB.users[req.from].friends.push(currentUser); user.incomingRequests.splice(index, 1); const friendUser = DB.users[req.from]; if (friendUser.friendRequests) friendUser.friendRequests = friendUser.friendRequests.filter(r => r.to !== currentUser); await syncSaveDB(); renderFriends(); }
async function rejectFriendRequest(index) { if (!currentUser || !DB.users[currentUser]) return; const user = DB.users[currentUser], req = user.incomingRequests[index]; if (!req) return; user.incomingRequests.splice(index, 1); const friendUser = DB.users[req.from]; if (friendUser.friendRequests) friendUser.friendRequests = friendUser.friendRequests.filter(r => r.to !== currentUser); await syncSaveDB(); renderFriends(); }

function showFriendProfile(friendName) {
    const friend = DB.users[friendName]; if (!friend) return; const avatarHtml = friend.avatar ? `<img src="${friend.avatar}">` : `<svg viewBox="0 0 24 24" width="40" height="40" fill="white"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>`;
    const liked = friend.liked || [], playlists = friend.playlists || [], history = friend.history || [];
    let html = `<div style="display:flex;align-items:center;gap:20px;margin-bottom:24px;padding-bottom:24px;border-bottom:1px solid var(--glass-border);"><div style="width:80px;height:80px;border-radius:50%;background:var(--accent-gradient);display:flex;align-items:center;justify-content:center;overflow:hidden;flex-shrink:0;">${avatarHtml}</div><div><div style="font-size:26px;font-weight:800;">${escapeHtml(friendName)}</div><div style="font-size:13px;color:var(--text-muted);margin-top:4px;">Участник Wavely</div></div></div>`;
    html += `<div style="margin-bottom:20px;"><h4 style="font-size:14px;font-weight:700;margin-bottom:12px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.5px;">Статистика</h4><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;"><div style="background:rgba(255,255,255,0.03);border:1px solid var(--glass-border);border-radius:14px;padding:14px;text-align:center;"><div style="font-size:22px;font-weight:800;color:var(--accent-color);">${liked.length}</div><div style="font-size:11px;color:var(--text-muted);margin-top:2px;">Любимых</div></div><div style="background:rgba(255,255,255,0.03);border:1px solid var(--glass-border);border-radius:14px;padding:14px;text-align:center;"><div style="font-size:22px;font-weight:800;color:var(--accent-color);">${playlists.length}</div><div style="font-size:11px;color:var(--text-muted);margin-top:2px;">Плейлистов</div></div><div style="background:rgba(255,255,255,0.03);border:1px solid var(--glass-border);border-radius:14px;padding:14px;text-align:center;"><div style="font-size:22px;font-weight:800;color:var(--accent-color);">${history.length}</div><div style="font-size:11px;color:var(--text-muted);margin-top:2px;">В истории</div></div></div></div>`;
    if (liked.length > 0) { html += `<div style="margin-bottom:20px;"><h4 style="font-size:14px;font-weight:700;margin-bottom:12px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.5px;">Топ любимых треков</h4><div style="display:flex;flex-direction:column;gap:8px;">`; liked.slice(0, 5).forEach(track => { html += `<div class="top-item"><div class="top-art"><svg viewBox="0 0 24 24" width="20" height="20" fill="rgba(255,255,255,0.5)"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg></div><div class="top-info"><div class="top-name">${escapeHtml(track.title)}</div><div class="top-sub">${escapeHtml(track.author)}</div></div></div>`; }); html += `</div></div>`; }
    if (profileModalContent) { profileModalContent.innerHTML = html; if (profileModal) profileModal.style.display = 'flex'; }
}

if (friendSearchBtn) friendSearchBtn.addEventListener('click', () => { const query = friendSearchInput?.value.trim(); if (!query) return; renderFriendSearchResults(searchUsers(query)); });
if (friendSearchInput) friendSearchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const query = friendSearchInput.value.trim(); if (!query) return; renderFriendSearchResults(searchUsers(query)); } });
if (profileModal) profileModal.addEventListener('click', (e) => { if (e.target === profileModal) profileModal.style.display = 'none'; });

function showAuth() { if (authScreen) authScreen.classList.add('active'); if (playerScreen) playerScreen.classList.remove('active'); }
let welcomeToastTimeout = null;
let welcomeToastPending = false;

function showWelcomeToast() {
    const toast = $('welcomeToast');
    if (!toast) return;
    clearTimeout(welcomeToastTimeout);
    toast.classList.remove('show');
    void toast.offsetWidth;
    toast.classList.add('show');
    playSound('welcome.mp3');
    welcomeToastTimeout = setTimeout(() => { toast.classList.remove('show'); }, 4000);
}

function showWelcomeToastWhenReady() {
    if (!welcomeToastPending) return;
    const loader = $('appLoader');
    if (loader && !loader.classList.contains('hidden')) return;
    welcomeToastPending = false;
    showWelcomeToast();
}
   // Кастомный заголовок окна + эффект распада на осколки.
const winMinBtn = document.getElementById('winMinBtn');
const winMaxBtn = document.getElementById('winMaxBtn');
const winCloseBtn = document.getElementById('winCloseBtn');

window.__windowCloseAnimationDone = false;
window.__windowCloseAnimationStarted = false;

window.__startWindowCloseAnimation = function startWindowCloseAnimation(snapshotDataUrl = '') {
    if (window.__windowCloseAnimationStarted) return;
    window.__windowCloseAnimationStarted = true;
    window.__windowCloseAnimationDone = false;

    [winMinBtn, winMaxBtn, winCloseBtn].forEach(button => {
        if (button) {
            button.disabled = true;
            button.style.pointerEvents = 'none';
        }
    });

    const finishClose = () => {
        window.__windowCloseAnimationDone = true;
        try {
            if (typeof window.vibeAPI?.windowClose === 'function') window.vibeAPI.windowClose();
            else window.close();
        } catch { window.close(); }
    };

    const makeRootTransparent = () => {
        document.documentElement.style.setProperty('background', 'rgba(0,0,0,0)', 'important');
        document.documentElement.style.setProperty('background-color', 'rgba(0,0,0,0)', 'important');
        if (document.body) {
            document.body.style.setProperty('background', 'rgba(0,0,0,0)', 'important');
            document.body.style.setProperty('background-color', 'rgba(0,0,0,0)', 'important');
        }
    };

    const runFallbackClose = () => {
        makeRootTransparent();
        if (document.body) {
            document.body.style.opacity = '0';
            document.body.style.visibility = 'hidden';
        }
        setTimeout(finishClose, 180);
    };

    if (!snapshotDataUrl || !snapshotDataUrl.startsWith('data:image/')) {
        runFallbackClose();
        return;
    }

    try {
        const viewportWidth = Math.max(1, window.innerWidth || document.documentElement.clientWidth);
        const viewportHeight = Math.max(1, window.innerHeight || document.documentElement.clientHeight);
        const overlay = document.createElement('div');
        Object.assign(overlay.style, {
            position: 'fixed', inset: '0', width: `${viewportWidth}px`, height: `${viewportHeight}px`,
            overflow: 'hidden', pointerEvents: 'none', zIndex: '2147483647',
            background: 'rgba(0,0,0,0)', backgroundColor: 'rgba(0,0,0,0)', perspective: '1400px',
            isolation: 'isolate'
        });
        overlay.style.setProperty('--snapshot-image', `url("${snapshotDataUrl}")`);

        // 40 крупных фрагментов вместо мелкой сетки: спокойный, близкий распад.
        const columns = 8;
        const rows = 5;
        const cellWidth = viewportWidth / columns;
        const cellHeight = viewportHeight / rows;
        const pieces = [];
        const random = () => Math.random();

        for (let row = 0; row < rows; row++) {
            for (let col = 0; col < columns; col++) {
                const x = col * cellWidth;
                const y = row * cellHeight;
                const piece = document.createElement('div');
                const points = [
                    '0% 0%', `${28 + random() * 42}% ${random() * 24}%`,
                    `${100 - random() * 16}% ${25 + random() * 48}%`,
                    `${48 + random() * 35}% 100%`, `${random() * 22}% ${66 + random() * 28}%`
                ].join(', ');
                Object.assign(piece.style, {
                    position: 'absolute', left: `${x}px`, top: `${y}px`,
                    width: `${cellWidth + 1}px`, height: `${cellHeight + 1}px`,
                    clipPath: `polygon(${points})`,
                    backgroundImage: 'var(--snapshot-image)', backgroundColor: 'transparent',
                    backgroundRepeat: 'no-repeat', backgroundSize: `${viewportWidth}px ${viewportHeight}px`,
                    backgroundPosition: `${-x}px ${-y}px`,
                    backfaceVisibility: 'hidden', transformOrigin: 'center center',
                    willChange: 'transform, opacity'
                });

                const centerX = x + cellWidth / 2 - viewportWidth / 2;
                const centerY = y + cellHeight / 2 - viewportHeight / 2;
                // Fragments barely leave their original position, then drift/fall and fade slowly.
                const dx = centerX * 0.055 + (random() - 0.5) * 54;
                const dy = centerY * 0.035 + 18 + random() * 64;
                const rotateX = (random() - 0.5) * 54;
                const rotateY = (random() - 0.5) * 54;
                const rotateZ = (random() - 0.5) * 46;
                const duration = 1420 + random() * 380;
                const delay = random() * 100;
                const depth = 12 + random() * 34;
                const endScale = 0.88 + random() * 0.08;
                pieces.push({
                    element: piece,
                    keyframes: [
                        { transform: 'translate3d(0,0,0) rotateX(0deg) rotateY(0deg) rotateZ(0deg) scale(1)', opacity: 1 },
                        { transform: `translate3d(${dx}px,${dy}px,${depth}px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) rotateZ(${rotateZ}deg) scale(${endScale})`, opacity: 0 }
                    ],
                    options: { duration, delay, easing: 'cubic-bezier(0.22,0.58,0.26,1)', fill: 'forwards' }
                });
                overlay.appendChild(piece);
            }
        }

        // Attach all shards first, then atomically hide the app underneath as the motion begins.
        document.documentElement.appendChild(overlay);
        makeRootTransparent();
        requestAnimationFrame(() => {
            if (document.body) {
                document.body.style.opacity = '0';
                document.body.style.visibility = 'hidden';
                document.body.style.pointerEvents = 'none';
            }
            const animations = pieces.map(({ element, keyframes, options }) => element.animate(keyframes, options));
            Promise.all(animations.map(animation => animation.finished.catch(() => undefined))).then(finishClose);
        });
    } catch (error) {
        console.warn('[Window] Shard close animation failed:', error);
        runFallbackClose();
    }
};

if (winCloseBtn) {
    winCloseBtn.addEventListener('click', () => {
        if (window.__windowCloseAnimationStarted) return;
        window.vibeAPI?.windowClose?.();
    });
}
if (winMinBtn) winMinBtn.addEventListener('click', () => window.vibeAPI?.windowMinimize?.());
if (winMaxBtn) winMaxBtn.addEventListener('click', () => window.vibeAPI?.windowMaximize?.());

// One source of truth for the native/custom bounds animation; never scale/blur the DOM.
if (window.vibeAPI?.onWindowMaximized) {
    window.vibeAPI.onWindowMaximized((isMaximized) => {
        if (winMaxBtn) winMaxBtn.textContent = isMaximized ? '❐' : '□';
        const titlebar = $('customTitlebar');
        if (titlebar) titlebar.style.setProperty('-webkit-app-region', isMaximized ? 'no-drag' : 'drag');
    });
}

// Small, optional UI sound layer. Files may be added gradually to ./sounds/.
const moduleNavSelector = '#navDashboardBtn,#navSearchBtn,#navLikedBtn,#navPlaylistsBtn,#navSettingsBtn,#navStatsBtn,#navFriendsBtn,#ambienceBtn';
document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const control = target.closest('button,a,[role="button"],.nav-btn,.track-card,.track-item');
    if (!control || control.disabled || control.matches('[data-no-ui-sound],.no-ui-sound')) return;
    if (control.matches('#winCloseBtn')) return playUiSound('window-close.wav', 0.13);
    if (control.matches('#winMaxBtn')) return playUiSound('window-toggle.wav', 0.11);
    if (control.matches('#winMinBtn')) return playUiSound('window-minimize.wav', 0.10);
    if (control.matches(moduleNavSelector)) return playUiSound('module.wav', 0.09);
    if (control.matches('.track-card,.track-item')) return playUiSound('track-select.wav', 0.08);
    playUiSound('click.wav', 0.10);
}, true);

document.addEventListener('change', (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio')) {
        playUiSound('toggle.wav', 0.10);
    }
}, true);

// A single short key-tick per keystroke; rate-limited so it stays soft instead of becoming noise.
let lastTypingSoundAt = 0;

document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
    if (!(event.key.length === 1 || event.key === 'Backspace' || event.key === 'Enter')) return;
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable)) return;
    const now = performance.now();
    // Очень мягкий лимит (40 нажатий/сек) — при обычной печати не срабатывает.
    if (now - lastTypingSoundAt < 22) return;
    lastTypingSoundAt = now;
    playUiSound('type.wav', 0.05);
}, true);



async function enterApp(username) {
    const visualInitToken = (enterApp._visualInitToken || 0) + 1;
    enterApp._visualInitToken = visualInitToken;
    currentUser = username; if (authScreen) authScreen.classList.remove('active'); if (playerScreen) playerScreen.classList.add('active');
    welcomeToastPending = true;
    showWelcomeToastWhenReady();
    if (displayUsername) displayUsername.innerText = username;
    // Apply the selected background immediately, but defer building image-heavy galleries
    // and particle DOM until the first screen is interactive.
    loadBackgrounds(false);
    if (miniBgGallery) miniBgGallery.replaceChildren();
    loadFilters(); loadEqSettings(); restoreAmbientMode(); restoreSpatialAudio();
    const scheduleIdle = typeof window.requestIdleCallback === 'function'
        ? callback => window.requestIdleCallback(callback, { timeout: 1200 })
        : callback => setTimeout(callback, 180);
    scheduleIdle(() => {
        if (enterApp._visualInitToken !== visualInitToken || currentUser !== username) return;
        loadBackgrounds(true);
        loadMiniBackgrounds();
        loadParticles();
    });
    updateDashboardStats(); renderPlaylistsGrid(); updateDashboardNowPlaying(); updateUserAvatar(); switchView('dashboard', true);
    restoreVibe();
    startFriendsAutoRefresh();
    void restoreLastPlayback(username);
    // Нормализация временно выключена: не восстанавливаем её из старых настроек.
    isNormalizerEnabled = false;
    if (normalizerToggle) normalizerToggle.checked = false;
    if (!DB.settings) DB.settings = {};
    DB.settings.normalizerEnabled = false;
    void syncSaveDB();
    // Запускаем фоновое обновление импортированных плейлистов
    setTimeout(() => syncImportedPlaylists(), 2500);
}

async function syncImportedPlaylists() {
    if (!currentUser || !DB.users[currentUser]) return;
    const playlists = DB.users[currentUser].playlists || [];
    let hasChanges = false;

    for (const pl of playlists) {
        if (pl.sourceUrl && (pl.sourceUrl.includes('soundcloud.com') || pl.sourceUrl.includes('spotify.com'))) {
            try {
                console.log(`[Sync] Обновляем плейлист "${pl.name}"...`);
                const data = await window.vibeAPI.importPlaylistUrl(pl.sourceUrl);
                if (data && Array.isArray(data.tracks) && data.tracks.length > 0) {
                    // Заменяем треки на актуальные
                    pl.tracks = data.tracks;
                    pl.name = data.name ? data.name.replace(/\s*\(\d+.*\)$/, '') : pl.name; // Убираем "(X tracks)" из названия
                    hasChanges = true;
                }
            } catch (e) {
                console.warn(`[Sync] Не удалось обновить ${pl.name}:`, e);
            }
        }
    }

    if (hasChanges) {
        await syncSaveDB();
        if (currentView === 'playlists') renderPlaylistsGrid();
        console.log('[Sync] Плейлисты успешно обновлены.');
    }
}
async function restoreLastPlayback(username) {
    const savedPlayback = DB.users[username]?.lastPlayback;
    const hasSavedTrack = Boolean(savedPlayback?.track?.url && Number.isFinite(savedPlayback.position));
    const isPlayableQueue = tracks => Array.isArray(tracks) ? tracks.filter(isPlayableTrack) : [];
    if (!hasSavedTrack && !isPlayableQueue(savedPlayback?.queue).length && !isPlayableQueue(savedPlayback?.originalQueue).length) return;

    const uniqueTracks = tracks => {
        const seen = new Set();
        return isPlayableQueue(tracks).filter(track => {
            if (seen.has(track.url)) return false;
            seen.add(track.url);
            return true;
        });
    };
    originalQueue = uniqueTracks(savedPlayback.originalQueue);
    currentQueue = uniqueTracks(savedPlayback.queue);
    if (!originalQueue.length) originalQueue = [...currentQueue];
    if (!currentQueue.length) currentQueue = [...originalQueue];
    if (hasSavedTrack) {
        if (!originalQueue.some(track => track.url === savedPlayback.track.url)) originalQueue.push(savedPlayback.track);
        if (!currentQueue.some(track => track.url === savedPlayback.track.url)) currentQueue.unshift(savedPlayback.track);
    }
    isShuffle = Boolean(savedPlayback.shuffle);
    shuffleBtn?.classList.toggle('active', isShuffle);
    repeatMode = Number.isInteger(savedPlayback.repeatMode) && savedPlayback.repeatMode >= 0 && savedPlayback.repeatMode <= 2
        ? savedPlayback.repeatMode
        : 0;
    repeatBtn?.classList.toggle('active', repeatMode !== 0);
    if (repeatIcon) repeatIcon.innerHTML = repeatMode === 2 ? ICONS.repeatOne : ICONS.repeatOff;
    renderQueue();
    if (!hasSavedTrack) return;

    const requestId = playbackRequestId;
    if (savedPlayback.track.source === 'soundcloud') await loadScWidgetScript();
    if (currentUser !== username || playbackRequestId !== requestId) return;
    await playTrack(savedPlayback.track, Math.max(0, savedPlayback.position), false);
    renderQueue();
}

const spotifyHistoryViews = ['dashboard', 'search', 'playlists', 'liked', 'settings', 'stats', 'friends', 'ambience'];

function updateSpotifyHistoryButtons() {
    if (spotifyBackBtn) spotifyBackBtn.disabled = spotifyViewHistoryIndex <= 0;
    if (spotifyForwardBtn) spotifyForwardBtn.disabled = spotifyViewHistoryIndex >= spotifyViewHistory.length - 1;
}

function navigateSpotifyHistory(direction) {
    const nextIndex = spotifyViewHistoryIndex + direction;
    const nextView = spotifyViewHistory[nextIndex];
    if (!nextView) return;
    spotifyViewHistoryIndex = nextIndex;
    switchView(nextView, true, true);
}

function switchView(viewName, force = false, preserveSpotifyHistory = false) {
    if (viewName === currentView && !force) {
        closeLyricsView();
        if (viewName === 'dashboard') { updateDashboardStats(); updateDashboardNowPlaying(); animateDashboard(); }
        else if (viewName === 'search') { loadRecentlyPlayed(); void showTrendingOrRecommendations(); }
        else if (viewName === 'playlists') renderPlaylistsGrid();
        else if (viewName === 'liked') renderLikedTracks();
        else if (viewName === 'friends') renderFriends();
        return;
    }
    if (!preserveSpotifyHistory && spotifyHistoryViews.includes(viewName)) {
        if (force) {
            spotifyViewHistory = [viewName];
            spotifyViewHistoryIndex = 0;
        } else if (spotifyViewHistory[spotifyViewHistoryIndex] !== viewName) {
            spotifyViewHistory = spotifyViewHistory.slice(0, spotifyViewHistoryIndex + 1);
            spotifyViewHistory.push(viewName);
            spotifyViewHistoryIndex = spotifyViewHistory.length - 1;
        }
    }
    if (seekApplyRaf) { cancelAnimationFrame(seekApplyRaf); seekApplyRaf = 0; }
    pendingSeekSeconds = null;
    const karaokeOverlay = document.getElementById('karaokeOverlay');
    if (karaokeOverlay && !karaokeOverlay.classList.contains('hidden')) {
        karaokeOverlay.classList.add('hidden');
        setTimeout(() => { if (karaokeOverlay.classList.contains('hidden')) karaokeOverlay.style.display = 'none'; }, 300);
    }
    closeLyricsView();
    currentView = viewName;
    updateSpotifyHistoryButtons();
    [dashboardView, tracksView, playlistsView, settingsView, statsView, friendsView, ambienceView].forEach(view => { if (view) view.classList.remove('active'); });
    if (topSearchPanel) topSearchPanel.style.display = 'none';
    if (backToPlBtn) backToPlBtn.style.display = 'none';
    const recentlyPlayedSection = document.getElementById('recentlyPlayedSection');
    if (recentlyPlayedSection) recentlyPlayedSection.style.display = 'none';
    [navDashboardBtn, navSearchBtn, navLikedBtn, navPlaylistsBtn, navSettingsBtn, navStatsBtn, navFriendsBtn, navAmbienceBtn].forEach(button => { if (button) button.classList.remove('active'); });
    if (viewName === 'dashboard') { if (dashboardView) dashboardView.classList.add('active'); if (navDashboardBtn) navDashboardBtn.classList.add('active'); animateDashboard(); }
    else if (viewName === 'search') { if (tracksView) tracksView.classList.add('active'); if (topSearchPanel) topSearchPanel.style.display = 'flex'; if (navSearchBtn) navSearchBtn.classList.add('active'); if (tracksTitleText) tracksTitleText.innerText = 'Поиск'; if (recentlyPlayedSection) recentlyPlayedSection.style.display = 'flex'; loadRecentlyPlayed(); showTrendingOrRecommendations(); }
    else if (viewName === 'playlists') { if (playlistsView) playlistsView.classList.add('active'); if (navPlaylistsBtn) navPlaylistsBtn.classList.add('active'); renderPlaylistsGrid(); }
    else if (viewName === 'liked') { if (tracksView) tracksView.classList.add('active'); if (navLikedBtn) navLikedBtn.classList.add('active'); renderLikedTracks(); }
    else if (viewName === 'settings') { if (settingsView) settingsView.classList.add('active'); if (navSettingsBtn) navSettingsBtn.classList.add('active'); }
    else if (viewName === 'stats') { if (statsView) statsView.classList.add('active'); if (navStatsBtn) navStatsBtn.classList.add('active'); renderStats(); }
    else if (viewName === 'friends') { if (friendsView) friendsView.classList.add('active'); if (navFriendsBtn) navFriendsBtn.classList.add('active'); renderFriends(); }
    else if (viewName === 'ambience') { if (ambienceView) ambienceView.classList.add('active'); if (navAmbienceBtn) navAmbienceBtn.classList.add('active'); }
}

if (navDashboardBtn) navDashboardBtn.addEventListener('click', () => switchView('dashboard')); if (navSearchBtn) navSearchBtn.addEventListener('click', () => switchView('search'));
if (navPlaylistsBtn) navPlaylistsBtn.addEventListener('click', () => switchView('playlists')); if (navLikedBtn) navLikedBtn.addEventListener('click', () => switchView('liked'));
if (navSettingsBtn) navSettingsBtn.addEventListener('click', () => switchView('settings')); if (navStatsBtn) navStatsBtn.addEventListener('click', () => switchView('stats'));
if (navFriendsBtn) navFriendsBtn.addEventListener('click', () => switchView('friends'));
if (navAmbienceBtn) navAmbienceBtn.addEventListener('click', () => switchView('ambience'));
if (spotifyBackBtn) spotifyBackBtn.addEventListener('click', () => navigateSpotifyHistory(-1));
if (spotifyForwardBtn) spotifyForwardBtn.addEventListener('click', () => navigateSpotifyHistory(1));
if ($('spotifyHomeBtn')) $('spotifyHomeBtn').addEventListener('click', () => switchView('dashboard'));
if ($('spotifyTopFriendsBtn')) $('spotifyTopFriendsBtn').addEventListener('click', () => switchView('friends'));
if ($('spotifyTopSettingsBtn')) $('spotifyTopSettingsBtn').addEventListener('click', () => switchView('settings'));
if ($('spotifyTopProfileBtn')) $('spotifyTopProfileBtn').addEventListener('click', () => userProfileBtn?.click());
if ($('spotifyCreatePlaylistBtn')) $('spotifyCreatePlaylistBtn').addEventListener('click', () => createPlaylistBtn?.click());
document.querySelectorAll('[data-app-view]').forEach(button => {
    button.addEventListener('click', () => {
        const viewName = button.dataset.appView;
        if (viewName) switchView(viewName);
    });
});
if ($('spotifyPanelQueueBtn')) $('spotifyPanelQueueBtn').addEventListener('click', () => queueBtn?.click());
if ($('spotifyOpenQueueBtn')) $('spotifyOpenQueueBtn').addEventListener('click', () => queueBtn?.click());
if (spotifyPanelLikeBtn) spotifyPanelLikeBtn.addEventListener('click', () => {
    if (!currentTrack) return;
    toggleLike(currentTrack, spotifyPanelLikeBtn, true);
    updateNowPlayingLikeBtn();
});
document.querySelectorAll('.spotify-quick-link').forEach(button => {
    button.addEventListener('click', () => {
        const viewName = button.dataset.view;
        if (viewName) switchView(viewName);
    });
});

async function logoutCurrentUser() {
    currentUser = null;
    DB.currentUser = null;
    await syncSaveDB();
    if (nowPlayingLikeBtn) nowPlayingLikeBtn.style.display = 'none';
    showAuth();
}
if (logoutBtn) logoutBtn.addEventListener('click', logoutCurrentUser);
if (settingsLogoutBtn) settingsLogoutBtn.addEventListener('click', logoutCurrentUser);

if (deleteAccountBtn) {
    deleteAccountBtn.addEventListener('click', async () => {
        if (!currentUser) return;
        const isConfirmed = confirm(`Вы уверены, что хотите удалить аккаунт "${currentUser}"?\nВсе ваши данные, плейлисты и история будут удалены навсегда.`);
        if (isConfirmed) {
            delete DB.users[currentUser]; DB.currentUser = null;
            await syncSaveDB();
            currentUser = null; currentTrack = null; isPlaying = false; originalQueue = []; currentQueue = [];
            if (isUsingFallback) fallbackAudioPlayer.pause();
            if (widget) { try { widget.pause(); } catch {} }
            clearDynamicBackground();
            showAuth();
        }
    });
}

if (searchTypeTracks) searchTypeTracks.addEventListener('click', () => { searchType = 'tracks'; searchTypeTracks.classList.add('active'); if (searchTypePlaylists) searchTypePlaylists.classList.remove('active'); if (currentView === 'search') searchTracks(); });
if (searchTypePlaylists) searchTypePlaylists.addEventListener('click', () => { searchType = 'playlists'; searchTypePlaylists.classList.add('active'); if (searchTypeTracks) searchTypeTracks.classList.remove('active'); if (currentView === 'search') searchTracks(); });

function updateUserAvatar() {
    if (!currentUser || !DB.users[currentUser]) return;
    const avatarData = DB.users[currentUser].avatar;
    if (userAvatarImg && userAvatarIcon) {
        if (avatarData) { userAvatarImg.src = avatarData; userAvatarImg.style.display = 'block'; userAvatarIcon.style.display = 'none'; }
        else { userAvatarImg.style.display = 'none'; userAvatarIcon.style.display = 'block'; }
    }
    const topAvatar = $('spotifyTopAvatar');
    const topAvatarInitial = $('spotifyAvatarInitial');
    if (topAvatarInitial) topAvatarInitial.textContent = currentUser.charAt(0).toUpperCase() || 'W';
    if (topAvatar) {
        if (avatarData) {
            topAvatar.src = avatarData;
            topAvatar.style.display = 'block';
            if (topAvatarInitial) topAvatarInitial.style.display = 'none';
        } else {
            topAvatar.removeAttribute('src');
            topAvatar.style.display = 'none';
            if (topAvatarInitial) topAvatarInitial.style.display = 'block';
        }
    }
}
if (userProfileBtn) userProfileBtn.addEventListener('click', () => { if (avatarInput) avatarInput.click(); });
if (avatarInput) avatarInput.addEventListener('change', async (e) => { const file = e.target.files?.[0]; if (!file || !currentUser || !DB.users[currentUser]) return; const reader = new FileReader(); reader.onload = async (ev) => { DB.users[currentUser].avatar = ev.target.result; await syncSaveDB(); updateUserAvatar(); }; reader.readAsDataURL(file); });

if (tabLoginBtn && tabRegisterBtn && loginForm && registerForm) {
    tabLoginBtn.addEventListener('click', () => { tabLoginBtn.classList.add('active'); tabRegisterBtn.classList.remove('active'); loginForm.style.display = 'flex'; registerForm.style.display = 'none'; if (authError) { authError.innerText = ''; authError.classList.remove('success'); } });
    tabRegisterBtn.addEventListener('click', () => { tabRegisterBtn.classList.add('active'); tabLoginBtn.classList.remove('active'); registerForm.style.display = 'flex'; loginForm.style.display = 'none'; if (authError) { authError.innerText = ''; authError.classList.remove('success'); } });
}
if (privacyFaqDialog && privacyFaqOpenBtn && privacyFaqCloseBtn) {
    privacyFaqOpenBtn.addEventListener('click', () => {
        if (!privacyFaqDialog.open) privacyFaqDialog.showModal();
    });
    privacyFaqCloseBtn.addEventListener('click', () => privacyFaqDialog.close());
    privacyFaqDialog.addEventListener('click', event => {
        if (event.target === privacyFaqDialog) privacyFaqDialog.close();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && privacyFaqDialog.open) {
            event.preventDefault();
            privacyFaqDialog.close();
        }
    });
}

if (actionLoginBtn) actionLoginBtn.addEventListener('click', async () => {
    const username = loginUsername?.value.trim();
    const password = loginPassword?.value;
    if (!username || !password) {
        if (authError) { authError.innerText = 'Заполните все поля'; authError.classList.remove('success'); }
        return;
    }
    actionLoginBtn.disabled = true;
    try {
        const result = await window.vibeAPI.verifyPassword(username, password);
        if (!result?.success || !DB.users[username]) {
            if (authError) {
                authError.innerText = result?.error === 'storage_error'
                    ? 'Не удалось проверить пароль. Попробуйте позже.'
                    : 'Неверное имя пользователя или пароль';
                authError.classList.remove('success');
            }
            return;
        }
        Object.assign(DB.users[username], result.credential);
        delete DB.users[username].password;
        DB.currentUser = username;
        await syncSaveDB();
        await enterApp(username);
    } catch (error) {
        console.error('[Auth] Не удалось войти:', error);
        if (authError) { authError.innerText = 'Не удалось войти. Попробуйте позже.'; authError.classList.remove('success'); }
    } finally {
        actionLoginBtn.disabled = false;
    }
});

if (actionRegBtn) actionRegBtn.addEventListener('click', async () => {
    const username = regUsername?.value.trim(), password = regPassword?.value;
    if (!username || !password) { if (authError) { authError.innerText = 'Заполните все поля'; authError.classList.remove('success'); } return; }
    if (username.length < 3) { if (authError) { authError.innerText = 'Имя слишком короткое (мин. 3 символа)'; authError.classList.remove('success'); } return; }
    if (password.length < 8) { if (authError) { authError.innerText = 'Пароль должен содержать не менее 8 символов'; authError.classList.remove('success'); } return; }
    if (password.length > 1024) { if (authError) { authError.innerText = 'Пароль слишком длинный'; authError.classList.remove('success'); } return; }
    if (DB.users[username]) { if (authError) { authError.innerText = 'Пользователь уже существует'; authError.classList.remove('success'); } return; }
    actionRegBtn.disabled = true;
    try {
        const hashedPassword = await window.vibeAPI.createPasswordHash(password);
        if (!hashedPassword?.success || !hashedPassword.credential) throw new Error('Не удалось создать защищённый пароль.');
        DB.users[username] = {
            ...hashedPassword.credential,
            liked: [], history: [], playlists: [], backgrounds: [], miniBackgrounds: [],
            activeBg: null, activeMiniBg: null, avatar: null, friends: [], friendRequests: [], incomingRequests: [],
            stats: { totalSeconds: 0, tracksPlayed: 0, daily: {} }
        };
        DB.currentUser = username;
        if (!await syncSaveDB()) {
            delete DB.users[username];
            DB.currentUser = null;
            throw new Error('Не удалось сохранить аккаунт. Попробуйте снова.');
        }
        if (authError) { authError.innerText = 'Аккаунт успешно создан!'; authError.classList.add('success'); }
        setTimeout(() => enterApp(username), 800);
    } catch (error) {
        console.error('[Auth] Не удалось создать аккаунт:', error);
        if (authError) { authError.innerText = error?.message || 'Не удалось создать аккаунт.'; authError.classList.remove('success'); }
    } finally {
        actionRegBtn.disabled = false;
    }
});

function updateSettingsToggleState(input) {
    if (!input || input.type !== 'checkbox') return;
    const row = input.closest('.dynamic-toggle-row');
    if (!row) return;
    row.classList.toggle('is-on', input.checked);
    row.classList.toggle('is-off', !input.checked);
    const title = row.querySelector(':scope > div:first-child');
    if (!title) return;
    let badge = title.querySelector('.setting-state-badge');
    if (!badge) {
        badge = document.createElement('span');
        badge.className = 'setting-state-badge';
        badge.setAttribute('aria-live', 'polite');
        title.appendChild(badge);
    }
    badge.textContent = input.checked ? 'ВКЛЮЧЕНО' : 'ВЫКЛЮЧЕНО';
    input.setAttribute('aria-checked', String(input.checked));
}

function initializeSettingsToggleStates() {
    document.querySelectorAll('.dynamic-toggle-row input[type="checkbox"]').forEach(updateSettingsToggleState);
}

let uiStyleAnimationTimer = null;
let uiStyleViewTransition = null;

function finishUiStyleViewTransition(transition) {
    if (uiStyleViewTransition !== transition) return;
    uiStyleViewTransition = null;
    document.documentElement.classList.remove('ui-style-transition');
    document.documentElement.style.removeProperty('--ui-style-origin-x');
    document.documentElement.style.removeProperty('--ui-style-origin-y');
}

function applyUiStyle(style, { animate = false } = {}) {
    const selectedStyle = style === 'spotify' ? 'spotify' : 'wavely';
    const changed = document.body.dataset.uiStyle !== selectedStyle;
    const root = document.documentElement;
    if (changed && animate) {
        clearTimeout(uiStyleAnimationTimer);
        uiStyleAnimationTimer = null;
        document.body.classList.remove('ui-style-switching');
        if (uiStyleViewTransition) {
            const previousTransition = uiStyleViewTransition;
            uiStyleViewTransition = null;
            previousTransition.skipTransition();
        }
        root.classList.remove('ui-style-transition');
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let usingViewTransition = false;
    if (changed && animate && !reducedMotion && typeof document.startViewTransition === 'function') {
        const bounds = uiStyleSelect?.getBoundingClientRect();
        const originX = bounds && bounds.width > 0 ? bounds.left + bounds.width / 2 : window.innerWidth / 2;
        const originY = bounds && bounds.height > 0 ? bounds.top + bounds.height / 2 : window.innerHeight / 2;
        root.style.setProperty('--ui-style-origin-x', `${originX}px`);
        root.style.setProperty('--ui-style-origin-y', `${originY}px`);
        root.classList.add('ui-style-transition');
        try {
            const transition = document.startViewTransition(() => {
                document.body.dataset.uiStyle = selectedStyle;
            });
            uiStyleViewTransition = transition;
            transition.finished.then(
                () => finishUiStyleViewTransition(transition),
                () => finishUiStyleViewTransition(transition)
            );
            usingViewTransition = true;
        } catch (error) {
            console.warn('[UI] Не удалось запустить анимацию перехода темы:', error);
            root.classList.remove('ui-style-transition');
            root.style.removeProperty('--ui-style-origin-x');
            root.style.removeProperty('--ui-style-origin-y');
        }
    }
    if (!usingViewTransition) document.body.dataset.uiStyle = selectedStyle;
    if (changed && animate && !usingViewTransition && !reducedMotion) {
        document.body.classList.add('ui-style-switching');
        uiStyleAnimationTimer = setTimeout(() => {
            document.body.classList.remove('ui-style-switching');
            uiStyleAnimationTimer = null;
        }, 750);
    }
    if (uiStyleSelect) uiStyleSelect.value = selectedStyle;
    return selectedStyle;
}

function initializeUiStyle() {
    applyUiStyle(DB.settings?.uiStyle);
    uiStyleSelect?.addEventListener('change', () => {
        if (!DB.settings || typeof DB.settings !== 'object' || Array.isArray(DB.settings)) DB.settings = {};
        DB.settings.uiStyle = applyUiStyle(uiStyleSelect.value, { animate: true });
        void syncSaveDB();
    });
}

document.addEventListener('change', event => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'checkbox') updateSettingsToggleState(event.target);
});

let wavelyBootStarted = false;
async function boot() {
    if (wavelyBootStarted) return;
    wavelyBootStarted = true;
    const loader = $('appLoader');
        // Принудительный сброс фона на черный при старте
    const bgLayer = document.getElementById('bgLayer');
    const bgLayer2 = document.getElementById('bgLayer2');
    const dynamicBg = document.getElementById('dynamicBackground');
        // --- Логика перетаскивания меню ---
    const playerScreen = $('playerScreen');
    const sidebar = document.querySelector('.sidebar');
    
    if (sidebar && playerScreen) {
        // Восстанавливаем сохранённую позицию меню при запуске
        const savedLayout = localStorage.getItem('sidebar_layout');
        if (savedLayout === 'top') playerScreen.classList.add('layout-top');
        if (savedLayout === 'right') playerScreen.classList.add('layout-right');

        let isDragging = false;
        let startX = 0, startY = 0;

        sidebar.addEventListener('pointerdown', (e) => {
            if (document.body.dataset.uiStyle === 'spotify') return;
            // Игнорируем клики по кнопкам и профилю
            if (e.target.closest('button, input, .user-profile, .nav-btn, .switch, .badge')) return;
            
            isDragging = true;
            startX = e.clientX;
            startY = e.clientY;
            sidebar.setPointerCapture(e.pointerId);
        });

        sidebar.addEventListener('pointermove', (e) => {
            if (!isDragging) return;
            // Визуальный эффект при перетаскивании
            sidebar.style.opacity = '0.6';
        });

        sidebar.addEventListener('pointerup', (e) => {
            if (!isDragging) return;
            isDragging = false;
            sidebar.style.opacity = '1';
            sidebar.releasePointerCapture(e.pointerId);

            const dx = e.clientX - startX;
            const dy = e.clientY - startY;

            // Если сдвинули мышь меньше, чем на 40 пикселей — это был просто клик, отменяем
            if (Math.abs(dx) < 40 && Math.abs(dy) < 40) return;

            playerScreen.classList.remove('layout-top', 'layout-right');
            
            // Определяем, куда перетащили
            if (e.clientY < 150) {
                // Наверх
                playerScreen.classList.add('layout-top');
                localStorage.setItem('sidebar_layout', 'top');
            } else if (e.clientX < 150) {
                // Налево (по умолчанию)
                localStorage.setItem('sidebar_layout', 'left');
            } else if (e.clientX > window.innerWidth - 150) {
                // Направо
                playerScreen.classList.add('layout-right');
                localStorage.setItem('sidebar_layout', 'right');
            }
        });
    }
    
    if (bgLayer) {
        bgLayer.style.backgroundImage = 'none';
        bgLayer.style.opacity = '1';
        bgLayer.style.transform = 'none';
    }
    if (bgLayer2) {
        bgLayer2.style.backgroundImage = 'none';
        bgLayer2.style.opacity = '0';
        bgLayer2.style.transform = 'none';
    }
    if (dynamicBg) {
        dynamicBg.classList.remove('dynamic-bg-active', 'has-custom-bg');
        dynamicBg.style.removeProperty('--bass-gradient-opacity');
    }
    document.body.classList.remove('dynamic-bg-active', 'has-custom-bg');
    if (loader) loader.classList.remove('hidden');
    await syncLoadDB();
    initializeUiStyle();
    if (volumeRange) {
        const savedVolume = Number(DB.settings?.volume);
        if (Number.isFinite(savedVolume)) volumeRange.value = String(Math.max(0, Math.min(100, savedVolume)));
        applyCurrentVolume();
    }
    initVisualizer();
    startRenderEngine();
    setupCustomSelects();
    if (volumeRange) forceSliderUpdate(volumeRange);
    dynamicBgEnabled = DB.settings?.dynamicBg === true;
    if (dynamicBgToggle) {
        dynamicBgToggle.checked = dynamicBgEnabled;
        dynamicBgToggle.addEventListener('change', () => {
            dynamicBgEnabled = dynamicBgToggle.checked;
            if (!DB.settings) DB.settings = {};
            DB.settings.dynamicBg = dynamicBgEnabled;
            if (!dynamicBgEnabled) clearDynamicBackground();
            else if (currentTrack?.artwork) setDynamicBackground(currentTrack.artwork);
            else applyFilters();
            scheduleDatabaseSave();
        });
    }
    if (miniPlayerBtn) miniPlayerBtn.addEventListener('click', async () => {
        try { const o = await window.vibeAPI?.miniToggle?.(); miniPlayerBtn.classList.toggle('active', o); } catch {}
    });
    if (window.vibeAPI?.onMiniCommand) window.vibeAPI.onMiniCommand(({ action, value }) => {
        if (action === 'sync-close') { miniPlayerBtn?.classList.remove('active'); return; }
        if (action === 'toggle') { if (playPauseBtn) playPauseBtn.click(); }
        else if (action === 'next') playNextTrack(true);
        else if (action === 'prev') playPrevTrack();
        else if (action === 'seek') { const p = Number(value) || 0; if (seekbarRange) { seekbarRange.value = p; forceSliderUpdate(seekbarRange); seekbarRange.dispatchEvent(new Event('input')); } }
        else if (action === 'volume') { if (volumeRange) { volumeRange.value = String(Math.max(0, Math.min(100, Number(value) || 0))); if (isAmbientMode) setAmbientMode(false); else applyCurrentVolume(); forceSliderUpdate(volumeRange); persistVolume(); } }
    });
    if (window.vibeAPI?.onMediaKey) window.vibeAPI.onMediaKey((a) => {
        if (a === 'toggle') { if (playPauseBtn) playPauseBtn.click(); }
        else if (a === 'next') playNextTrack(true);
        else if (a === 'prev') playPrevTrack();
    });
    if (DB.currentUser && DB.users[DB.currentUser]) await enterApp(DB.currentUser);
    else showAuth();
    initializeSettingsToggleStates();
    // Non-critical web widgets are lazy-loaded after the database and initial view are ready.
    setTimeout(() => { void loadScWidgetScript(); void loadSpotifyIframeApi(); }, 0);
    // Wait for the actual first-render prerequisites instead of a fixed timer: fonts,
    // eager/visible images, database-backed state above, and two paint frames. Lazy gallery
    // thumbnails remain deferred so startup does not wait for the entire catalogue.
    try { if (document.fonts?.ready) await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 2500))]); } catch {}
    const firstScreenImages = [...document.querySelectorAll('#authScreen img, #playerScreen img, #appLoader img')].filter(img => {
        const rect = img.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && getComputedStyle(img).visibility !== 'hidden';
    });
    await Promise.all(firstScreenImages.map(img => {
        if (img.complete) return Promise.resolve();
        return new Promise(resolve => { img.addEventListener('load', resolve, { once: true }); img.addEventListener('error', resolve, { once: true }); setTimeout(resolve, 1800); });
    }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (loader) loader.classList.add('hidden');
    showWelcomeToastWhenReady();
    requestAnimationFrame(() => {
        const auth = $('authScreen');
        const player = $('playerScreen');
        const hasActiveScreen = (auth && auth.classList.contains('active')) || (player && player.classList.contains('active'));
        if (hasActiveScreen) return;
        if (DB.currentUser && DB.users[DB.currentUser]) {
            auth?.classList.remove('active');
            if (player) { player.style.display = 'flex'; player.classList.add('active'); player.style.opacity = '1'; player.style.visibility = 'visible'; }
        } else {
            player?.classList.remove('active');
            if (auth) { auth.style.display = 'flex'; auth.classList.add('active'); auth.style.opacity = '1'; auth.style.visibility = 'visible'; }
        }
    });
} // End boot

// Обработчики клавиш (оставляем как есть)
window.addEventListener('keydown', (e) => {
    const el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
    if (e.code === 'Space') { e.preventDefault(); e.stopPropagation(); if (!e.repeat && playPauseBtn) playPauseBtn.click(); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); playNextTrack(true); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); playPrevTrack(); }
}, true);

// Гарантированный запуск независимо от состояния загрузки
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { boot().catch(error => { console.error('[Startup] Initialization failed:', error); $('appLoader')?.classList.add('hidden'); showAuth(); }); });
} else {
    setTimeout(() => { boot().catch(error => { console.error('[Startup] Initialization failed:', error); $('appLoader')?.classList.add('hidden'); showAuth(); }); }, 50);
}

function sendMiniState(overrides = {}) { if (!window.vibeAPI?.miniSendState) return; const state = { title: currentTrack?.title || 'Нет трека', author: currentTrack?.author || '—', artwork: currentTrack?.artwork || null, playing: isPlaying, progress: 0, current: 0, duration: currentTrackDurationMs / 1000, volume: getEffectiveVolume(), miniBg: currentUser && DB.users[currentUser] ? DB.users[currentUser].activeMiniBg : null, ...overrides }; window.vibeAPI.miniSendState(state); }
function sendMiniProgress() { if (!window.vibeAPI?.miniSendState) return; const current = isUsingFallback ? fallbackAudioPlayer.currentTime : (Number(seekbarRange?.value || 0) / 100) * (currentTrackDurationMs / 1000); const duration = currentTrackDurationMs / 1000; sendMiniState({ progress: duration > 0 ? (current / duration) * 100 : 0, current, duration }); }

const updateModal = $('updateModal');
const updateTitle = $('updateTitle');
const updateSub = $('updateSub');
const updateDesc = $('updateDesc');
const updateProgressBar = $('updateProgressBar');
const updateProgressFill = $('updateProgressFill');
const updateActions = $('updateActions');
const updateNowBtn = $('updateNowBtn');
const updateLaterBtn = $('updateLaterBtn');
const checkUpdateBtn = $('checkUpdateBtn');
const updateCheckStatus = $('updateCheckStatus');
let isUpdateDownloaded = false;

if (checkUpdateBtn) {
    checkUpdateBtn.addEventListener('click', async () => {
        checkUpdateBtn.disabled = true;
        if (updateCheckStatus) updateCheckStatus.innerText = 'Проверяем обновления...';
        try { await window.vibeAPI.checkForUpdates(); } 
        catch (error) { console.error('Не удалось проверить обновления:', error); if (updateCheckStatus) updateCheckStatus.innerText = 'Ошибка проверки. Попробуйте позже.'; } 
        finally { checkUpdateBtn.disabled = false; }
    });
}

function showUpdateModal() { if (updateModal) updateModal.classList.add('active'); }
function hideUpdateModal() { if (updateModal) updateModal.classList.remove('active'); }

if (updateNowBtn) {
    updateNowBtn.addEventListener('click', async () => {
        if (isUpdateDownloaded) await window.vibeAPI.installUpdate();
        else {
            updateNowBtn.innerText = 'Скачивание...';
            updateNowBtn.style.pointerEvents = 'none';
            updateLaterBtn.style.display = 'none';
            updateProgressBar.style.display = 'block';
            await window.vibeAPI.downloadUpdate();
        }
    });
}

if (updateLaterBtn) updateLaterBtn.addEventListener('click', hideUpdateModal);

if (window.vibeAPI?.onUpdateEvent) {
    window.vibeAPI.onUpdateEvent((data) => {
        if (!data) return;
        if (data.type === 'checking') { if (updateCheckStatus) updateCheckStatus.innerText = 'Проверяем обновления...'; }
        if (data.type === 'available') {
            playSound('update.mp3');
            if (updateCheckStatus) updateCheckStatus.innerText = `Доступна версия ${data.version}`;
            isUpdateDownloaded = false;
            updateTitle.innerText = 'Доступно обновление';
            updateSub.innerText = `Версия ${data.version}`;
            updateDesc.innerText = data.releaseNotes || 'Новые функции и исправления.';
            updateNowBtn.innerText = 'Скачать и установить';
            updateNowBtn.style.pointerEvents = 'auto';
            updateLaterBtn.style.display = 'block';
            updateProgressBar.style.display = 'none';
            showUpdateModal();
        }
        if (data.type === 'not-available') { if (updateCheckStatus) updateCheckStatus.innerText = 'У вас последняя версия.'; }
        if (data.type === 'error') { if (updateCheckStatus) updateCheckStatus.innerText = data.message || 'Ошибка проверки обновлений.'; }
        if (data.type === 'downloading') {
            if (updateCheckStatus) updateCheckStatus.innerText = `Скачивание обновления: ${data.percent}%`;
            updateProgressFill.style.width = `${data.percent}%`;
            updateNowBtn.innerText = `Скачивание ${data.percent}%`;
        }
        if (data.type === 'downloaded') {
            if (updateCheckStatus) updateCheckStatus.innerText = 'Обновление скачано и готово к установке.';
            isUpdateDownloaded = true;
            updateTitle.innerText = 'Готово к установке';
            updateSub.innerText = 'Обновление скачано';
            updateDesc.innerText = 'Нажмите "Перезапустить", чтобы применить обновление. Это займет пару секунд.';
            updateNowBtn.innerText = 'Перезапустить';
            updateNowBtn.style.pointerEvents = 'auto';
            updateLaterBtn.style.display = 'none';
            updateProgressBar.style.display = 'none';
            showUpdateModal();
        }
    });
}

let draggedItem = null;
let draggedIndex = -1;

function openQueue() {
    if (!queueModal) return;
    clearTimeout(queueCloseTimeout);
    queueModal.style.display = 'flex';
    requestAnimationFrame(() => queueModal.classList.add('queue-open'));
    renderQueue();
}

function closeQueue() {
    if (!queueModal) return;
    queueModal.classList.remove('queue-open');
    clearTimeout(queueCloseTimeout);
    queueCloseTimeout = setTimeout(() => {
        if (!queueModal.classList.contains('queue-open')) queueModal.style.display = 'none';
    }, 220);
}

function renderQueue() {
    renderSpotifyQueuePreview();
    if (!queueList) return;
    if (queueCurrentTrack) {
        if (currentTrack) {
            queueCurrentTrack.innerHTML = `
            <div class="queue-item-art">${currentTrack.artwork ? `<img src="${escapeHtml(currentTrack.artwork)}">` : ICONS.music}</div>
            <div class="queue-item-info"><div class="queue-item-title">${escapeHtml(currentTrack.title)}</div><div class="queue-item-author">${escapeHtml(currentTrack.author)}</div></div>
            <button class="action-btn queue-item-like ${isLiked(currentTrack.url) ? 'liked' : ''}" title="Добавить в любимые" aria-label="Добавить в любимые">${isLiked(currentTrack.url) ? ICONS.heartActive : ICONS.heart}</button>`;
            queueCurrentTrack.querySelector('.queue-item-like').addEventListener('click', event => { event.stopPropagation(); toggleLike(currentTrack, event.currentTarget, true); });
        } else {
            queueCurrentTrack.innerHTML = '<div style="color:var(--text-muted);font-size:14px;">Нет трека</div>';
        }
    }
    const nextTracks = currentQueue.filter(t => t.url !== currentTrack?.url);
    if (nextTracks.length === 0) {
        queueList.innerHTML = '<div style="color:var(--text-muted);font-size:14px;text-align:center;padding:40px;">Очередь пуста</div>';
        return;
    }
    queueList.innerHTML = '';
    nextTracks.forEach((track, index) => {
        const item = document.createElement('div');
        item.className = 'queue-item';
        item.draggable = true;
        item.dataset.index = index;
        item.innerHTML = `
        <div class="queue-drag-handle"><svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M11 18c0 1.1-.9 2-2 2s-2-.9-2-2 .9-2 2-2 2 .9 2 2zm-2-8c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0-6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm6 4c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 2 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg></div>
        <div class="queue-item-art">${track.artwork ? `<img src="${escapeHtml(track.artwork)}">` : ICONS.music}</div>
        <div class="queue-item-info"><div class="queue-item-title">${escapeHtml(track.title)}</div><div class="queue-item-author">${escapeHtml(track.author)}</div></div>
        <button class="action-btn queue-item-like ${isLiked(track.url) ? 'liked' : ''}" title="Добавить в любимые" aria-label="Добавить в любимые">${isLiked(track.url) ? ICONS.heartActive : ICONS.heart}</button>
        <button class="queue-item-remove" title="Удалить"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg></button>`;
        const removeBtn = item.querySelector('.queue-item-remove');
        removeBtn.addEventListener('click', (e) => { e.stopPropagation(); removeTrackFromQueue(index); });
        item.querySelector('.queue-item-like').addEventListener('click', event => { event.stopPropagation(); toggleLike(track, event.currentTarget, true); });
        item.addEventListener('dragstart', handleDragStart);
        item.addEventListener('dragover', handleDragOver);
        item.addEventListener('drop', handleDrop);
        item.addEventListener('dragend', handleDragEnd);
        item.addEventListener('dragleave', handleDragLeave);
        queueList.appendChild(item);
    });
}

function removeTrackFromQueue(index) {
    const nextTracks = currentQueue.filter(t => t.url !== currentTrack?.url);
    const trackToRemove = nextTracks[index];
    if (trackToRemove) {
        currentQueue = currentQueue.filter(t => t.url !== trackToRemove.url);
        originalQueue = originalQueue.filter(t => t.url !== trackToRemove.url);
        renderQueue();
        void persistPlaybackState(true);
    }
}

function clearQueue() {
    if (currentTrack) { currentQueue = [currentTrack]; originalQueue = [currentTrack]; }
    else { currentQueue = []; originalQueue = []; }
    renderQueue();
    void persistPlaybackState(true);
}

function handleDragStart(e) { draggedItem = this; draggedIndex = parseInt(this.dataset.index); this.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; }
function handleDragOver(e) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; this.classList.add('drag-over'); }
function handleDragLeave() { this.classList.remove('drag-over'); }

function handleDrop(e) {
    e.stopPropagation();
    this.classList.remove('drag-over');
    if (draggedItem === this) return;
    const nextTracks = currentQueue.filter(t => t.url !== currentTrack?.url);
    const fromIndex = draggedIndex;
    const toIndex = parseInt(this.dataset.index);
    if (fromIndex !== toIndex) {
        const track = nextTracks.splice(fromIndex, 1)[0];
        nextTracks.splice(toIndex, 0, track);
        currentQueue = currentTrack ? [currentTrack, ...nextTracks] : nextTracks;
        originalQueue = [...currentQueue];
        renderQueue();
        void persistPlaybackState(true);
    }
    return false;
}

function handleDragEnd() {
    this.classList.remove('dragging');
    document.querySelectorAll('.queue-item').forEach(item => { item.classList.remove('drag-over'); });
}

if (queueBtn) queueBtn.addEventListener('click', openQueue);
if (closeQueueBtn) closeQueueBtn.addEventListener('click', closeQueue);
if (clearQueueBtn) clearQueueBtn.addEventListener('click', clearQueue);
if (queueModal) queueModal.addEventListener('click', (e) => { if (e.target === queueModal) closeQueue(); });

const VIBE_CLASSES = { rain: 'vibe-rain', storm: 'vibe-storm', night: 'vibe-night', day: 'vibe-day', nature: 'vibe-nature', snow: 'vibe-snow' };
const VIBE_PARTICLES = { rain: { type: 'rain', mode: 'fall', count: '80', speed: '7' }, storm: { type: 'rain', mode: 'fall', count: '100', speed: '9' }, night: { type: 'stardust', mode: 'float', count: '50', speed: '3' }, day: { type: 'circle', mode: 'float', count: '30', speed: '4' }, nature: { type: 'square', mode: 'float', count: '40', speed: '3' }, snow: { type: 'snow', mode: 'fall', count: '60', speed: '4' } };

let currentVibe = null;
let vibeAutoInterval = null;
let vibeApplyToken = 0;

async function applyVibe(vibe, isAuto = false) {
    if (!Object.prototype.hasOwnProperty.call(VIBE_CLASSES, vibe)) return;
    const applyToken = ++vibeApplyToken;
    const vibeWasAlreadyApplied = currentVibe === vibe;
    currentVibe = vibe;
    Object.values(VIBE_CLASSES).forEach(className => document.body.classList.remove(className));
    document.body.classList.remove('vibe-animated');
    document.body.classList.add(VIBE_CLASSES[vibe], 'vibe-animated');
    updateIconColor();
    const particleConfig = VIBE_PARTICLES[vibe];
    Object.assign(getParticleSettings(), particleConfig);
    DB.settings.currentVibe = vibe;
    DB.settings.vibeAuto = isAuto;
    loadParticles();
    await syncSaveDB();
    if (applyToken !== vibeApplyToken || vibeWasAlreadyApplied) return;

    try {
        const result = await window.vibeAPI.applyVibe(vibe);
        if (applyToken !== vibeApplyToken) return;
        if (resultsList && currentView === 'search') {
            resultsList.innerHTML = '';
            const header = document.createElement('div');
            header.style.cssText = 'font-size:22px;font-weight:800;margin-bottom:20px;color:var(--text-main);';
            header.innerText = `${getVibeName(vibe)} — подобрано для тебя`;
            resultsList.appendChild(header);
            filterAndDisplayResults(result.tracks, { clear: false, emptyMessage: 'Не удалось подобрать полноценные треки' });
        }
    } catch (e) {
        if (applyToken === vibeApplyToken) console.error('Ошибка Vibe Match:', e);
    }
}

function getVibeName(vibe) {
    const names = { rain: 'Дождливый вайб', storm: 'Гроза и драма', night: 'Ночная атмосфера', day: 'Солнечный день', nature: 'Природа и спокойствие', snow: 'Зимний уют' };
    return names[vibe] || vibe;
}

if (vibePresetsContainer) {
    vibePresetsContainer.querySelectorAll('.vibe-preset-card').forEach(card => {
        card.addEventListener('click', async () => {
            const vibe = card.dataset.vibe;
            if (vibeAutoToggle) vibeAutoToggle.checked = false;
            if (vibeAutoInterval) { clearInterval(vibeAutoInterval); vibeAutoInterval = null; }
            vibePresetsContainer.querySelectorAll('.vibe-preset-card').forEach(preset => preset.classList.remove('active'));
            card.classList.add('active');
            await applyVibe(vibe, false);
        });
    });
}

if (vibeAutoToggle) {
    vibeAutoToggle.addEventListener('change', async () => {
        if (vibeAutoToggle.checked) {
            vibeAutoInterval = setInterval(async () => {
                try { const result = await window.vibeAPI.autoDetectVibe(); await applyVibe(result.vibe, true); } catch {}
            }, 30 * 60 * 1000);
            try { const result = await window.vibeAPI.autoDetectVibe(); await applyVibe(result.vibe, true); } catch {}
        } else if (vibeAutoInterval) {
            clearInterval(vibeAutoInterval);
            vibeAutoInterval = null;
            vibeApplyToken++;
        }
        if (!DB.settings) DB.settings = {};
        DB.settings.vibeAuto = vibeAutoToggle.checked;
        await syncSaveDB();
    });
}

async function restoreVibe() {
    const savedVibe = DB.settings?.currentVibe;
    const isAuto = DB.settings?.vibeAuto;
    if (isAuto && vibeAutoToggle) {
        vibeAutoToggle.checked = true;
        try { const result = await window.vibeAPI.autoDetectVibe(); await applyVibe(result.vibe, true); } catch {}
    } else if (savedVibe) {
        await applyVibe(savedVibe, false);
        const card = vibePresetsContainer?.querySelector(`[data-vibe="${savedVibe}"]`);
        if (card) card.classList.add('active');
    }
}

let friendsRefreshInterval = null;
let friendsRefreshInProgress = false;
function startFriendsAutoRefresh() {
    if (friendsRefreshInterval) clearInterval(friendsRefreshInterval);
    friendsRefreshInterval = setInterval(async () => {
        if (document.hidden || !currentUser || friendsRefreshInProgress) return;
        friendsRefreshInProgress = true;
        try {
            const freshDB = await window.vibeAPI.dbLoad();
            if (freshDB && freshDB.users && freshDB.users[currentUser]) {
                const freshUser = freshDB.users[currentUser];
                const currentUserData = DB.users[currentUser];
                const hasNewRequests = (freshUser.incomingRequests?.length || 0) !== (currentUserData.incomingRequests?.length || 0);
                const hasNewFriends = (freshUser.friends?.length || 0) !== (currentUserData.friends?.length || 0);
                if (hasNewRequests || hasNewFriends) {
                    DB.users[currentUser] = freshUser;
                    await syncSaveDB();
                    if (currentView === 'friends') renderFriends();
                    if (friendsBadge) {
                        const count = freshUser.incomingRequests?.length || 0;
                        friendsBadge.innerText = count;
                        friendsBadge.style.display = count > 0 ? 'block' : 'none';
                    }
                }
            }
        } catch (e) { console.error('Ошибка автообновления друзей:', e); }
        finally { friendsRefreshInProgress = false; }
    }, 10000);
}

let sampledBackgroundUrl = null;
let sampledBackgroundBrightness = null;
let backgroundSampleRequest = 0;

let lastSampledBgUrl = null;
let lastSampledBrightness = 0.5;
let lastIconColorSource = null;
let lastIconColorUsesDynamicFilter = false;
let lastIconColorFallback = '';

function updateIconColor() {
    const applyColor = (brightness) => {
        const isLightBackground = brightness > 0.55; // Порог яркости
        const color = isLightBackground ? '#000000' : '#ffffff';
        const hoverColor = isLightBackground ? 'rgba(0, 0, 0, 0.7)' : 'rgba(255, 255, 255, 0.7)';
        
        document.documentElement.style.setProperty('--icon-color', color);
        document.documentElement.style.setProperty('--icon-hover-color', hoverColor);
        document.documentElement.style.setProperty('--adaptive-text-color', color);
        document.documentElement.style.setProperty('--adaptive-muted-text-color', isLightBackground ? '#475569' : '#cbd5e1');
        document.documentElement.style.setProperty('--menu-text-color', isLightBackground ? '#1a1a2e' : '#ffffff');
        document.documentElement.style.setProperty('--menu-text-hover-color', isLightBackground ? 'rgba(26, 26, 46, 0.9)' : 'rgba(255, 255, 255, 0.9)');
        document.documentElement.style.setProperty('--menu-text-muted-color', isLightBackground ? 'rgba(26, 26, 46, 0.65)' : 'rgba(255, 255, 255, 0.6)');
    };

    // 1. Проверяем, есть ли кастомные или динамические обои
    const activeBg = (currentUser && DB.users[currentUser]?.activeBg) || (dynamicBgEnabled ? lastDynamicArt : null);
    const usesDynamicFilter = Boolean(dynamicBgEnabled && activeBg && activeBg === lastDynamicArt);
    const fallbackKey = activeBg ? '' : document.body.className;
    if (activeBg === lastIconColorSource && usesDynamicFilter === lastIconColorUsesDynamicFilter && fallbackKey === lastIconColorFallback) return;
    lastIconColorSource = activeBg;
    lastIconColorUsesDynamicFilter = usesDynamicFilter;
    lastIconColorFallback = fallbackKey;
    const sampleRequest = ++backgroundSampleRequest;
    
    if (activeBg && activeBg.startsWith('data:image')) {
        // Для base64 картинок CORS не мешает — читаем напрямую
        if (activeBg === lastSampledBgUrl) {
            applyColor(lastSampledBrightness);
            return;
        }
        lastSampledBgUrl = activeBg;
        
        const img = new Image();
        img.onload = () => {
            if (sampleRequest !== backgroundSampleRequest) return;
            const canvas = document.createElement('canvas');
            canvas.width = 16; canvas.height = 16;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, 16, 16);
            const data = ctx.getImageData(0, 0, 16, 16).data;
            let r = 0, g = 0, b = 0, count = 0;
            
            for (let i = 0; i < data.length; i += 4) {
                if (data[i+3] === 0) continue; // Пропускаем прозрачные пиксели
                r += data[i]; g += data[i+1]; b += data[i+2];
                count++;
            }
            
            if (count === 0) return applyColor(0.5);
            
            r /= count; g /= count; b /= count;
            // Стандартная формула яркости (Luminance)
            const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
            lastSampledBrightness = lum;
            
            // Если включен dynamicBg, он накладывает фильтр brightness(0.5) — учитываем это
            const filterDarkening = (dynamicBgEnabled && activeBg === lastDynamicArt) ? 0.5 : 1;
            applyColor(lum * filterDarkening);
        };
        img.src = activeBg;
        return;
    }

    // 2. Если обоев нет, смотрим на градиенты Vibe
    const bodyStyle = getComputedStyle(document.body);
    const gradientColors = bodyStyle.backgroundImage.match(/#[\da-f]{3,8}\b|rgba?\([^)]+\)/gi);
    if (gradientColors?.length) {
        const parseColor = (color) => {
            if (color.startsWith('#')) {
                let hex = color.slice(1);
                if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
                return [parseInt(hex.slice(0,2),16), parseInt(hex.slice(2,4),16), parseInt(hex.slice(4,6),16)];
            }
            const values = color.match(/[\d.]+/g);
            return values && values.length >= 3 ? values.slice(0,3).map(Number) : null;
        };
        const brightnesses = gradientColors.map(parseColor).filter(Boolean).map(rgb => (rgb[0]*0.2126 + rgb[1]*0.7152 + rgb[2]*0.0722) / 255);
        if (brightnesses.length) {
            applyColor(brightnesses.reduce((a, b) => a + b, 0) / brightnesses.length);
            return;
        }
    }

    // 3. Дефолт (черный фон)
    applyColor(0.1);
}

const bodyObserver = new MutationObserver(updateIconColor);
bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
const backgroundObserver = new MutationObserver(updateIconColor);
[bgLayer, bgLayer2].forEach(layer => { if (layer) backgroundObserver.observe(layer, { attributes: true, attributeFilter: ['style'] }); });
window.addEventListener('load', updateIconColor, { once: true });
updateIconColor();

const ambienceCards = document.querySelectorAll('.ambience-card');
const timerBtns = document.querySelectorAll('.timer-btn');
const timerDisplay = $('timerDisplay');
const playChillPlaylistBtn = $('playChillPlaylistBtn');
const chillPlaylistStatus = $('chillPlaylistStatus');
const activeSounds = new Map();
let sleepTimer = null;
let timerRemaining = 0;
let fadeOutTimer = null;

function stopAmbienceSound(soundName) {
    const sound = activeSounds.get(soundName);
    if (!sound) return;
    activeSounds.delete(soundName);
    sound.audio.pause();
    sound.audio.removeAttribute('src');
    sound.audio.load();
    const card = [...ambienceCards].find(item => item.dataset.sound === soundName);
    if (card) { card.classList.remove('active', 'loading', 'error'); card.setAttribute('aria-pressed', 'false'); }
    console.log(`[Ambience] ${soundName} остановлен`);
}

function failAmbienceSound(soundName, sound, error) {
    if (activeSounds.get(soundName) !== sound) return;
    console.error(`[Ambience] Не удалось воспроизвести ${soundName}:`, error);
    activeSounds.delete(soundName);
    sound.audio.pause();
    sound.audio.removeAttribute('src');
    sound.audio.load();
    const card = [...ambienceCards].find(item => item.dataset.sound === soundName);
    if (card) { card.classList.remove('active', 'loading'); card.setAttribute('aria-pressed', 'false'); card.classList.add('error'); setTimeout(() => card.classList.remove('error'), 3000); }
}

function playAmbienceSound(soundName, url, volume) {
    if (activeSounds.has(soundName)) return;
    if (!url) {
        console.error(`[Ambience] Для звука ${soundName} не задан URL`);
        const card = [...ambienceCards].find(item => item.dataset.sound === soundName);
        card?.classList.add('error');
        return;
    }
    const audio = new Audio();
    audio.src = url; audio.loop = true; audio.volume = volume / 100; audio.preload = 'auto';
    const sound = { audio, url, volume };
    activeSounds.set(soundName, sound);
    const card = [...ambienceCards].find(item => item.dataset.sound === soundName);
    card?.classList.remove('error', 'active');
    card?.classList.add('loading');
    card?.setAttribute('aria-pressed', 'true');
    audio.addEventListener('playing', () => {
        if (activeSounds.get(soundName) !== sound) return;
        card?.classList.remove('loading', 'error');
        card?.classList.add('active');
        console.log(`[Ambience] ${soundName} играет (${volume}%)`);
    }, { once: true });
    audio.addEventListener('error', () => { failAmbienceSound(soundName, sound, audio.error || new Error('Ошибка загрузки аудио')); }, { once: true });
    audio.play().catch(error => failAmbienceSound(soundName, sound, error));
}

function updateAmbienceVolume(soundName, volume) {
    const sound = activeSounds.get(soundName);
    if (!sound) return;
    sound.volume = volume;
    sound.audio.volume = volume / 100;
}

if (playChillPlaylistBtn) {
    playChillPlaylistBtn.addEventListener('click', async () => {
        playChillPlaylistBtn.disabled = true;
        playChillPlaylistBtn.textContent = 'ЗАГРУЗКА...';
        if (chillPlaylistStatus) chillPlaylistStatus.textContent = 'Загружаю плейлист Chillhop Music...';
        try {
            const playlist = await window.vibeAPI.getChillPlaylist();
            if (!Array.isArray(playlist?.tracks) || playlist.tracks.length === 0) throw new Error('В плейлисте не нашлось доступных треков');
            const firstTrack = playlist.tracks[0];
            setPlaybackQueue(playlist.tracks, firstTrack);
            await playTrack(firstTrack);
            if (chillPlaylistStatus) chillPlaylistStatus.textContent = `Играет ${playlist.name} — ${playlist.tracks.length} спокойных треков в очереди`;
        } catch (error) {
            console.error('Не удалось запустить плейлист Chillhop Music:', error);
            if (chillPlaylistStatus) chillPlaylistStatus.textContent = 'Не удалось загрузить плейлист. Попробуйте ещё раз.';
        } finally {
            playChillPlaylistBtn.disabled = false;
            playChillPlaylistBtn.textContent = 'ВКЛЮЧИТЬ';
        }
    });
}

ambienceCards.forEach(card => {
    const toggleSound = () => {
        const soundName = card.dataset.sound;
        if (!soundName) return;
        const existingSound = activeSounds.get(soundName);
        if (existingSound) { stopAmbienceSound(soundName); return; }
        const volumeSlider = card.querySelector('.ambience-volume');
        const volume = Number(volumeSlider?.value ?? 40);
        playAmbienceSound(soundName, card.dataset.url, volume);
    };
    card.addEventListener('click', event => {
        if (event.target instanceof Element && event.target.closest('.ambience-volume')) return;
        toggleSound();
    });
    card.addEventListener('keydown', event => {
        if (!(event.target instanceof Element) || event.target.closest('.ambience-volume')) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        toggleSound();
    });
    const volumeSlider = card.querySelector('.ambience-volume');
    volumeSlider?.addEventListener('input', event => {
        event.stopPropagation();
        const volume = Number(volumeSlider.value);
        updateAmbienceVolume(card.dataset.sound, volume);
    });
});

function cancelFadeOut(restoreVolume = false) {
    if (fadeOutTimer !== null) { clearInterval(fadeOutTimer); fadeOutTimer = null; }
    if (restoreVolume) { activeSounds.forEach(sound => { sound.audio.volume = sound.volume / 100; }); }
}

function fadeOutAllSounds() {
    cancelFadeOut();
    fadeOutTimer = setInterval(() => {
        for (const [soundName, sound] of activeSounds) {
            if (sound.audio.volume > 0.05) sound.audio.volume = Math.max(0, sound.audio.volume - 0.05);
            else stopAmbienceSound(soundName);
        }
        if (activeSounds.size === 0) { clearInterval(fadeOutTimer); fadeOutTimer = null; console.log('[Ambience] Все звуки остановлены таймером'); }
    }, 200);
}

function startSleepTimer(minutes) {
    if (sleepTimer !== null) { clearInterval(sleepTimer); sleepTimer = null; }
    cancelFadeOut(true);
    timerRemaining = 0;
    if (minutes === 0) {
        timerBtns.forEach(button => button.classList.remove('active'));
        if (timerDisplay) timerDisplay.textContent = '';
        return;
    }
    timerRemaining = minutes * 60;
    sleepTimer = setInterval(() => {
        timerRemaining--;
        const mins = Math.floor(timerRemaining / 60);
        const secs = timerRemaining % 60;
        if (timerDisplay) timerDisplay.textContent = `${mins}:${String(secs).padStart(2, '0')}`;
        if (timerRemaining <= 0) {
            clearInterval(sleepTimer); sleepTimer = null; timerRemaining = 0;
            if (timerDisplay) timerDisplay.textContent = 'Сон';
            timerBtns.forEach(button => button.classList.remove('active'));
            fadeOutAllSounds();
        }
    }, 1000);
    if (timerDisplay) timerDisplay.textContent = `${minutes}:00`;
}

timerBtns.forEach(button => {
    button.addEventListener('click', () => {
        timerBtns.forEach(timerButton => timerButton.classList.remove('active'));
        button.classList.add('active');
        startSleepTimer(Number(button.dataset.minutes));
    });
});

window.addEventListener('beforeunload', () => {
    for (const sound of activeSounds.values()) { 
        sound.audio.pause(); 
        sound.audio.removeAttribute('src'); 
        sound.audio.load(); 
    }
    activeSounds.clear();
    if (sleepTimer !== null) clearInterval(sleepTimer);
    cancelFadeOut();
});
