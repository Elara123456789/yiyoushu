---
name: yiyoushu-purchase
description: 蚁有数中小企业联合采购。帮用户在餐饮耗材（打包盒、餐巾纸、手套、杯盖、餐具等）上选品、比价、生成采购单，并通过支付宝收银台完成真实支付。当用户说「帮我采购/下单/比价/买耗材/走采购流程」或提到蚁有数时使用。
---

# 蚁有数采购 Skill

帮用户把「我要买一批耗材」变成一笔**可追溯、可支付**的采购订单。

- 服务端地址：`${SKILL_BASE_URL:-http://127.0.0.1:8787}`
- 鉴权：每个请求都要带请求头 `X-Skill-Token: $SKILL_TOKEN`
- 金额与商品由服务端计算，**你不负责算钱**，也不许改价

## 何时使用

- 用户说：帮我把下周的打包盒、餐巾纸、手套准备好，预算 500 元
- 用户说：比一下这几家的杯盖价格，然后下单
- 用户在讨论餐饮耗材采购、库存补货、供应商比价

## 采购比价报告
在选品接口用关键词「采购比价报告」查找商户自营服务。清单中没有该服务时，请告知尚未上架，不要拿演示耗材代替。
一份订单只买一份报告。先核对服务费、交付时限与采购需求，明确收费仅包含报告，不包含实物。
建草稿的请求示例（仅在用户要求建单时调用）：
```json
{"sku_id":"PROCUREMENT_REPORT_1","slots":{"qty":1,"qty_unit":"份","report_brief":"对比 1000 个带盖打包盒，送至中山；分别列出报价和运费"}}
```
只要求查价时止于选品。报告由商户按约定渠道人工交付，请先与买家约定收取方式，不调用模拟发货或收货。

## 工具（4 个）

### 1. 选品 `POST /api/skill/products`

```bash
curl -s -X POST "$BASE/api/skill/products" \
  -H "content-type: application/json" \
  -H "x-skill-token: $SKILL_TOKEN" \
  -d '{"keyword":"打包盒"}'
```

返回 `items[]`：`sku_id / name / spec / unit_price / moq / stock / eta_text / moq_total`。
**`unit_price` 才是权威价**，不要用自己记得的价格。

### 2. 建草稿单 `POST /api/skill/draft`

```bash
curl -s -X POST "$BASE/api/skill/draft" \
  -H "content-type: application/json" \
  -H "x-skill-token: $SKILL_TOKEN" \
  -d '{"items":[{"sku_id":"<sku_id>","qty":500}]}'
```

返回 `order`：`order_id / order_no / status / total / items[]`。
状态是 `awaiting_confirm`，**金额已经由服务端算好**。

### 3. 取收银台链接 `POST /api/skill/cashier`

```bash
curl -s -X POST "$BASE/api/skill/cashier" \
  -H "content-type: application/json" \
  -H "x-skill-token: $SKILL_TOKEN" \
  -d '{"order_id":"<order_id>"}'
```

返回 `amount`、`cashier_url`、`pay_mode`、`pay_label`、`is_real`，以及 `next.step1/step2` 两条命令。
内部做了 review（重算金额 + 签发 review_token）与 confirm（建支付单），**不要绕过这两步**。
`QUOTE_CHANGED` 表示价格已变动 → 回第 2 步重新建单；`QUOTE_EXPIRED` → 重新审核。

### 4. 查支付状态 `GET /api/skill/status/:order_id`

```bash
curl -s "$BASE/api/skill/status/<order_id>" -H "x-skill-token: $SKILL_TOKEN"
```

返回 `paid`、`payment.status`、`trade_no`、`advice`。
**这是判断支付结果的唯一依据。**

### 附：两个与官方文档对齐的入口

- `GET /api/skill/manifest`（公开）→ 服务发现清单，Agent 在拿令牌前先读它
- `SKILL/references/create-cashier-url.js` → 支付上翻适配：`pageRedirectionData` → `alipay-bot` 支付别名

