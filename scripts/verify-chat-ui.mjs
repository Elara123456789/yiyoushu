// 聊天界面可见性验证：发送后消息必须落在可视区内
// 用法: node scripts/verify-chat-ui.mjs      （会自动拉起 headless Chrome）
//       CHROME_PATH=/path/to/chrome node scripts/verify-chat-ui.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 9333;
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const CHROME = process.env.CHROME_PATH
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let chrome = null;

async function ensureChrome() {
  const alive = await fetch(`http://127.0.0.1:${PORT}/json/version`)
    .then((r) => r.ok).catch(() => false);
  if (alive) { console.log(`复用已运行的调试实例 :${PORT}`); return; }
  const profile = mkdtempSync(join(tmpdir(), 'chat-ui-profile-'));
  chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,900', 'about:blank',
  ], { stdio: 'ignore', detached: false });
  chrome.on('exit', () => { chrome = null; });
  for (let i = 0; i < 60; i++) {
    const ok = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.ok).catch(() => false);
    if (ok) { console.log(`已拉起 headless Chrome :${PORT}`); return; }
    await sleep(300);
  }
  throw new Error('Chrome 调试端口未就绪');
}

function stopChrome() {
  if (!chrome) return;
  try { chrome.kill('SIGTERM'); } catch {}
  chrome = null;
}
process.on('exit', stopChrome);
process.on('SIGINT', () => { stopChrome(); process.exit(130); });

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
};

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); }
  static async connect(u) {
    const ws = new WebSocket(u);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new Cdp(ws);
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && c.pending.has(m.id)) {
        const { res, rej } = c.pending.get(m.id); c.pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      }
    };
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  async eval(e) {
    const r = await this.send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
}

// 判断某消息区最后一条是否完整落在容器可视范围内
const LAST_VISIBLE = (boxSel, nodeSel) => `(() => {
  const box = document.querySelector('${boxSel}');
  if (!box) return { ok: false, why: 'box missing' };
  const nodes = box.querySelectorAll('${nodeSel}');
  if (!nodes.length) return { ok: false, why: 'no messages' };
  const last = nodes[nodes.length - 1];
  const b = last.getBoundingClientRect(), c = box.getBoundingClientRect();
  const visible = b.height > 0 && b.bottom <= c.bottom + 2 && b.top >= c.top - 2;
  return { ok: visible, count: nodes.length,
    lastTop: +b.top.toFixed(0), lastBottom: +b.bottom.toFixed(0),
    boxTop: +c.top.toFixed(0), boxBottom: +c.bottom.toFixed(0),
    scrollTop: +box.scrollTop.toFixed(0), scrollH: box.scrollHeight, clientH: box.clientHeight };
})()`;

