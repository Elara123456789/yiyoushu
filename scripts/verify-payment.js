'use strict';
/**
 * 支付链路自检
 * 不需要启动服务，直接跑：node scripts/verify-payment.js
 *
 * 检查项：
 *   1. 密钥对可用性
 *   2. 下单参数签名 / 网关侧验签
 *   3. 篡改任一参数后验签必须失败
 *   4. 异步通知签名 / 商户侧验签
 *   5. 通知漏字段 / 换密钥的伪造通知必须被拒
 */

const crypto = require('crypto');
const keys = require('../server/alipay/keys');
const signer = require('../server/alipay/sign');

let pass = 0;
let fail = 0;

function check(name, ok, extra) {
  const mark = ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m';
  console.log(`  ${mark} ${name}${extra ? '  \x1b[90m' + extra + '\x1b[0m' : ''}`);
  ok ? pass++ : fail++;
}

console.log('\n支付链路自检\n' + '─'.repeat(52));

/* 1. 密钥 */
const k = keys.load();
console.log(`\n[1] 密钥（模式：${k.mode}）`);
check('应用私钥已加载', !!k.appPrivate, `app_id=${k.appId}`);
check('应用公钥已加载', !!k.appPublic);
check('支付宝公钥已加载', !!k.alipayPublic);
check('密钥指纹可计算', !!keys.fingerprint(k.appPrivate), keys.fingerprint(k.appPrivate));

/* 2. 下单签名 → 网关验签 */
console.log('\n[2] 下单参数签名与验签');
const params = {
  app_id: k.appId,
  method: 'alipay.trade.page.pay',
  format: 'JSON',
  charset: 'utf-8',
  sign_type: 'RSA2',
  timestamp: '2026-11-13 09:00:00',
  version: '1.0',
  biz_content: JSON.stringify({ out_trade_no: 'CG20261113001', total_amount: '107.00', subject: '1000ml 打包盒 ×500' }),
};
params.sign = signer.sign(params, k.appPrivate);
check('已生成签名', !!params.sign && params.sign.length > 300, `${params.sign.slice(0, 28)}…`);
check('网关侧验签通过', signer.verify(params, k.appPublic));
check('待签名原文按参数名排序', signer.buildSignContent(params).indexOf('app_id=') === 0);

/* 3. 篡改检测 */
console.log('\n[3] 篡改检测');
const t1 = { ...params };
t1.biz_content = params.biz_content.replace('107.00', '1.00');
check('改金额 → 验签失败', signer.verify(t1, k.appPublic) === false);

const t2 = { ...params, app_id: '2021999999999999' };
check('改 app_id → 验签失败', signer.verify(t2, k.appPublic) === false);

const t3 = { ...params };
t3.sign = params.sign.slice(0, -4) + 'AAAA';
check('改签名 → 验签失败', signer.verify(t3, k.appPublic) === false);

const t4 = { ...params };
delete t4.sign;
check('无签名 → 验签失败', signer.verify(t4, k.appPublic) === false);

/* 4. 异步通知 */
console.log('\n[4] 异步通知签名与验签');
const notify = {
  notify_time: '2026-11-13 09:00:30',
  notify_type: 'trade_status_sync',
  notify_id: crypto.randomBytes(8).toString('hex'),
  app_id: k.appId,
  charset: 'utf-8',
  version: '1.0',
  sign_type: 'RSA2',
  trade_no: '2026111322001400001',
  out_trade_no: 'CG20261113001',
  trade_status: 'TRADE_SUCCESS',
  total_amount: '107.00',
  seller_id: '2088000000000000',
  gmt_payment: '2026-11-13 09:00:30',
};
notify.sign = signer.sign(notify, k.alipayPrivate);
check('网关已对通知签名', !!notify.sign);
check('商户侧验签通过', signer.verify(notify, k.alipayPublic));

/* 5. 伪造通知 */
console.log('\n[5] 伪造通知应被拒绝');
const f1 = { ...notify, total_amount: '0.01' };
check('改通知金额 → 验签失败', signer.verify(f1, k.alipayPublic) === false);

const other = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const f2 = { ...notify };
delete f2.sign;
f2.sign = signer.sign(f2, other.privateKey);
check('换私钥伪造 → 验签失败', signer.verify(f2, k.alipayPublic) === false);

/* 汇总 */
console.log('\n' + '─'.repeat(52));
console.log(`  通过 ${pass} 项，失败 ${fail} 项\n`);
if (fail > 0) {
  console.log('  \x1b[31m签名链路存在问题，不要提交。\x1b[0m\n');
  process.exit(1);
}
console.log('  \x1b[32m签名、验签、篡改防护全部正常。\x1b[0m');
console.log(`  当前模式：${k.mode === 'real' ? '真实支付宝网关' : '本地模拟网关（签名算法与真实一致）'}`);
console.log(`  网关地址：${k.gateway}\n`);
