'use strict';
/**
 * Route A 沙箱配置自检（不发起真实支付）
 * 用法：npm run sandbox:check
 *
 * 需要先在 .env 填好：
 *   ALIPAY_ENV=sandbox
 *   ALIPAY_APP_ID=...
 *   ALIPAY_PRIVATE_KEY=...（应用私钥，PKCS#8 PEM，单行 \n）
 *   ALIPAY_PUBLIC_KEY=...（沙箱“支付宝公钥”）
 *   PUBLIC_BASE_URL=http://127.0.0.1:8787（本地同步回跳用；异步通知建议用公网隧道）
 */
require('../server/env');
const keys = require('../server/alipay/keys');
const client = require('../server/alipay/client');

let fail = 0;
function check(name, ok, extra) {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) fail++;
}

console.log('\nRoute A · 支付宝沙箱配置自检\n' + '─'.repeat(52));

const k = keys.load();
console.log(`\n当前模式：${k.mode} / ${k.env || '-'}`);
console.log(`app_id：${k.appId || '(未设置)'}`);
console.log(`网关：${k.gateway}`);
console.log(`应用私钥指纹：${keys.fingerprint(k.appPrivate) || '-'}`);
console.log(`支付宝公钥指纹：${keys.fingerprint(k.alipayPublic) || '-'}\n`);

check('ALIPAY_ENV 为 sandbox', k.mode === 'sandbox', k.mode);
check('app_id 已配置', !!k.appId, k.appId || '');
check('应用私钥已加载（PKCS#8）', !!k.appPrivate);
check('支付宝公钥已加载', !!k.alipayPublic);
check('网关指向沙箱', /sandbox|alipaydev/.test(k.gateway), k.gateway);
check(
  'PUBLIC_BASE_URL 已配置',
  !!process.env.PUBLIC_BASE_URL,
  process.env.PUBLIC_BASE_URL || '未配置：同步回跳可用，但异步通知收不到；建议用 cloudflared/ngrok 暴露公网 HTTPS'
);

if (k.mode === 'sandbox') {
  try {
    const r = client.buildPagePay({
      out_trade_no: 'SANDBOXCHECK' + Date.now(),
      total_amount: 0.01,
      subject: '蚁有数沙箱配置自检',
    });
    console.log('\n[签名测试]');
    check('已生成 page.pay 签名', !!r.params.sign, r.params.sign.slice(0, 28) + '…');
    console.log('  pay_url：' + r.payUrl.slice(0, 240) + '…');
    console.log('\n下一步：');
    console.log('  1. npm run demo:seed');
    console.log('  2. npm start');
    console.log('  3. 工作台下单 → 确认并支付 → 打开支付宝沙箱收银台');
    console.log('  4. 用沙箱买家账号付款，回跳后服务端会主动 query 并核验金额');
  } catch (e) {
    check('生成 page.pay 签名', false, e.message);
  }
}

console.log('\n' + '─'.repeat(52));
if (fail) {
  console.log(`配置检查失败 ${fail} 项。请按 .env.example 填写后重试。\n`);
  process.exit(1);
}
console.log('沙箱配置检查通过。\n');