(async () => {
  await ensureChrome();
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  const cdp = await Cdp.connect(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

  const boot = async (url, w, h, mobile = false) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
    await cdp.send('Page.navigate', { url: BASE + url });
    await sleep(1500);
    await cdp.eval(`try{localStorage.clear();sessionStorage.clear();}catch(e){}`);
    await cdp.send('Page.navigate', { url: BASE + url });
    await sleep(2200);
  };
  const typeSend = async (text) => {
    await cdp.eval(`(() => {
      const i = document.getElementById('chatInput');
      i.value = ${JSON.stringify(text)};
      i.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('sendBtn').click();
      return true;
    })()`);
    await sleep(2800);
  };

  /* ---------- A. 桌面 1440x900 首条消息 ---------- */
  console.log('\n[A] 桌面 1440x900 · 首次发送');
  await boot('/', 1440, 900);
  const beforeA = await cdp.eval(`(() => {
    const b = document.getElementById('chatBody').getBoundingClientRect();
    return { h: Math.round(b.height), isEmpty: document.getElementById('view-work').classList.contains('is-empty') };
  })()`);
  ok('初始为空态', beforeA.isEmpty === true, JSON.stringify(beforeA));
  await typeSend('买 500 个打包盒，预算 200 元');
  const a = await cdp.eval(LAST_VISIBLE('#chatBody', '.msg'));
  ok('发送后最后一条消息在可视区内', a.ok, JSON.stringify(a));
  ok('消息条数 ≥ 3（欢迎+己方+回复）', a.count >= 3, 'count=' + a.count);
  const aInput = await cdp.eval(`(() => { const r=document.getElementById('chatInput').getBoundingClientRect(); return { h:Math.round(r.height), inView: r.bottom>0&&r.top<innerHeight }; })()`);
  ok('输入框仍可见', aInput.inView && aInput.h > 0, JSON.stringify(aInput));

  /* ---------- B. 窄屏 900x900 · 面板停在"查看方案" ---------- */
  console.log('\n[B] 窄屏 900x900 · 面板停在 plan 时发送');
  await boot('/', 900, 900);
  await cdp.eval(`(() => {
    sessionStorage.setItem('procure.panel','plan');
    setWorkspacePanel('plan');
    return document.getElementById('view-work').dataset.panel;
  })()`);
  await sleep(300);
  const bHide = await cdp.eval(`(() => {
    const c = document.querySelector('.col-chat');
    return { display: getComputedStyle(c).display, panel: document.getElementById('view-work').dataset.panel };
  })()`);
  ok('前提：plan 面板下对话列确实被隐藏', bHide.display === 'none', JSON.stringify(bHide));
  await cdp.eval(`(() => {
    const i=document.getElementById('chatInput'); i.value='买 300 个一次性手套';
    i.dispatchEvent(new Event('input',{bubbles:true}));
    document.getElementById('sendBtn').click(); return true; })()`);
  await sleep(2800);
  const b = await cdp.eval(`(() => {
    const c = document.querySelector('.col-chat');
    const p = document.getElementById('view-work').dataset.panel;
    const box = document.getElementById('chatBody');
    const nodes = box.querySelectorAll('.msg');
    const last = nodes[nodes.length-1]; const lb = last.getBoundingClientRect(); const cb = box.getBoundingClientRect();
    return { panel: p, display: getComputedStyle(c).display,
      visible: lb.height>0 && lb.bottom<=cb.bottom+2 && lb.top>=cb.top-2, count: nodes.length };
  })()`);
  ok('发送后自动切回 chat 面板', b.panel === 'chat' && b.display === 'flex', JSON.stringify(b));
  ok('窄屏下最后一条消息可见', b.visible, JSON.stringify(b));

  /* ---------- C. 矮屏 1024x600 · 输入框不被挤出 ---------- */
  console.log('\n[C] 矮屏 1024x600 · 输入框与消息区');
  await boot('/', 1024, 600);
  await typeSend('买 500 个打包盒');
  const c = await cdp.eval(`(() => {
    const box=document.getElementById('chatBody').getBoundingClientRect();
    const inp=document.getElementById('chatInput').getBoundingClientRect();
    const foot=document.querySelector('.chat-foot').getBoundingClientRect();
    return { bodyH: Math.round(box.height), bodyTop: Math.round(box.top),
      inputBottom: Math.round(inp.bottom), footBottom: Math.round(foot.bottom),
      inputInView: inp.top>=0 && inp.bottom<=innerHeight, winH: innerHeight };
  })()`);
  ok('消息区高度为正', c.bodyH > 0, JSON.stringify(c));
  ok('输入框在视口内', c.inputInView, JSON.stringify(c));
  const cMsg = await cdp.eval(LAST_VISIBLE('#chatBody', '.msg'));
  ok('矮屏下最后一条消息可见', cMsg.ok, JSON.stringify(cMsg));

  /* ---------- D. 手机端 390x844 ---------- */
  console.log('\n[D] 手机端 390x844 · 首次发送');
  await boot('/mobile.html', 390, 844, true);
  const dInit = await cdp.eval(`(() => {
    const conv=document.getElementById('conversation').getBoundingClientRect();
    return { convTop: Math.round(conv.top), winH: innerHeight, screen: document.getElementById('screen-home').className };
  })()`);
  await typeSend('买 500 个打包盒，预算 200 元');
  const d = await cdp.eval(`(() => {
    const bubbles=[...document.querySelectorAll('#msgs .bubble')];
    const last=bubbles[bubbles.length-1];
    if(!last) return { ok:false, why:'no bubble' };
    const b=last.getBoundingClientRect(), box=document.getElementById('msgs').getBoundingClientRect();
    return { ok: b.height>0 && b.top>=0 && b.bottom<=innerHeight,
      count: bubbles.length, lastTop: Math.round(b.top), lastBottom: Math.round(b.bottom),
      winH: innerHeight, boxH: Math.round(box.height),
      viewportScroll: Math.round(document.getElementById('viewport').scrollTop),
      thinking: !!document.getElementById('thinking') };
  })()`);
  ok('手机端最后一条消息在屏幕内', d.ok, JSON.stringify(d));
  ok('消息区有独立滚动高度（不会顶走输入区）', d.boxH > 0 && d.boxH <= 470, JSON.stringify(d));

  /* ---------- E. 手机端长对话 · 输入区仍可用 ---------- */
  console.log('\n[E] 手机端长对话 · 输入区可用性');
  for (const t of ['买 200 个餐巾纸', '再加 1000 个打包盒']) { await typeSend(t); }
  const e = await cdp.eval(`(() => {
    const i=document.getElementById('chatInput').getBoundingClientRect();
    const m=document.getElementById('msgs');
    const bubbles=[...m.querySelectorAll('.bubble')];
    const last=bubbles[bubbles.length-1].getBoundingClientRect();
    return { inputInView: i.top>=0 && i.bottom<=innerHeight, inputH: Math.round(i.height),
      bubbleCount: bubbles.length, msgsScrollTop: Math.round(m.scrollTop),
      msgsScrollH: m.scrollHeight, msgsClientH: m.clientHeight,
      lastVisible: last.top>=0 && last.bottom<=innerHeight };
  })()`);
  ok('长对话后输入框仍在视口内', e.inputInView, JSON.stringify(e));
  ok('消息区可滚动且停在底部', e.msgsScrollH > e.msgsClientH ? e.msgsScrollTop + e.msgsClientH >= e.msgsScrollH - 4 : true, JSON.stringify(e));
  ok('长对话后最后一条仍可见', e.lastVisible, JSON.stringify(e));

  console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===`);
  cdp.ws.close();
  process.exit(fail ? 1 : 0);
})();
