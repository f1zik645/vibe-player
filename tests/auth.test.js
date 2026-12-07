'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { hashPassword, verifyPassword, migrateLegacyPassword } = require('../auth');

test('password hashes verify only the matching password and contain no plaintext', async () => {
    const password = 'correct horse battery staple';
    const credential = await hashPassword(password);

    assert.equal(credential.passwordAlgorithm, 'scrypt');
    assert.notEqual(credential.passwordHash, password);
    assert.equal(await verifyPassword(password, credential), true);
    assert.equal(await verifyPassword('incorrect password', credential), false);
    assert.equal(await verifyPassword(password, { ...credential, passwordHash: 'invalid' }), false);
});

test('legacy plaintext credentials migrate to scrypt and remove the plaintext field', async () => {
    const user = { password: 'legacy password', liked: [] };
    const credential = await migrateLegacyPassword(user, 'legacy password');

    assert.deepEqual(credential, {
        passwordAlgorithm: 'scrypt',
        passwordSalt: user.passwordSalt,
        passwordHash: user.passwordHash
    });
    assert.equal(Object.hasOwn(user, 'password'), false);
    assert.equal(await verifyPassword('legacy password', user), true);
    assert.equal(await migrateLegacyPassword(user, 'wrong password'), null);
});
