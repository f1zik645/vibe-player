// discord-rpc.js
const RPC = require('discord-rpc');
const clientId = '1555990246624198747'; // Замени на свой ID из Discord Developer Portal

let rpcClient = null;
let startTimestamp = null;

// Инициализация Discord RPC
async function initDiscordRPC() {
    try {
        rpcClient = new RPC.Client({ transport: 'ipc' });
        
        rpcClient.on('ready', () => {
            console.log('[Discord RPC] Подключено к Discord');
            startTimestamp = Date.now();
        });
        
        await rpcClient.login({ clientId }).catch(err => {
            console.error('[Discord RPC] Ошибка подключения:', err.message);
            rpcClient = null;
        });
    } catch (err) {
        console.error('[Discord RPC] Не удалось инициализировать:', err.message);
    }
}

// Обновление статуса (вызывается при смене трека)
function updateDiscordPresence(trackData) {
    if (!rpcClient) return;
    
    if (!trackData) {
        // Если трек не играет - очищаем статус
        rpcClient.clearActivity().catch(() => {});
        return;
    }
    
    const activity = {
        details: trackData.title || 'Неизвестный трек',
        state: ` ${trackData.author || 'Неизвестный исполнитель'}`,
        startTimestamp: startTimestamp,
        largeImageKey: 'chatgpt_image_3_2026_21_59_15',  // Название загруженной картинки в Discord
        largeImageText: 'Wavely',
        smallImageKey: 'play', // Можно загрузить иконку play/pause
        smallImageText: 'Слушает музыку',
        instance: false
    };
    
    rpcClient.setActivity(activity).catch(err => {
        console.error('[Discord RPC] Ошибка обновления статуса:', err.message);
    });
}

// Очистка статуса (при закрытии приложения)
function clearDiscordPresence() {
    if (rpcClient) {
        rpcClient.clearActivity().catch(() => {});
        rpcClient.destroy();
        rpcClient = null;
    }
}

module.exports = { initDiscordRPC, updateDiscordPresence, clearDiscordPresence };