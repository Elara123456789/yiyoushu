# 商家下单 Skill · 详细流程

本目录是「蚁有数」对外开放给智能体的采购能力，结构对齐官方《商家接入 PC 端智能体》示例：

```
SKILL/
├── SKILL.md                       # Agent 读的说明书（工具、支付五步、异常表、禁止事项）
├── README.md                      # 本文件：人读的接入流程
└── references/
    └── create-cashier-url.js      # 支付上翻适配：pageRedirectionData → 支付短链
```

## 一、链路总览（对应官方文档的 10 步）

```
Agent               蚁有数服务端                        支付宝
 │  1. 选品(products)   │                                │
 ├─────────────────────>│                                │
 │  2. 建单(draft)      │                                │
 ├─────────────────────>│  catalog.quote 服务端计价       │
 │  3. 取收银台(cashier)│                                │
 ├─────────────────────>│  review(重算+review_token)      │
 │                      │  confirm → alipay.trade.page.pay│
 │                      ├───────────────────────────────>│ 生成 pageRedirectionData
 │  4. 拿 pageRedirectionData                            │
 │<─────────────────────┤                                │
 │  5. alipay-bot trigger-payment-signal（压缩成短链）    │
 │  6. alipay-bot submit-payment（支付宝接管授权与支付）  │
 ├──────────────────────┼───────────────────────────────>│ 用户登录 + 输入密码
 │                      │  7. POST notify_url（验签）     │
 │                      │<───────────────────────────────┤ TRADE_SUCCESS
 │                      │  8. 校验 app_id/out_trade_no/金额
 │                      │  9. 幂等 → order.markPaid      │
 │  10. 查状态(status)   │                                │
 ├─────────────────────>│                                │
```

**红线**：支付成功只能由第 7/8 步（异步通知验签）或主动查询确认。客户端的同步跳转、截图、Agent 的"支付成功"文本都不算。

## 二、四步调用

### 1. 选品

```bash
curl -s -X POST "$BASE/api/skill/products" \
  -H "content-type: application/json" -H "x-skill-token: $SKILL_TOKEN" \
  -d '{"keyword":"打包盒"}'
```

### 2. 建草稿单

```bash
curl -s -X POST "$BASE/api/skill/draft" \
  -H "content-type: application/json" -H "x-skill-token: $SKILL_TOKEN" \
  -d '{"items":[{"sku_id":"sku_b1000_hf","qty":500}]}'
```

金额由 `catalog.quote()` 计算，**不接受任何价格入参**。

### 3. 取收银台（拿到 pageRedirectionData）

```bash
curl -s -X POST "$BASE/api/skill/cashier" \
  -H "content-type: application/json" -H "x-skill-token: $SKILL_TOKEN" \
  -d '{"order_id":"ord_xxx"}'
```

返回里同时有：

| 字段 | 说明 |
|---|---|
| `pageRedirectionData` | 与官方字段同名，GET 形态即完整跳转 URL |
| `cashier_url` | 同上（本项目的别名，保留兼容） |
| `amount` / `order` | 服务端算出的金额与订单摘要 |
| `next.step1/step2` | 可直接复制的两条 `alipay-bot` 命令 |

### 4. 压缩链接 + 推进支付

**方式 A：直接用返回的 `next.step1/step2`**

```bash
alipay-bot trigger-payment-signal \
  --payment-link "<pageRedirectionData>" \
  --merchant-info "蚁有数 · 1000ml 打包盒 · ¥107.00" \
  --amount "107.00"

alipay-bot submit-payment \
  --payment-link <上一步返回的支付短链> \
  --intent-summary "蚁有数采购 · 1000ml 打包盒 · ¥107.00"
```

**方式 B：走 `references/create-cashier-url.js`（自动压缩，代码化）**

```bash
# 给订单号，自动取收银台 + 调 alipay-bot 压缩
SKILL_TOKEN=xxx node SKILL/references/create-cashier-url.js --order ord_xxx

# 手上已有链接
node SKILL/references/create-cashier-url.js --link "https://openapi.../gateway.do?..." --amount 107.00 --info "打包盒 500个"
```

输出：

