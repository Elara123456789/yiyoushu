'use strict';
/**
 * 采购需求解析（规则引擎）
 * 说明：MVP 用确定性规则解析，保证评委临场改条件时稳定复现；
 * 生产版可替换为 LLM 结构化抽取（接口形状保持一致即可）。
 */

const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNITS = { 十: 10, 百: 100, 千: 1000 };
const NUM_SRC = '([0-9]+(?:\\.[0-9]+)?|[零〇一二两三四五六七八九十百千]+)';

function cnToNum(str) {
  if (/^[0-9.]+$/.test(str)) return parseFloat(str);
  let total = 0;
  let section = 0;
  let num = 0;
  for (const ch of str) {
    if (ch in CN_DIGITS) {
      num = CN_DIGITS[ch];
    } else if (ch in CN_UNITS) {
      const u = CN_UNITS[ch];
      section += (num || 1) * u;
      num = 0;
    }
  }
  total = section + num;
  return total;
}

function mask(text, spans) {
  let out = text;
  for (const [s, e] of spans) {
    out = out.slice(0, s) + '　'.repeat(e - s) + out.slice(e);
  }
  return out;
}

/* ---------------- 单项抽取 ---------------- */

function extractVolume(text) {
  const re = new RegExp(NUM_SRC + '\\s*(?:ml|ML|Ml|毫升|CC|cc)');
  const m = text.match(re);
  if (!m) return null;
  return { value: Math.round(cnToNum(m[1])), span: [m.index, m.index + m[0].length] };
}

function extractBudget(text) {
  const patterns = [
    new RegExp('(?:不要超过|不能超过|不要超|不能超|不超过|预算|最多|上限|控制在|封顶|别超|不超)\\s*(?:是|为|在|改成|改为|调到|调整到|设成|设为|提高到|提到)?\\s*' + NUM_SRC + '\\s*(?:元|块|块钱)?'),
    new RegExp(NUM_SRC + '\\s*(?:元|块|块钱)\\s*(?:以内|以下|之内|内)'),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return { value: cnToNum(m[1]), span: [m.index, m.index + m[0].length] };
  }
  return null;
}

function extractQty(text, masked) {
  const re = new RegExp(NUM_SRC + '\\s*(个|只|箱|包|件|套|条|双|提|卷|袋|盒|抽|张)');
  const m = masked.match(re);
  if (m) {
    // 找出在原文中的位置（masked 与原文等长，可直接用 index）
    return {
      value: cnToNum(m[1]),
      unit: m[2],
      span: [m.index, m.index + m[0].length],
      raw: text.slice(m.index, m.index + m[0].length),
    };
  }
  // 「数量改成500」这类无单位表达：只取数字，单位继承当前草稿（mergeSlots 保留旧值）。
  const bare = masked.match(new RegExp('(?:数量|改成|改为|调成|调整到|设为)\\s*(?:是|为|到|成)?\\s*' + NUM_SRC + '(?![0-9])'));
  if (!bare) return null;
  return {
    value: cnToNum(bare[1]),
    unit: null,
    span: [bare.index, bare.index + bare[0].length],
    raw: text.slice(bare.index, bare.index + bare[0].length),
  };
}

function extractSupplierPref(text) {
  if (/上次那(?:家|个|款|种)|还是上次|还是原来|优先上次|上次的|老供应商|原来那家/.test(text)) return 'last';
  // 「换一家」：显式改为不限供应商（不覆盖硬约束，仍走 catalog.search 排序）。
  if (/换一家|换供应商|换别家|换家|不要上次|不限供应商/.test(text)) return 'any';
  return null;
}

const WEEK_MAP = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 0 };

function extractClock(text) {
  const re = new RegExp(
    '(?:(上午|早上|中午|下午|傍晚|晚上|夜里)\\s*)?' + NUM_SRC + '\\s*(?:点|:|时)\\s*(?:(半)|([0-9]{1,2})\\s*分?)?'
  );
  const m = text.match(re);
  if (!m) return null;
  let h = Math.round(cnToNum(m[2]));
  let mi = 0;
  if (m[3] === '半') mi = 30;
  else if (m[4]) mi = parseInt(m[4], 10);
  const period = m[1] || '';
  if (/(下午|傍晚|晚上|夜里)/.test(period) && h < 12) h += 12;
  if (period === '中午' && h < 11) h += 12;
  if (h >= 0 && h <= 23 && mi >= 0 && mi <= 59) return { h, m: mi };
  return null;
}

