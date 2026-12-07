'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const KEY_LENGTH = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

async function hashPassword(password) {
    if (typeof password !== 'string' || password.length === 0 || password.length > 1024) {
        throw new TypeError('Пароль должен содержать от 1 до 1024 символов.');
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const derivedKey = await scrypt(password, salt, KEY_LENGTH, SCRYPT_OPTIONS);
    return {
        passwordAlgorithm: 'scrypt',
        passwordSalt: salt,
        passwordHash: derivedKey.toString('hex')
    };
}

async function verifyPassword(password, credential) {
    if (typeof password !== 'string' || password.length === 0 || password.length > 1024) return false;
    if (credential?.passwordAlgorithm !== 'scrypt' ||
        typeof credential.passwordSalt !== 'string' ||
        !/^[a-f\d]{32}$/i.test(credential.passwordSalt) ||
        typeof credential.passwordHash !== 'string' ||
        !/^[a-f\d]{128}$/i.test(credential.passwordHash)) return false;

    const expected = Buffer.from(credential.passwordHash, 'hex');
    const actual = await scrypt(password, credential.passwordSalt, KEY_LENGTH, SCRYPT_OPTIONS);
    return crypto.timingSafeEqual(actual, expected);
}

function verifyLegacyPassword(password, storedPassword) {
    if (typeof password !== 'string' || typeof storedPassword !== 'string') return false;
    const actual = Buffer.from(password, 'utf8');
    const expected = Buffer.from(storedPassword, 'utf8');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function migrateLegacyPassword(user, password) {
    if (!user || typeof user !== 'object' || !verifyLegacyPassword(password, user.password)) return null;
    const credential = await hashPassword(password);
    Object.assign(user, credential);
    delete user.password;
    return credential;
}

module.exports = { hashPassword, verifyPassword, verifyLegacyPassword, migrateLegacyPassword };