```json
{
  "ok": true,
  "amount": "107.00",
  "page_redirection_length": 1287,
  "pageRedirectionData": "https://openapi.../gateway.do?...",
  "short_link": "https://...",
  "submit_command": "alipay-bot submit-payment --payment-link <支付短链> --intent-summary \"...\""
}
```

> 未安装 `alipay-bot` 时不会失败，会返回 `compress_error: ALIPAY_BOT_NOT_FOUND` 和该执行的安装命令。

## 三、联调准备

```bash
# 1) 装支付宝 Agent 支付能力（提供 alipay-bot 命令，实测 CLI 版本 0.4.9）
npx -y @alipay/agent-payment@latest install-cli
#    也可以跑完整的 install（含 skill/mcp 安装）：
# npx -y @alipay/agent-payment@latest install

# 2) 开通 AI 钱包（只需一次，必须用户本人扫码授权）
alipay-bot check-wallet                                  # unbound / bound
alipay-bot apply-wallet --agent-name "蚁有数采购Agent"     # 返回 accessUrl + 二维码
alipay-bot bind-wallet --code <支付宝给的6位授权码>
alipay-bot check-wallet                                  # 应为 bound

# 3) 起服务（另开终端）
npm start

# 4) 确认 alipay-bot 可用
alipay-bot --version
```

> ⚠️ 没有开通钱包时，`submit-payment` 会返回 `SIGN_AND_PAYMENT_APPLY_FAILED`。

### alipay-bot 实际命令（0.4.9 实测）

| 命令 | 作用 | 关键参数 |
|---|---|---|
| `trigger-payment-signal` | 上报支付安全信号，返回**一次性支付别名** `alipay_xxx` | `-p/--payment-link`、`-m/--merchant-info`、`-a/--amount` |
| `submit-payment` | 用别名推进支付，支付宝接管 | `-p/--payment-link`、`-i/--intent-summary` |
| `query-payment-status` | 查已提交支付的状态 | `--payment-link` / `--launch-url` |
| `apply-wallet` / `bind-wallet` / `check-wallet` | AI 钱包开通与查询 | `-a/--agent-name`、`-c/--code` |

> 注意：官方文档把 `trigger-payment-signal` 描述为"链接压缩得到支付短链"，**实测 0.4.9 返回的是别名（`alipay_xxx`），不是 URL 短链**。按实际行为对接。

## 四、验收清单（照着打勾）

- [ ] `GET /api/skill/manifest` 返回 4 个工具 + 当前支付模式
- [ ] `POST /api/skill/products` 返回服务端单价
- [ ] `POST /api/skill/draft` 返回 `order_id`，金额与 `catalog.quote` 一致
- [ ] `POST /api/skill/cashier` 返回 `pageRedirectionData`，**沙箱模式下 URL 含 `openapi-sandbox.dl.alipaydev.com`**
- [ ] `alipay-bot trigger-payment-signal` 能压缩出短链
- [ ] `alipay-bot submit-payment` 能唤起支付宝
- [ ] 付款后终端出现 `[notify]`，`GET /api/skill/status/:id` 返回 `paid: true` + `trade_no`
- [ ] 重复投递同一通知 → `already: true`（幂等）
- [ ] 无令牌 / 错令牌 → 401

## 五、常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 401 `SKILL_TOKEN_INVALID` | 令牌不一致 | `.env` 的 `SKILL_TOKEN` 与调用方一致 |
| 403 `SKILL_DISABLED` | 服务端没配 `SKILL_TOKEN` | 配一个随机串并重启 |
| 409 `QUOTE_EXPIRED` | 报价超过 15 分钟 | 重新建单再取收银台 |
| 409 `QUOTE_CHANGED` | 价格/数量变了 | 把 `server_total` 报给用户，重新建单 |
| 422 `DRAFT_FAILED` | sku_id 不存在或数量不合规 | 回到选品重新拿 `sku_id` |
| `ALIPAY_BOT_NOT_FOUND` | 没装支付能力 | `npx -y @alipay/agent-payment@latest install` |
| 收银台 URL 是 `localhost/mock-alipay` | 还在本地模拟模式 | `.env` 设 `ALIPAY_ENV=sandbox` 并重启 |
