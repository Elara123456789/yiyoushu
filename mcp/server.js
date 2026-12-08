#!/usr/bin/env node
'use strict';
/**
 * 蚁有数采购 · MCP Server（零依赖，stdio 传输）
 *
 * 作用：把「蚁有数商家下单 Skill」包装成标准 MCP 工具，任何支持 MCP 的智能体
 *      （Claude Code / Cursor / Codex CLI / DeepSeek Harness / Cline / Trae …）
 *      只要在配置里加 5 行，就能直接「选品 → 建单 → 取收银台 → 查支付状态」。
 *
 * 传输：stdio，JSON-RPC 2.0，按行分隔（MCP 规范）。
 * 严守一条：**stdout 只输出协议消息**，所有日志走 stderr，否则客户端会解析失败。
 *
 * 用法（客户端配置里）：
 *   {
 *     "mcpServers": {
 *       "yiyoushu": {
 *         "command": "node",
 *         "args": ["<项目绝对路径>/mcp/server.js"],
 *         "env": { "SKILL_BASE_URL": "http://127.0.0.1:8787", "SKILL_TOKEN": "<与 .env 一致>" }
 *       }
 *     }
 *   }
 *
 * 也可以直接用官方 CLI 挂：`claude mcp add yiyoushu -- node <路径>/mcp/server.js`
 */

const readline = require('readline');

const BASE = (process.env.SKILL_BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const TOKEN = process.env.SKILL_TOKEN || '';
const SERVER = { name: 'yiyoushu-purchase', version: '1.1.0' };
const PROTOCOL = '2024-11-05';

/** MCP 工具定义（inputSchema 是 JSON Schema） */
const TOOLS = [
  {
    name: 'yiyoushu_list_products',
    description: '按关键词选品。返回 sku_id、名称、规格、服务端权威单价、起订量、库存、预计到货。用于「帮我看有哪些打包盒/手套/餐巾纸」。',
    inputSchema: {
      type: 'object',
      properties: { keyword: { type: 'string', description: '关键词，如 打包盒 / 手套 / 餐巾纸；留空返回前 20 个' } },
    },
  },
  {
    name: 'yiyoushu_create_draft_order',
    description: '创建采购草稿单。金额由服务端按 catalog 重算，不要自己算钱、不要传价格。返回 order_id / order_no / total / items。',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: '采购明细',
          items: {
            type: 'object',
            properties: {
              sku_id: { type: 'string' },
              qty: { type: 'number', description: '数量（按 base_unit 计）' },
              qty_unit: { type: 'string', description: '可选：数量单位（箱/包/个）' },
            },
            required: ['sku_id', 'qty'],
          },
        },
        sku_id: { type: 'string', description: '只买单件时用它（配合 qty）' },
        qty: { type: 'number', description: '配合 sku_id 使用' },
      },
    },
  },
  {
    name: 'yiyoushu_create_cashier_url',
    description: '审核并创建支付单，返回支付宝收银台链接（cashier_url）、金额，以及 alipay-bot 交接命令（next.step1 / next.step2）。这是把支付交给支付宝的那一步。',
    inputSchema: {
      type: 'object',
      properties: { order_id: { type: 'string', description: '草稿单的 order_id' } },
      required: ['order_id'],
    },
  },
  {
    name: 'yiyoushu_get_payment_status',
    description: '查询订单与支付状态。判断「支付成功」只能用它，不要凭页面跳转或截图。',
    inputSchema: {
      type: 'object',
      properties: { order_id: { type: 'string' } },
      required: ['order_id'],
    },
  },
  {
    name: 'yiyoushu_service_manifest',
    description: '读取服务发现清单：本服务提供哪些工具、收款方式、当前支付模式（沙箱/生产）。',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function http(method, path, body, { auth = true } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (auth) headers['x-skill-token'] = TOKEN;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = (data && (data.message || data.error)) || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

async function callTool(name, args = {}) {
  switch (name) {
    case 'yiyoushu_list_products':
      return http('POST', '/api/skill/products', { keyword: args.keyword || '' });
    case 'yiyoushu_create_draft_order': {
      const body = Array.isArray(args.items) && args.items.length
        ? { items: args.items }
        : { sku_id: args.sku_id, slots: { qty: args.qty } };
      return http('POST', '/api/skill/draft', body);
    }
    case 'yiyoushu_create_cashier_url':
      return http('POST', '/api/skill/cashier', { order_id: args.order_id });
    case 'yiyoushu_get_payment_status':
      return http('GET', `/api/skill/status/${encodeURIComponent(args.order_id || '')}`);
    case 'yiyoushu_service_manifest':
      return http('GET', '/api/skill/manifest', undefined, { auth: false });
    default:
      throw new Error(`未知工具：${name}`);
  }
}

/* ------------------------------ JSON-RPC ------------------------------ */

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function ok(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function fail(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handle(msg) {
  const { id, method, params } = msg;
  // 通知类消息不需要响应
  if (id === undefined || id === null) return;

  switch (method) {
    case 'initialize':
      return ok(id, {
        protocolVersion: (params && params.protocolVersion) || PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: '蚁有数采购服务：先用 yiyoushu_list_products 选品，再建单、取收银台，最后把 cashier_url 交给 alipay-bot 完成支付。金额一律以服务端返回为准。',
      });

    case 'ping':
      return ok(id, {});

    case 'tools/list':
      return ok(id, { tools: TOOLS });

    case 'tools/call': {
      const name = params && params.name;
      const args = (params && params.arguments) || {};
      try {
        const data = await callTool(name, args);
        return ok(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
      } catch (e) {
        return ok(id, { content: [{ type: 'text', text: '调用失败：' + (e.message || String(e)) }], isError: true });
      }
    }

    case 'resources/list':
      return ok(id, { resources: [] });
    case 'prompts/list':
      return ok(id, { prompts: [] });

    default:
      return fail(id, -32601, `Method not found: ${method}`);
  }
}

/* ------------------------------ 启动 ------------------------------ */

if (!TOKEN) {
  // 不阻塞启动（有的客户端先 initialize 再看报错），但要留痕
  console.error('[yiyoushu-mcp] 警告：未设置 SKILL_TOKEN，除 manifest 外的工具都会 401');
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const text = line.trim();
  if (!text) return;
  let msg;
  try {
    msg = JSON.parse(text);
  } catch (e) {
    console.error('[yiyoushu-mcp] 非法 JSON，已忽略');
    return;
  }
  // 支持批量
  const list = Array.isArray(msg) ? msg : [msg];
  for (const m of list) {
    handle(m).catch((e) => {
      console.error('[yiyoushu-mcp] handle 异常', e && e.message);
      if (m && m.id != null) fail(m.id, -32603, e && e.message ? e.message : 'internal error');
    });
  }
});

process.on('SIGINT', () => process.exit(0));
console.error(`[yiyoushu-mcp] ready · base=${BASE} · token=${TOKEN ? '已配置' : '缺失'}`);
