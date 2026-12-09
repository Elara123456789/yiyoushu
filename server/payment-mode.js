'use strict';
/**
 * 支付模式枚举（T05 · 零依赖纯函数，无副作用）
 *
 * 架构文档 §3.4：全站统一 5 枚举 payment_mode，任何界面（bootstrap / 支付单 /
 * 审核页 / 收银台 / 顶栏）都从这里取 describe()，绝不各写一套话术。
 *
 * v1.1 接入 AI 付后的变化（默认行为完全不变，只有显式开关才改变）：
 *  - ALIPAY_ALLOW_REAL=1 且支付配置齐全 → real_page_pay 显示「真实支付已启用」；
 *  - AI_PAY_ENABLED=1 且三把密钥齐全 → agent_pay 由「未实现 · 待授权」变为「已接入」；
 *  - 本地开关只表示配置状态，不用于判断支付宝侧产品签约状态。
 *
 * 安全红线：
 *  - 未显式开启生产支付时，状态保持禁止，不生成真实支付；
 *  - 纯函数：不读密钥、不落盘、不生成签名、不发起任何网络请求（只读环境变量）。
 */

/** 生产收款是否已显式开启（双保险，避免误填密钥就自动开始收真钱）。 */
function realAllowed() {
  return String(process.env.ALIPAY_ALLOW_REAL || '0') === '1';
}

/** 官方 Agent Pay 是否已显式声明接入。 */
function aiPayEnabled() {
  return String(process.env.AI_PAY_ENABLED || '0') === '1';
}

/** 三把密钥是否齐全（只判断存在性，不解析、不输出）。 */
function credsConfigured() {
  return Boolean(process.env.ALIPAY_APP_ID && process.env.ALIPAY_PRIVATE_KEY && process.env.ALIPAY_PUBLIC_KEY);
}

/** 5 枚举基线值；real_page_pay / agent_pay 的实际输出由下面的函数按开关计算。 */
const MODES = {
  mock_ui: {
    mode: 'mock_ui',
    is_real: false,
    is_simulated: true,
    is_signed: false,
    label: '演示支付（纯 UI 模拟 · 无签名 · 非真实交易）',
    badge: '演示支付 · 非真实交易',
    status: 'available',
  },
  local_signed_simulation: {
    mode: 'local_signed_simulation',
    is_real: false,
    is_simulated: true,
    is_signed: true,
    label: '模拟支付宝网关 · 真实 RSA2 签名 · 非真实交易',
    badge: '模拟支付 · 非真实交易',
    status: 'default',
  },
  sandbox_page_pay: {
    mode: 'sandbox_page_pay',
    is_real: false,
    is_simulated: true,
    is_signed: true,
    label: '支付宝沙箱 · 电脑网站支付（真实签名 · 沙箱环境 · 非真实交易）',
    badge: '沙箱支付 · 真实签名 · 非真实交易',
    status: 'unverified',
  },
  real_page_pay: {
    mode: 'real_page_pay',
    is_real: true,
    is_simulated: false,
    is_signed: true,
    label: '支付宝生产 · 电脑网站支付（真实支付未启用）',
    badge: '生产支付 · 未启用',
    status: 'forbidden',
  },
  agent_pay: {
    mode: 'agent_pay',
    is_real: false,
    is_simulated: false,
    is_signed: false,
    label: '官方 Agent Pay：未实现 · 待授权',
    badge: '官方 Agent Pay · 未实现 · 待授权',
    status: 'unauthorized',
    unauthorized: true,
  },
};

const MODES_LIST = Object.keys(MODES);

/** 未启用时的常量（供旧调用方与文案复用）。 */
const AGENT_PAY_LABEL = '官方 Agent Pay：未实现 · 待授权';
const AGENT_PAY_STATE = 'unauthorized';

/** 生产电脑网站支付的有效行（按 ALIPAY_ALLOW_REAL + 密钥）。 */
function realPagePayRow() {
  if (realAllowed() && credsConfigured()) {
    return {
      mode: 'real_page_pay',
      is_real: true,
      is_simulated: false,
      is_signed: true,
      label: '支付宝生产 · 电脑网站支付（真实支付已启用）',
      badge: '生产支付 · 已启用',
      status: 'available',
    };
  }
  if (realAllowed()) {
    return { ...MODES.real_page_pay, label: '支付宝生产 · 电脑网站支付（支付配置不完整）', badge: '生产支付 · 配置不完整' };
  }
  return { ...MODES.real_page_pay };
}

/** 官方 Agent Pay 的有效展示项（按 AI_PAY_ENABLED + 密钥）。 */
function agentPayInfo() {
  const on = aiPayEnabled();
  const keyed = credsConfigured();
  if (on && keyed) {
    return {
      mode: 'agent_pay',
      state: 'available',
      label: '官方 Agent Pay · 已接入 · 真实交易',
      badge: 'Agent Pay · 已接入',
      unauthorized: false,
      connected: true,
      configured: true,
    };
  }
  if (on && !keyed) {
    return {
      mode: 'agent_pay',
      state: 'pending_keys',
      label: '官方 Agent Pay · 已声明接入 · 缺密钥',
      badge: 'Agent Pay · 缺密钥',
      unauthorized: false,
      connected: false,
      configured: false,
    };
  }
  return {
    mode: 'agent_pay',
    state: AGENT_PAY_STATE,
    label: AGENT_PAY_LABEL,
    badge: '官方 Agent Pay · 未实现 · 待授权',
    unauthorized: true,
    connected: false,
    configured: false,
  };
}

/**
 * 依据环境变量推断当前 payment_mode（不读密钥、不调 keys.load()）。
 * PAYMENT_PROVIDER=mock → mock_ui；alipay + ALIPAY_ENV=sandbox/real → 对应枚举；
 * 其余一律默认 local_signed_simulation。
 */
function resolveMode() {
  const provider = String(process.env.PAYMENT_PROVIDER || 'alipay').toLowerCase();
  if (provider === 'mock') return 'mock_ui';
  if (!credsConfigured()) return 'local_signed_simulation';
  const alipayEnv = String(process.env.ALIPAY_ENV || 'real').toLowerCase();
  if (['sandbox', 'sandbox-test', 'test'].includes(alipayEnv)) return 'sandbox_page_pay';
  if (alipayEnv !== 'local') return 'real_page_pay';
  return 'local_signed_simulation';
}

/**
 * 返回某个 payment_mode 的完整描述对象（纯函数）。
 * @param {string} [modeArg] 指定枚举名；缺省时按当前环境变量 resolveMode()。
 */
function describe(modeArg) {
  const key = modeArg && MODES[modeArg] ? modeArg : resolveMode();
  const row = key === 'real_page_pay' ? realPagePayRow() : { ...(MODES[key] || MODES.local_signed_simulation) };
  return {
    ...row,
    agent_pay: agentPayInfo().state,
    unauthorized: row.mode === 'agent_pay' ? agentPayInfo().unauthorized : false,
    data_origin: 'config',
    simulated: row.is_simulated,
    source_ref: 'payment-mode.describe',
  };
}

/** 供「我的 / 顶栏 / bootstrap」单独展示的 Agent Pay 状态（默认恒未接入，开关打开后如实展示）。 */
function agentPay() {
  return agentPayInfo();
}

module.exports = {
  MODES,
  MODES_LIST,
  AGENT_PAY_LABEL,
  AGENT_PAY_STATE,
  realAllowed,
  aiPayEnabled,
  credsConfigured,
  resolveMode,
  describe,
  agentPay,
};