function extractDeadline(text, now = new Date()) {
  const base = new Date(now);
  base.setSeconds(0, 0);
  const clock = extractClock(text);
  let dateStr = null;
  let target = null;

  const rel = [
    [/(大后天)/, 3],
    [/(后天)/, 2],
    [/(明天|明日|明儿)/, 1],
    [/(今天|今日|马上|尽快|立刻)/, 0],
  ];
  for (const [re, add] of rel) {
    if (re.test(text)) {
      target = new Date(base);
      target.setDate(target.getDate() + add);
      dateStr = re.exec(text)[1];
      break;
    }
  }

  if (!target) {
    const m = text.match(new RegExp('(下下|下个|下|这|本|上)?\\s*(?:周|星期|礼拜)\\s*([一二三四五六日天1-7])'));
    if (m) {
      const prefix = m[1] || '';
      const wd = WEEK_MAP[m[2]];
      target = new Date(base);
      const cur = target.getDay();
      let diff = (wd - cur + 7) % 7;
      const weekOffset = ((wd + 6) % 7) - ((cur + 6) % 7);
      if (prefix === '下' || prefix === '下个') diff = weekOffset + 7;
      else if (prefix === '下下') diff = weekOffset + 14;
      else if (prefix === '这' || prefix === '本') diff = weekOffset;
      else if (prefix === '上') diff = weekOffset - 7;
      else if (diff === 0 && clock && clock.h <= target.getHours()) diff += 7;
      target.setDate(target.getDate() + diff);
      dateStr = m[0].trim();
    }
  }

  if (!target) {
    const m = text.match(/([0-9]{1,2})\s*(?:号|日)\s*(?:前|之前|前到|送达)?/);
    if (m) {
      const d = parseInt(m[1], 10);
      if (d >= 1 && d <= 31) {
        target = new Date(base);
        target.setDate(d);
        if (target.getTime() < base.getTime() - 86400000) target.setMonth(target.getMonth() + 1);
        dateStr = `${d} 号`;
      }
    }
  }

  if (!target) {
    const m = text.match(/([0-9]+)\s*(?:天|个小时|小时)\s*(?:后|内|之内|以后)/);
    if (m) {
      const n = parseInt(m[1], 10);
      target = new Date(base);
      if (/小时/.test(m[0])) target.setHours(target.getHours() + n);
      else target.setDate(target.getDate() + n);
      dateStr = m[0];
    }
  }

  if (!target) {
    // 只说了几点，按今天/明天理解
    if (clock) {
      target = new Date(base);
      if (clock.h < base.getHours()) target.setDate(target.getDate() + 1);
      dateStr = '今天';
    }
  }

  if (!target) return null;

  const h = clock ? clock.h : 18;
  const mi = clock ? clock.m : 0;
  target.setHours(h, mi, 0, 0);

  return {
    ts: target.getTime(),
    text: fmtDeadline(target),
    clock_missing: !clock,
  };
}

