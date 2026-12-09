'use strict';

const { randomBytes } = require('crypto');
const EXPECTED_APP_ID = '2021007131663714';
const EXPECTED_GATEWAY = 'https://openapi.alipay.com/gateway.do';

// Uses only alipay.trade.query. No order, cashier, wallet, or payment creation.
// Injected dependencies let tests run without loading any deployment credentials.
async function checkProduction(deps) {
  const client = deps ? deps.client : require('./client');
  const keys = deps ? deps.keys : require('./keys');
  const report = {
    scope: 'production_read_only_trade_query',
    checked_at: new Date().toISOString(),
    app_id_matches: false,
    production_gateway_matches: false,
    query_attempted: false,
    response_signature_verified: false,
    signed_query_accepted: false,
    order_created: false,
    payment_attempted: false,
    private_key_exposed: false,
    production_ready_claimed: false,
  };
  try {
    const info = keys.info();
    report.app_id_matches = info.app_id === EXPECTED_APP_ID;
    report.production_gateway_matches = info.mode === 'real' && info.gateway === EXPECTED_GATEWAY;
    if (!report.app_id_matches || !report.production_gateway_matches) {
      return { ...report, reason: 'production_config_mismatch' };
    }
    // A random query reference is not an order and is never stored or submitted for payment.
    const probe = 'APCHECK' + randomBytes(16).toString('hex');
    report.query_attempted = true;
    const result = await client.queryTrade(probe);
    report.response_signature_verified = result.sign_verified === true;
    report.signed_query_accepted = result.ok === false
      && result.reason === 'ACQ.TRADE_NOT_EXIST'
      && report.response_signature_verified;
    if (report.signed_query_accepted) return { ...report, reason: 'signed_trade_not_exist_response' };
    const allowed = new Set([
      'network_error', 'non_json_response', 'bad_response',
      'ACQ.TRADE_NOT_EXIST', 'isv.invalid-signature', 'isv.invalid-app-id',
      'isv.missing-signature', 'isv.app-id-not-exist', 'aop.invalid-app-auth-token',
      'isv.insufficient-isv-permissions',
    ]);
    return { ...report, reason: allowed.has(result.reason) ? result.reason : 'query_not_verified' };
  } catch {
    // Never serialize exception messages, response bodies, signatures, URLs, or key material.
    return { ...report, reason: 'key_signing_or_check_error' };
  }
}

module.exports = { checkProduction };