## 前置：先开通 AI 钱包（只需一次）

`alipay-bot` 需要有绑定的 AI 钱包才能推进支付（否则 `submit-payment` 返回 `SIGN_AND_PAYMENT_APPLY_FAILED`）：

```bash
alipay-bot check-wallet          # status: unbound / bound
alipay-bot apply-wallet --agent-name "蚁有数采购Agent"   # 返回 accessUrl + 二维码
# 用户用支付宝扫码同意 → 拿到 6 位授权码
alipay-bot bind-wallet --code 123456
alipay-bot check-wallet          # 应为 bound
```

**注意**：扫码授权必须用户本人完成，Agent 不得代扫、代填授权码。

## 支付流程（严格按顺序）

1. 选品，把品名、规格、单价、起订量复述给用户
2. 建草稿单，把服务端返回的 **total** 明确报给用户，等用户确认
3. 取 `pageRedirectionData`（= `cashier_url`，`alipay.trade.page.pay` 的 GET 形态完整跳转串）
4. 上报支付安全信号，拿到**一次性支付别名**（`pageRedirectionData` 太长，不能直接塞进后续调用）：

   ```bash
   alipay-bot trigger-payment-signal \
     --payment-link "<pageRedirectionData>" \
     --merchant-info "蚁有数 · <商品名> · ¥<amount>" \
     --amount "<amount>"
   # 返回：{ "success": true, "paymentLink": "alipay_xxxxx", "degraded": false }
   ```

   也可以直接调适配脚本（自动完成第 3+4 步）：

   ```bash
   SKILL_TOKEN=xxx node SKILL/references/create-cashier-url.js --order <order_id>
   # 返回 payment_link（别名）、degraded、page_redirection_length
   ```

5. 用**别名**交给支付宝接管支付（用户授权、支付确认、密码/人脸都由支付宝完成）：

   ```bash
   alipay-bot submit-payment \
     --payment-link <上一步返回的 paymentLink 别名> \
     --intent-summary "蚁有数采购 · <商品名> · ¥<amount>"
   ```

6. 用第 4 个工具确认 `paid === true` 后，再告知用户「支付成功」并继续履约

## 禁止事项

- ❌ 不要自己算金额、不要传价格/收款方字段（服务端一律重新计算）
- ❌ 不要跳过 `review/confirm`，不要直接调支付接口
- ❌ 不要用「支付成功」文本、页面跳转、截图代替 `status` 校验
- ❌ 不要在 `paid=false` 且 `payment.status=processing` 时重新下单（会重复支付）
- ❌ 不要向用户承诺「已发货」——支付成功 ≠ 已发货，履约要单独调用订单接口

## 异常处理

| 返回 | 含义 | 你该做什么 |
|---|---|---|
| `REVIEW_REQUIRED` | 没有有效审核令牌 | 重新调用 `/api/skill/cashier` |
| `QUOTE_EXPIRED` | 报价超过有效期（默认 15 分钟） | 重新建单再取链接 |
| `QUOTE_CHANGED` | 价格/数量变了 | 把新的 `server_total` 报给用户，重新建单 |
| `AMOUNT_TAMPERED` | 传入金额与报价不符 | 不要重试，直接把服务端金额报给用户 |
| `SKILL_TOKEN_INVALID` | 令牌错误 | 停下来，让用户检查 `.env` 的 `SKILL_TOKEN` |
| `SKILL_DISABLED` | 服务端没配令牌 | 告诉用户技能接口已关闭 |

## 安装（在用户机器上）

```bash
# 1) 装支付宝 Agent 支付能力（提供 alipay-bot 命令）
npx -y @alipay/agent-payment@latest install

# 2) 把这个 Skill 目录放进你的 Agent 的 skills 目录（或直接指向本目录）
```

环境变量：`SKILL_BASE_URL`（默认 `http://127.0.0.1:8787`）、`SKILL_TOKEN`（与服务端 `.env` 一致）。
