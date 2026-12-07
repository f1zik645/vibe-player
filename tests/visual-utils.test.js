'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { contrastPalette, correctedLyricsTime, clampImageOffset } = require('../visual-utils');

test('auto contrast selects a dark foreground on light backgrounds', () => {
  assert.equal(contrastPalette('#ffffff').lightBackground, true);
  assert.equal(contrastPalette('#ffffff').ink, '#15171c');
  assert.equal(contrastPalette('#f5edcf').ink, '#15171c');
});

test('auto contrast selects a light foreground on dark backgrounds', () => {
  assert.equal(contrastPalette('#080910').lightBackground, false);
  assert.equal(contrastPalette('#080910').ink, '#f8f9ff');
});

test('sync delay never allows the lyric position to lead the audio', () => {
  assert.equal(correctedLyricsTime(10, 90), 9.91);
  assert.equal(correctedLyricsTime(0.02, 90), 0);
  assert.equal(correctedLyricsTime(10, -50), 10);
});

test('image offsets clamp to the container free space', () => {
  assert.equal(clampImageOffset(100, 500, 300), 33.33333333333333);
  assert.equal(clampImageOffset(-100, 500, 300), -33.33333333333333);
  assert.equal(clampImageOffset(10, 200, 300), 0);
});
