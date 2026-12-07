'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLRC, hasSyncedLyrics, toLrcTimestamp } = require('../lyrics-utils');

test('parses several timestamps on one lyric line and sorts by time', () => {
  const actual = parseLRC('[00:03.00]Later\n[00:01.50][00:02.00]Repeat');
  assert.deepEqual(actual, [
    { time: 1.5, text: 'Repeat' },
    { time: 2, text: 'Repeat' },
    { time: 3, text: 'Later' }
  ]);
});

test('applies signed LRC offset metadata in milliseconds', () => {
  const actual = parseLRC('[ti:Example]\n[offset:-500]\n[00:01.00]Line one\n[00:02.00]Line two');
  assert.deepEqual(actual, [
    { time: 0.5, text: 'Line one' },
    { time: 1.5, text: 'Line two' }
  ]);
  assert.deepEqual(parseLRC('[offset:+250]\n[00:01.00]Line'), [{ time: 1.25, text: 'Line' }]);
});

test('supports one-, two- and three-digit decimal fractions', () => {
  assert.deepEqual(parseLRC('[00:01.5]A\n[00:02.05]B\n[00:03,125]C'), [
    { time: 1.5, text: 'A' },
    { time: 2.05, text: 'B' },
    { time: 3.125, text: 'C' }
  ]);
});

test('removes inline word timestamps while keeping the line start time', () => {
  assert.deepEqual(parseLRC('[00:15.00]<00:15.00>Hello <00:15.30>there'), [
    { time: 15, text: 'Hello there' }
  ]);
});

test('ignores metadata, empty timed lines and malformed text', () => {
  assert.deepEqual(parseLRC('[ar:Artist]\n[00:02.00]\nnot a timestamp\n[00:03.00]Visible'), [
    { time: 3, text: 'Visible' }
  ]);
  assert.equal(hasSyncedLyrics('plain lyrics\nwithout timestamps'), false);
  assert.equal(hasSyncedLyrics('[01:02.25]timed'), true);
});

test('formats timestamps without losing minute rollover', () => {
  assert.equal(toLrcTimestamp(61.239), '[01:01.24]');
  assert.equal(toLrcTimestamp(59.999), '[01:00.00]');
  assert.equal(toLrcTimestamp(-1), '[00:00.00]');
});
