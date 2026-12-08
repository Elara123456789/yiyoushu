# 接入方式：Skill / MCP / HTTP 三选一

蚁有数把「采购能力」开放成标准**服务发现 + 工具调用**，任何智能体都能接。三种接法任选：

| 方式 | 谁适合 | 需要什么 | 状态 |
|---|---|---|---|
| **Skill（SKILL.md）** | 会读文档并自己写代码的 Agent（Claude Code、Codex CLI、DeepSeek Harness、WorkBuddy…） | 把 `SKILL/SKILL.md` 放进 skills 目录 + `SKILL_TOKEN` | ✅ 已就绪 |
| **MCP** | 支持 Model Context Protocol 的客户端（Claude Code、Cursor、Cline、Trae…） | 加 5 行配置 | ✅ 已就绪（`mcp/server.js`） |
| **HTTP** | 自研 Agent / 后端服务 | 调 4 个 REST 端点 + `X-Skill-Token` | ✅ 已就绪 |

## 1. MCP（推荐给本地 Agent）

MCP server 是零依赖的 stdio 服务，把 HTTP 端点包装成 5 个工具：

```
yiyoushu_list_products      选品
yiyoushu_create_draft_order 建草稿单（金额服务端算）
yiyoushu_create_cashier_url 取支付宝收银台链接 + alipay-bot 命令
yiyoushu_get_payment_status 查支付状态（唯一可信来源）
yiyoushu_service_manifest   服务发现清单
```

### 客户端配置

**Claude Code**

```bash
claude mcp add yiyoushu \
  --env SKILL_BASE_URL=http://127.0.0.1:8787 \
  --env SKILL_TOKEN=<与 .env 一致> \
  -- node /绝对路径/蚁有数/mcp/server.js
```

**Cursor / Cline / 其他（`mcp.json` / `settings.json`）**

```json
{
  "mcpServers": {
    "yiyoushu": {
      "command": "node",
      "args": ["/绝对路径/蚁有数/mcp/server.js"],
      "env": {
        "SKILL_BASE_URL": "http://127.0.0.1:8787",
        "SKILL_TOKEN": "<与 .env 一致>"
      }
    }
  }
}
```

配好后在 Agent 里说：

> 帮我看看有哪些打包盒，选最便宜的，买 500 个，然后把付款链接给我。

### 自检（不装客户端也能验）

```bash
# 1) 起服务（另开一个终端）
npm start

# 2) 灌三条 JSON-RPC 消息，看到 result 就说明通了
printf '%s\n' \
'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{}}}' \
'{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
'{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"yiyoushu_list_products","arguments":{}}}' \
| SKILL_TOKEN=<token> node mcp/server.js
```

> 注意：stdout 只允许协议消息，日志一律走 stderr（脚本已遵守）。调试时不要往 stdout 打 print。

## 2. Skill

把 `SKILL/` 整个目录放进 Agent 的 skills 目录，Agent 会读到：

- 4 个工具 + 调用示例（curl）
- **支付五步**：选品 → 建单 → 取收银台 → `alipay-bot trigger-payment-signal` → `alipay-bot submit-payment`
- 异常对照表（`QUOTE_CHANGED` / `QUOTE_EXPIRED` / `SKILL_TOKEN_INVALID`…）
- 6 条禁止事项（不许自己算钱、不许信"支付成功"文本…）

服务端也可以直接把这份文档吐给 Agent：`GET /api/skill/skill-md`。

## 3. HTTP

```
POST /api/skill/products        { keyword }
POST /api/skill/draft           { items:[{sku_id,qty}] } 或 { sku_id, slots:{qty} }
POST /api/skill/cashier         { order_id }        → cashier_url + next.step1/step2
GET  /api/skill/status/:order_id
GET  /api/skill/manifest        （公开，无需令牌）
```

全部需要请求头 `X-Skill-Token`（manifest 除外）。

## 边界（别对外吹的）

- 这些接入方式**不会带来支付宝官方流量**。它们解决的是「Agent 能不能调用你」，不是「用户能不能找到你」。
- 要让豆包 / 千问这类**智能体平台**内发现你的商品，需要商家入驻「智能体平台」，走移动端 `alipay.trade.order.prepay` + `alipay.trade.agent.pay`，**官方明确暂不支持沙箱**，短期做不了。
- 官方 `@alipay/agent-payment`（`alipay-bot`）是「给 Agent 装支付手脚」的组件；`@alipay/mcp-server-alipay` 是官方把支付宝接口 MCP 化的包（能力细节未核实，用前请自查官方 README）。
