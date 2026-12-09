#!/usr/bin/env node
'use strict';

// Load /workspace/skill.env via Node's --env-file option, never via application imports.
async function main() {
  if (!process.env.SKILL_TOKEN) throw new Error('SKILL_TOKEN_NOT_SET');
  const response = await fetch('https://yiyoushu-agent.onrender.com/api/skill/production-check', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
    headers: { 'X-Skill-Token': process.env.SKILL_TOKEN },
  });
  if (!response.ok) throw new Error('DIAGNOSTIC_HTTP_' + response.status);
  const report = await response.json();
  if (report.scope !== 'production_read_only_trade_query') throw new Error('UNEXPECTED_RESPONSE');
  console.log(JSON.stringify(report, null, 2));
}

main().catch(error => {
  const code = String(error.message || 'CHECK_FAILED');
  console.error(/^(SKILL_TOKEN_NOT_SET|DIAGNOSTIC_HTTP_\d+|UNEXPECTED_RESPONSE)$/.test(code) ? code : 'CHECK_FAILED');
  process.exitCode = 1;
});
