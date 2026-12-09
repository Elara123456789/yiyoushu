'use strict';
const crypto = require('crypto');

// Alipay's key tool can export a Base64 DER body without PEM delimiters.
// Parse in server memory only. Never print or export key material.
function rsaKey(value, kind) {
  const failure = () => new Error('Invalid RSA ' + kind + ' key configuration');
  if (value instanceof crypto.KeyObject) {
    if (value.type !== kind || value.asymmetricKeyType !== 'rsa') throw failure();
    return value;
  }
  if (typeof value !== 'string' && !Buffer.isBuffer(value)) throw failure();
  const text = String(value).replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').trim();
  if (!text || (kind === 'public' && /PRIVATE KEY/.test(text))) throw failure();
  const create = kind === 'private' ? crypto.createPrivateKey : crypto.createPublicKey;
  if (text.includes('-----BEGIN ')) {
    try {
      const key = create(text);
      if (key.type === kind && key.asymmetricKeyType === 'rsa') return key;
    } catch {}
    throw failure();
  }
  if (!/^[A-Za-z0-9+/=\s]+$/.test(text)) throw failure();
  const der = Buffer.from(text.replace(/\s/g, ''), 'base64');
  for (const type of kind === 'private' ? ['pkcs8', 'pkcs1'] : ['spki', 'pkcs1']) {
    try {
      const key = create({ key: der, format: 'der', type });
      if (key.type === kind && key.asymmetricKeyType === 'rsa') return key;
    } catch {}
  }
  throw failure();
}

module.exports = { rsaKey };
