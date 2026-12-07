const WavelyVisualUtils = (() => {
  'use strict';
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value) || 0));
  function parseHexColor(value) {
    const match = /^#?([0-9a-f]{6})$/i.exec(String(value || '').trim());
    if (!match) return [8, 9, 16];
    return [0, 2, 4].map(index => parseInt(match[1].slice(index, index + 2), 16));
  }
  function linearize(channel) {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  }
  function contrastPalette(hex) {
    const [r, g, b] = parseHexColor(hex).map(linearize);
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const lightBackground = luminance > 0.42;
    return lightBackground
      ? { luminance, lightBackground, ink: '#15171c', muted: 'rgba(21,23,28,.48)', accent: '#3049b8', shadow: 'rgba(0,0,0,.16)' }
      : { luminance, lightBackground, ink: '#f8f9ff', muted: 'rgba(248,249,255,.42)', accent: '#b9c6ff', shadow: 'rgba(0,0,0,.28)' };
  }
  function correctedLyricsTime(positionSeconds, delayMs = 90) {
    const position = Math.max(0, Number(positionSeconds) || 0);
    const delay = clamp(delayMs, 0, 500) / 1000;
    return Math.max(0, position - delay);
  }
  function clampImageOffset(offsetPercent, paneSize, imageSize) {
    const freeSpace = Math.max(0, (Math.max(0, paneSize) - Math.max(0, imageSize)) / 2);
    const maxPercent = imageSize > 0 ? (freeSpace / imageSize) * 100 : 0;
    return clamp(offsetPercent, -maxPercent, maxPercent);
  }
  return { clamp, parseHexColor, contrastPalette, correctedLyricsTime, clampImageOffset };
})();
if (typeof window !== 'undefined') window.WavelyVisualUtils = WavelyVisualUtils;
if (typeof module !== 'undefined' && module.exports) module.exports = WavelyVisualUtils;
