# 蚁有数 · 会自己下单的采购智能体

> 让任何 PC 上的 Agent 替餐饮店主完成「选品 → 比价 → 下单 → 付款 → 收货」的全链路采购交易。
> **PAYATHON 2026 · Agent Pay 赛道**（商家侧 PC 端智能体路线）

[![赛道](https://img.shields.io/badge/PAYATHON_2026-Agent_Pay-1677FF)](#)
[![沙箱](https://img.shields.io/badge/支付宝沙箱-真实交易已跑通-00A870)](#-证据)
[![验签](https://img.shields.io/badge/签名回归-15/15-00A870)](#-技术攻坚)
[![MCP](https://img.shields.io/badge/MCP-5_tools-8A4B00)](#-三种接入形态)

---

## 一句话

中小餐饮门店买耗材还在用微信群和电话：没比价、没账本、库存靠猜。
店主说一句「下周的打包盒、餐巾纸、手套，预算 500」，智能体自己拆需求、比价、算运费与到货时间、生成采购单，**再把支付交给支付宝**。

## 30 秒跑起来

```bash
npm start          # 零依赖，默认本地模拟网关（真实 RSA2 签名，非真实资金）
# 桌面 http://127.0.0.1:8787/
# 手机 http://127.0.0.1:8787/mobile.html
```

配好沙箱密钥后（见 `DEPLOY.md`）：

```bash
node scripts/check-alipay-sign.js   # 10 秒判定签名是否被支付宝接受
npm run aipay:demo                  # 外部 Agent 九步链路演示
```

## 支付链路（九步，沙箱实测 58ms）

```
外部 Agent                蚁有数服务端                        支付宝
   │ 1 发现服务 manifest     │                                  │
   │ 2 读 SKILL.md          │                                  │
   │ 3 选品 products        │  catalog.quote 服务端计价         │
   │ 4 建单 draft           │                                  │
   │ 5 取收银台 cashier     │  review(重算+令牌) → confirm      │
   │                        ├── alipay.trade.page.pay ────────>│ 生成 pageRedirectionData
   │ 6 alipay-bot trigger-payment-signal（拿支付别名）           │
   │ 7 alipay-bot submit-payment（支付宝接管授权与支付）         │
   ├────────────────────────┼──────────────────────────────────>│ 用户确认
   │                        │ 8 POST notify / 主动查询（验签）  │
   │ 9 查状态 → 交付回执     │<─────────────────────────────────┤ paid
```

## 三种接入形态

| 形态 | 入口 | 谁在用 |
|---|---|---|
| 服务发现清单 | `GET /api/skill/manifest`（公开只读） | 需要自己发现服务的 Agent |
| 商家下单 Skill | `SKILL/SKILL.md` + 4 个工具端点 | 会读文档的 Agent（Claude Code / Codex / DSH…） |
| **MCP Server** | `mcp/server.js`（5 个工具） | 任何支持 MCP 的客户端（Cursor / Cline / Trae…） |

配置示例见 [`mcp/README.md`](mcp/README.md)。

## 证据

| 项 | 值 |
|---|---|
| 沙箱真实交易号 | `2026120822001428190510391613` |
| 订单 | `CG20261208009` · ¥107.00 · `paid` |
| 确认方式 | 同步回跳 + `alipay.trade.query` **验签通过** |
| Agent 链路 | 九步 · 58ms · 订单 `CG20261208010` |
| 签名回归 | 15 / 15 通过 |

详见 [`PAYATHON-证据包.md`](PAYATHON-证据包.md)。

## 技术攻坚

**支付宝的「签名」与「验签」对待签串的规则不一致**：

| | `sign_type` 是否参与 |
|---|---|
| 签名（商户 → 支付宝） | **参与** |
| 验签（支付宝 → 商户） | 不参与 |

我们最初两边都剔除 → 本地自验永远通过、支付宝永远 `invalid-signature`。
定位：①本地自验排除算法问题 ②穷举 4 种待签串打真实网关 ③只有「仅剔除 sign」返回 200 收银台 ④拆分 `SIGN_EXCLUDE` / `VERIFY_EXCLUDE` ⑤15 项回归全过。

代码：`server/alipay/sign.js` ｜ 自检：`scripts/check-alipay-sign.js`

## 目录

```
server/                服务端（支付适配层 server/alipay/、订单状态机 server/order.js）
SKILL/                 商家下单 Skill：智能体说明书 + 支付上翻适配
mcp/server.js          MCP Server（5 个工具）
scripts/agent-demo.js  外部 Agent 九步链路演示
scripts/check-alipay-sign.js  签名自检
web/                   桌面端 / 手机端 / 采购市场
docs/                  产品与架构文档（PRD、架构设计、演示流程）
```

## 安全

- 私钥只在服务端环境变量 / `data/keys`（不入库、不下发前端、不进日志）
- 金额、商品、收款方一律服务端重算；Agent 只能传 `sku_id` 与数量
- 支付结果只认异步通知验签或主动查询，页面跳转与截图一律不算
- `.gitignore` 已排除 `.env`、`keys-in/`、`data/keys/`、`*.pem`、`data/db.json`

## 部署

免费方案（0 元）：GitHub 放代码 + Render 免费实例跑演示，详见 [`DEPLOY.md`](DEPLOY.md)，仓库里已带 `render.yaml` 蓝图。

## 许可

内部评审用。第三方依赖：无（纯 Node 标准库）。
