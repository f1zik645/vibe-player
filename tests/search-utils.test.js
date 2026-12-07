'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { rankSearchResults, scoreTrackRelevance } = require('../search-utils');

test('ranks the requested song and artist above unrelated titles', () => {
    const correct = { title: 'Bad Guy', author: 'Billie Eilish' };
    const results = [
        { title: 'Happy', author: 'Pharrell Williams' },
        { title: 'Bad Guy (Live)', author: 'Various Uploads' },
        correct
    ];

    assert.equal(rankSearchResults(results, 'Billie Eilish - Bad Guy')[0], correct);
    assert.deepEqual(rankSearchResults([{ title: 'Happy', author: 'Pharrell Williams' }], 'Billie Eilish - Bad Guy'), []);
});

test('handles reversed artist-title order, punctuation, and diacritics', () => {
    const result = { title: 'Beyoncé - Déjà Vu', author: 'Beyoncé' };
    assert.ok(scoreTrackRelevance(result, 'Deja Vu - Beyonce') > 80);
    assert.equal(rankSearchResults([result], 'Beyonce - Deja Vu').length, 1);
});

test('supports unseparated title-and-artist searches while preferring title matches', () => {
    const correct = { title: 'One More Time', author: 'Daft Punk' };
    const results = [
        { title: 'Another Time', author: 'Unknown' },
        correct
    ];
    assert.equal(rankSearchResults(results, 'Daft Punk One More Time')[0], correct);
});

test('allows an exact artist-only query but filters unrelated results', () => {
    const artistTrack = { title: 'Blue Monday', author: 'New Order' };
    const results = [artistTrack, { title: 'Dancing Queen', author: 'ABBA' }];
    assert.deepEqual(rankSearchResults(results, 'New Order'), [artistTrack]);
});
