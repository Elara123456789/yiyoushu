'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

test('production diagnostic route requires the existing Skill token and refuses local mode', async t => {
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const allocated = server.address().port;
      server.close(() => resolve(allocated));
    });
  });
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(ALIPAY_|SKILL_|AI_)/.test(name)) delete env[name];
  }
  const token = randomBytes(24).toString('hex');
  Object.assign(env, { PORT: String(port), HOST: '127.0.0.1', ALIPAY_ENV: 'local',
    PAYMENT_PROVIDER: 'mock', SKILL_TOKEN: token, AI_MODE: 'rules' });
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: path.join(__dirname, '..'), env, stdio: 'ignore', windowsHide: true,
  });
  t.after(() => child.kill());
  const base = 'http://127.0.0.1:' + port;
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error('Test server exited before readiness');
    try { ready = (await fetch(base + '/api/health')).ok; } catch {}
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'local test server should become ready');
  for (const supplied of [null, 'wrong-token']) {
    const headers = supplied ? { 'X-Skill-Token': supplied } : {};
    const response = await fetch(base + '/api/skill/production-check', { method: 'POST', headers });
    assert.equal(response.status, 401);
  }
  const response = await fetch(base + '/api/skill/production-check', {
    method: 'POST', headers: { 'X-Skill-Token': token },
  });
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.equal(report.query_attempted, false);
  assert.equal(report.reason, 'production_config_mismatch');
  assert.equal(report.order_created, false);
  assert.equal(report.payment_attempted, false);
});
