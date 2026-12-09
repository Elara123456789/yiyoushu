'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const https = require('node:https');
const { checkProduction } = require('../server/alipay/production-check');

function info() {
  return { app_id: '2021007131663714', mode: 'real', gateway: 'https://openapi.alipay.com/gateway.do' };
}

test('requires a signed trade-not-exist response and never supplies payment arguments', async () => {
  let received;
  const report = await checkProduction({
    keys: { info },
    client: { queryTrade: async number => {
      received = number;
      return { ok: false, reason: 'ACQ.TRADE_NOT_EXIST', sign_verified: true };
    } },
  });
  assert.match(received, /^APCHECK[0-9a-f]{32}$/);
  assert.equal(report.signed_query_accepted, true);
  assert.equal(report.order_created, false);
  assert.equal(report.payment_attempted, false);
  assert.equal(report.production_ready_claimed, false);
});

test('an unsigned error is not proof of valid production signing', async () => {
  const report = await checkProduction({ keys: { info }, client: {
    queryTrade: async () => ({ ok: false, reason: 'ACQ.TRADE_NOT_EXIST', sign_verified: false }),
  } });
  assert.equal(report.signed_query_accepted, false);
});

test('refuses to contact non-production gateways or the wrong app', async () => {
  for (const changed of [{ mode: 'sandbox' }, { gateway: 'https://example.com' }, { app_id: 'wrong' }]) {
    const report = await checkProduction({
      keys: { info: () => ({ ...info(), ...changed }) },
      client: { queryTrade: async () => assert.fail('must not contact gateway') },
    });
    assert.equal(report.query_attempted, false);
    assert.equal(report.reason, 'production_config_mismatch');
  }
});

test('never returns exception messages or uncontrolled gateway errors', async () => {
  const secret = 'SENSITIVE_SENTINEL';
  const thrown = await checkProduction({ keys: { info }, client: {
    queryTrade: async () => { throw new Error(secret); },
  } });
  const response = await checkProduction({ keys: { info }, client: {
    queryTrade: async () => ({ reason: secret, message: secret, raw: secret }),
  } });
  assert.ok(!JSON.stringify([thrown, response]).includes(secret));
});

test('malformed configured public key is reported without sending a signed query', async () => {
  const report = await checkProduction({
    keys: { info, load: () => ({ alipayPublic: 'NOT_A_KEY_SENTINEL' }) },
    client: { queryTrade: async () => assert.fail('must not query with invalid verify material') },
  });
  assert.equal(report.alipay_public_key_format_valid, false);
  assert.equal(report.query_attempted, false);
  assert.equal(report.reason, 'alipay_public_key_format_error');
  assert.ok(!JSON.stringify(report).includes('NOT_A_KEY_SENTINEL'));
});

for (const signed of [true, false]) {
  test(`actual query client preserves error-response signature verification: ${signed}`, async t => {
    const keys = require('../server/alipay/keys');
    const client = require('../server/alipay/client');
    const originalLoad = keys.load;
    const originalGet = https.get;
    t.after(() => { keys.load = originalLoad; https.get = originalGet; });
    // Ephemeral test credentials only. No .env or deployed credentials are accessed.
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });
    const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' });
    keys.load = () => ({ mode: 'real', appId: '2021007131663714', gateway: info().gateway,
      appPrivate: privatePem, alipayPublic: publicPem });
    const body = JSON.stringify({ code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST', sub_msg: 'Trade not exist' });
    let signature = crypto.sign('RSA-SHA256', Buffer.from(body), pair.privateKey).toString('base64');
    if (!signed) signature = Buffer.alloc(256).toString('base64');
    const payload = '{"alipay_trade_query_response":' + body + ',"sign":' + JSON.stringify(signature) + '}';
    https.get = (url, options, callback) => {
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('method'), 'alipay.trade.query');
      assert.deepEqual(JSON.parse(parsed.searchParams.get('biz_content')), { out_trade_no: 'READONLY_TEST' });
      const request = new EventEmitter();
      request.destroy = () => {};
      queueMicrotask(() => {
        const response = new EventEmitter();
        response.statusCode = 200;
        response.setEncoding = () => {};
        callback(response);
        response.emit('data', payload);
        response.emit('end');
      });
      return request;
    };
    const result = await client.queryTrade('READONLY_TEST');
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'ACQ.TRADE_NOT_EXIST');
    assert.equal(result.sign_verified, signed);
    assert.equal(result.response_signature_present, true);
  });
}