function fmtDeadline(d) {
  const pad = (n) => String(n).padStart(2, '0');
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${wd} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function extractAddress(text) {
  const m = text.match(/(?:送到|送至|发到|收货地址|地址是?|收货)\s*([^\s，,。；;]{2,24})/);
  if (m) return m[1];
  if (/(店里|门店|店内|仓库)/.test(text)) return '店里';
  return null;
}

/** 周期规则：每周五下午三点 / 每 5 天 / 每月 1 号 */
function extractRepeat(text) {
  if (!/每(?:周|星期|礼拜|天|日|月)/.test(text)) return null;
  const clock = extractClock(text);
  const time = clock ? `${String(clock.h).padStart(2, '0')}:${String(clock.m).padStart(2, '0')}` : '09:00';

  const w = text.match(/(?:每|每个)?(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/);
  if (w) {
    return { freq: 'weekly', weekday: WEEK_MAP[w[1]], time, label: `每周${w[1]} ${time}` };
  }
  const days = text.match(/每\s*([0-9]+|[一二两三四五六七八九十]+)\s*天/);
  if (days) {
    return { freq: 'every_n_days', interval: Math.max(1, Math.round(cnToNum(days[1]))), time, label: `每 ${cnToNum(days[1])} 天 ${time}` };
  }
  const mon = text.match(/每月\s*([0-9]{1,2})\s*[号日]/);
  if (mon) {
    return { freq: 'monthly', day: parseInt(mon[1], 10), time, label: `每月 ${mon[1]} 号 ${time}` };
  }
  const daily = /每天|每日/.test(text);
  if (daily) return { freq: 'daily', time, label: `每天 ${time}` };
  return null;
}

/* ---------------- 主解析 ---------------- */

const { detectCategory, CATEGORY_VOLUMES } = require('./catalog');

/**
 * @returns {{slots:object, hits:Array, isRepeat:boolean, isRebuy:boolean, wantsTask:boolean}}
 */
function parse(text, ctx = {}) {
  const raw = String(text || '').trim();
  const hits = [];

  const isRebuy = /再买|再来|又买|补货|上次那(?:款|个|种)|同款|一样来/.test(raw);
  // 「不要周期任务了 / 取消定时 / 别每周五了」：先于周期识别，避免又生成一条需求
  const cancelRepeat =
    /(?:不要|不用|取消|别|不设|不做了|算了).{0,6}(?:周期|定时|任务|每周|每个月|每天|星期|礼拜)/.test(raw) ||
    /(?:取消|删除|删掉).{0,4}任务/.test(raw);
  const wantsTask = !cancelRepeat && /每(?:周|天|月|星期|礼拜)|定期|自动买|以后都/.test(raw);

  const cat = detectCategory(raw);
  if (cat) hits.push({ key: 'category', label: '商品', value: cat });

  const vol = extractVolume(raw);
  const bud = extractBudget(raw);

  let masked = raw;
  const spans = [];
  if (vol) spans.push(vol.span);
  if (bud) spans.push(bud.span);
  masked = mask(raw, spans);

  const qty = extractQty(raw, masked);

  const supplier_pref = extractSupplierPref(raw);
  if (supplier_pref) hits.push({ key: 'supplier_pref', label: '供应商偏好', value: '优先上次采购的店铺' });

  const deadline = extractDeadline(raw, ctx.now ? new Date(ctx.now) : new Date());
  const address = extractAddress(raw);
  const repeat = wantsTask ? extractRepeat(raw) : null;

  if (vol) hits.push({ key: 'volume_ml', label: '容量', value: `${vol.value}ml` });
  if (bud) hits.push({ key: 'budget', label: '预算', value: `¥${bud.value}（含运费）` });
  if (qty) hits.push({ key: 'qty', label: '数量', value: `${qty.value}${qty.unit}` });
  if (deadline && !repeat) hits.push({ key: 'deadline', label: '到货时间', value: deadline.text });
  if (address) hits.push({ key: 'address', label: '收货', value: address });
  if (repeat) hits.push({ key: 'repeat', label: '周期', value: repeat.label });

  return {
    slots: {
      category: cat,
      volume_ml: vol ? vol.value : null,
      qty: qty ? qty.value : null,
      qty_unit: qty ? qty.unit : null,
      budget: bud ? bud.value : null,
      // 周期场景里「周五三点」是执行时间，不是到货 deadline，不能混用
      deadline: repeat ? null : deadline ? deadline.ts : null,
      deadline_text: repeat ? null : deadline ? deadline.text : null,
      deadline_clock_missing: repeat ? false : deadline ? deadline.clock_missing : false,
      supplier_pref,
      address,
      repeat,
    },
    hits,
    isRebuy,
    wantsTask,
    clear_fields: cancelRepeat ? ['repeat'] : [],
  };
}

module.exports = { parse, cnToNum, extractRepeat, extractDeadline, fmtDeadline };
