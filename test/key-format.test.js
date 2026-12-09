'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const signer = require('../server/alipay/sign');
const { rsaKey } = require('../server/alipay/key-format');
const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const params = { app_id: 'test-only', method: 'alipay.trade.query', sign_type: 'RSA2' };

for (const type of ['pkcs8', 'pkcs1']) {
  test('accepts official-style Base64 ' + type + ' private keys and SPKI public keys', () => {
    const privateBody = pair.privateKey.export({ type, format: 'der' }).toString('base64');
    const publicBody = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const signature = signer.sign(params, privateBody);
    assert.equal(signer.verifyContent(signer.buildSignContent(params), signature, publicBody), true);
  });
}

test('preserves support for PEM, escaped newlines, and RSA KeyObjects', () => {
  const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n');
  const signature = signer.sign(params, pem);
  assert.equal(signer.verifyContent(signer.buildSignContent(params), signature, pair.publicKey), true);
  assert.equal(signer.verifyContent(signer.buildSignContent(params), signer.sign(params, pair.privateKey), pair.publicKey), true);
});

test('rejects malformed or non-RSA keys without echoing their contents', () => {
  const bad = 'SECRET_SENTINEL_invalid_key';
  assert.throws(() => rsaKey(bad, 'private'), error => !error.message.includes(bad));
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  assert.throws(() => rsaKey(ec.privateKey, 'private'), /Invalid RSA/);
  assert.equal(signer.verifyContent('data', 'bad-signature', bad), false);
});
