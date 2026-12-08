# 蚁有数 v1.1 · 支付宝支付与 Agent Pay 接入说明

> 核心原则：**默认仍然只跑本地模拟支付**；真实收款与官方 Agent Pay 都需要在 `.env` 显式开闸（双保险），
> 界面与接口会如实展示当前处于哪一档，绝不把模拟宣传成真实交易。

## 1. 五种支付形态（不可混淆）

| 形态 | 说明 | 开启方式 |
|---|---|---|
| 普通电脑网站支付（page pay） | 支付宝商户签约的常规网站收银台（`alipay.trade.page.pay`） | 三把密钥 + `ALIPAY_ENV=sandbox/real` + `ALIPAY_ALLOW_REAL=1` |
| 官方智能体支付 **Agent Pay** | 支付宝面向 AI 智能体的支付能力（PC 智能体链路 = 网页支付 + 商家下单 Skill + `alipay-bot`） | 上面全部 + `AI_PAY_ENABLED=1`，并完成签约 |
| 本地模拟支付 | 本机 RSA2 签名网关，签名算法与真实一致，非真实交易 | **默认**（`local_signed_simulation`） |
| 沙箱联调 | 支付宝开放平台沙箱环境 | `ALIPAY_ENV=sandbox` + 沙箱三把密钥 |
| 商家下单 Skill | 把选品/建单/收银台/查状态暴露给外部智能体 | `SKILL_TOKEN=xxx`（不配则整组接口关闭） |

## 2. v1.1 新增的开关（默认全关 = 行为与 v1.0 逐字一致）

```ini
ALIPAY_ALLOW_REAL=0   # 1 才允许创建真实支付单（防「只填了密钥」就自动收真钱）
AI_PAY_ENABLED=0      # 1 且密钥齐全时，界面/接口展示「官方 Agent Pay · 已接入 · 真实交易」
SKILL_TOKEN=          # 商家下单 Skill 的独立口令；空 = /api/skill/* 全部关闭
```

对应代码：

- `server/payment-mode.js`：`realPagePayRow()` / `agentPayInfo()` 按开关计算 `label / badge / status`；
  未开闸时输出与 v1.0 **完全一致**（`real_page_pay: forbidden`、`agent_pay: unauthorized`）。
- `server/payment.js:create()`：real 模式下 `ALIPAY_ALLOW_REAL!==1` 直接抛错；
  另有一道既有保护：real 模式必须有 `https://` 公网 `PUBLIC_BASE_URL`。
- `server/index.js`：`/api/bootstrap`、`/api/mode` 的 `agent_pay` 字段改为真实状态，并新增 `agent_pay_label`。
- `web/mobile.js`：「我的」页的 Agent Pay 文案改为读 `agent_pay_label`，不再写死。

## 3. 商家下单 Skill（新增）

| 端点 | 作用 |
|---|---|
| `POST /api/skill/products` | 选品（只读，返回服务端权威单价） |
| `POST /api/skill/draft` | 建草稿单（金额由 `catalog.quote` 算） |
| `POST /api/skill/cashier` | review（重算 + 签发 `review_token`）→ confirm（建支付单）→ 返回 `cashier_url` + `alipay-bot` 两条命令 |
| `GET /api/skill/status/:order_id` | 查支付状态（唯一可信结果来源） |

- 鉴权：请求头 `X-Skill-Token`，与服务端 `.env` 的 `SKILL_TOKEN` 定长比较；未配置 `SKILL_TOKEN` 时 fail closed。
- 给智能体读的说明书：`SKILL/SKILL.md`。
- 命令行助手：`npm run aipay:link -- --order ord_xxx` → 打印 `alipay-bot trigger-payment-signal` / `submit-payment` 命令。

## 4. Agent Pay（PC 智能体）链路

```
用户 → 外部智能体（Claude Code / Codex / DeepSeek Harness / 豆包工作）
     → SKILL.md（选品 → 建单 → cashier_url）
     → alipay-bot trigger-payment-signal（链接压缩成支付短链）
     → alipay-bot submit-payment（支付宝接管授权与支付）
     → notify_url → 服务端验签 → order.markPaid
     → GET /api/skill/status 确认后才履约
```

前置安装：`npx -y @alipay/agent-payment@latest install`。

## 5. 仍然缺的资质 / 配置（接入前必须自己完成）

- **签约**：「AI 网页应用收款」或「电脑网站支付」（二者都基于 `alipay.trade.page.pay`）。
- **凭证**：`ALIPAY_APP_ID / ALIPAY_PRIVATE_KEY / ALIPAY_PUBLIC_KEY`（私钥只放服务端）。
- **公网回调**：`PUBLIC_BASE_URL` 必须是公网 HTTPS，便携版本地部署需要内网穿透（cloudflared / ngrok）。
- 沙箱：<https://open.alipay.com/develop/sandbox/app>
- 「移动智能体支付」（`alipay.trade.agent.pay`）**不适用**本项目：仅支持 APP 支付、暂不支持沙箱。

## 6. 红线（未变）

- 未开闸时不得宣称已接入 Agent Pay；开闸后也不得把「同步跳转」「页面截图」当支付成功。
- 密钥仅存服务端 `data/keys/*.pem` 或环境变量，绝不入 `data/db.json`、绝不进日志、绝不下发前端。
- 金额、商品、收款方一律由服务端计算；Agent 只传 `sku_id` 与数量。
- `alipay-bot submit-payment` 由支付宝接管用户授权，脚本不得代替用户确认支付。
