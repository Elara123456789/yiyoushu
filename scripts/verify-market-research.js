'use strict';
/**
 * 需求 4 · 商品级结构化调研数据校验
 *
 * 校验：行数、字段完整、结构一致、记录唯一、可信度取值、采集时间统一。
 * 输出：成功 / 失败 / 异常（非阻断）记录。退出码非 0 表示校验失败。
 */
const assert = require('node:assert/strict');
const mr = require('../server/market-research');

const COLS = mr.COLUMNS;
const ROWS = mr.ROWS;
const ok = [];
const failed = [];
const warnings = [];

function check(name, fn) {
  try {
    fn();
    ok.push(name);
  } catch (e) {
    failed.push({ name, error: e.message });
  }
}

check('列数为 12 且与需求 4 字段一致', () => {
  assert.equal(COLS.length, 12);
  assert.deepEqual(COLS, ['品类', '平台', '商家/店铺', '商品名称', '规格', '价格', '销量', '评价数', '链接', '采集时间', '可信度', '备注']);
});

check('行数为 38', () => assert.equal(ROWS.length, 38));

check('每行字段完整（12 个，非空）', () => {
  for (const [i, r] of ROWS.entries()) {
    for (const c of COLS) {
      assert.ok(c in r, `第${i + 1}行缺字段 ${c}`);
      assert.ok(r[c] !== undefined && r[c] !== null && String(r[c]).trim() !== '', `第${i + 1}行 ${c} 为空`);
    }
    assert.equal(Object.keys(r).length, 12, `第${i + 1}行字段数异常`);
  }
});

check('商品记录唯一（品类+商品名称+价格）', () => {
  const seen = new Set();
  for (const [i, r] of ROWS.entries()) {
    const k = `${r['品类']}|${r['商品名称']}|${r['价格']}`;
    assert.ok(!seen.has(k), `第${i + 1}行重复：${k}`);
    seen.add(k);
  }
});

check('可信度取值合法（高/中/低/不可用）', () => {
  const allowed = new Set(['高', '中', '低', '不可用']);
  for (const [i, r] of ROWS.entries()) {
    assert.ok(allowed.has(r['可信度']), `第${i + 1}行可信度异常：${r['可信度']}`);
  }
});

check('采集时间统一', () => {
  const ts = new Set(ROWS.map((r) => r['采集时间']));
  assert.equal(ts.size, 1);
  assert.equal([...ts][0], mr.COLLECTED_AT);
});

check('链接重复仅限同一搜索页（不同商品共享）', () => {
  const byLink = new Map();
  for (const [i, r] of ROWS.entries()) {
    const l = r['链接'];
    if (!l || l === '未提供') continue;
    if (!byLink.has(l)) byLink.set(l, []);
    byLink.get(l).push(i + 1);
  }
  for (const [link, lines] of byLink) {
    if (lines.length <= 1) continue;
    if (/offer_search/.test(link)) {
      warnings.push(`第 ${lines.join('、')} 行共用同一 1688 搜索页链接（不同商品，属数据事实，非重复记录）`);
    } else {
      failed.push({ name: '非搜索页链接重复', error: `${link} 出现在第 ${lines.join('、')} 行` });
    }
  }
});

console.log('\n需求 4 · 商品级结构化调研数据校验');
console.log('─'.repeat(56));
console.log(`  总行数 ${ROWS.length} ｜ 列数 ${COLS.length} ｜ 采集时间 ${mr.COLLECTED_AT}`);
console.log(`  成功 ${ROWS.length} 条 ｜ 失败 ${failed.length} 条`);
if (warnings.length) {
  console.log('  异常说明（非阻断）：');
  for (const w of warnings) console.log('    · ' + w);
}
for (const o of ok) console.log('  ✓ ' + o);
for (const f of failed) console.log('  ✗ ' + f.name + '：' + f.error);
console.log('─'.repeat(56));
if (failed.length) {
  console.log('校验未通过\n');
  process.exit(1);
}
console.log(`校验通过：全部 ${ROWS.length} 条记录字段完整、结构一致、记录唯一。\n`);
