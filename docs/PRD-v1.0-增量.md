# 蚁有数 v1.0 · 增量 PRD（相对 v0.6.0）

> 文档性质：SOP 第 1 阶段产物，交架构师做系统设计与任务分解。只描述「要做什么 / 怎么验收」，不含代码实现。
> 基线版本：v0.6.0（工作副本 `ant-project/`，纯净备份 `backup/v0.6.0-original/` 禁止修改）。

---

## 0. 项目信息

| 项 | 值 |
|---|---|
| Language | 中文（全部交付文案、界面、状态口径） |
| Programming Language | **沿用现有技术栈，禁止从零重建**：Node 22 / 零依赖 `http`+`fs`、原生 HTML/CSS/JS（无框架无构建）、JSON 文件持久化、`data/db.json`；小程序 AXML/ACSS。不引入 Vite/React/MUI/Tailwind，不引入 MySQL/PG |
| Project Name | `ant_youshu_v1` |
| 运行入口 | 网页端 `/`（桌面工作台）、手机端 `/mobile.html`（浏览器可运行 H5）、`/prototype/ashu.html`（设计原型，不进主导航）、`miniapp/`（支付宝小程序，本机无法真机运行） |
| 服务地址 | `http://127.0.0.1:8787`（已运行，实测 `/api/health` 正常） |
| 产品定位 | 面向小微商家的 AI 采购与补货管家，主张 **「经营有数，采购有阿数」** |
| 原始需求复述 | 在 v0.6.0 可运行项目上升级为 v1.0：Agent 原生对话 + 结构化业务卡片 + 阿数 IP 状态机 + 多商品联合采购 + 库存补货 + 供应商涨价异常 + 独立订单审核 + 支付适配层 + 模拟履约收货 + 经营周报 + 演示/真实模式隔离 + 登录与商户隔离；不得用静态页、Toast 假按钮、伪造工具调用结果冒充功能 |
| 本 PRD 不含 | 竞品/市场分析、泛泛产品建议、代码实现、UI 高保真视觉稿（沿用 `docs/交互设计-阿数陪伴版-20261206.md` 与 `design-tokens.json` 的既有规范） |

---

## 1. 现状基线确认（已逐文件核实）

### 1.1 实际阅读清单

`docs/产品任务书-v1.0.md`（完整）、`README.md`、`package.json`、`data/db.json`（结构+实测数量）、`env.example`、`env.deepseek.example`、`scripts/seed-demo.js`、`web/assets/ashu/asset-info.json`；
`server/`：`index.js`（路由全表 625 行）、`store.js`、`agent.js`、`understanding.js`、`intent.js`、`catalog.js`、`constraints.js`、`order.js`、`payment.js`、`tasks.js`、`market.js`、`memory.js`、`inquiries.js`、`env.js`、`supply-chain.js`（资料页）、`alipay/keys.js`、`alipay/client.js`、`alipay/gateway.js`、`alipay/sign.js`；
`web/`：`index.html`、`app.js`（含 `bubbleHTML/renderMain/draftCard/recommendationCard/candCard/executionCard/renderOrders/renderTasks/renderMemory`）、`mobile.html`（四 tab H5）、`prototype/ashu.html`；
`miniapp/`：`app.json`、`utils/api.js`、`pages/home/index.js`、`pages/chat/index.js`；
`docs/`：`交互设计-阿数陪伴版-20261206.md`、`双端交互流程-20261206.md`、设计/验收类 txt 概览。

### 1.2 已具备能力（可复用）与 v1.0 处置

| 模块 | v0.6.0 已具备 | 文件依据 | v1.0 处置 |
|---|---|---|---|
| 服务与存储 | 零依赖 HTTP 服务、正则路由表、原子写（tmp+rename）、20ms 合并写 + `saveNow()` 同步落盘、启动巡检 | `server/index.js` / `store.js` | 复用，扩展路由与集合 |
| 需求理解 | 双模式 `rules`(默认)/`model`；`model` 走兼容 Chat Completions，严格 JSON Schema + 原文证据 `evidence` 校验、不可猜字段；`status()` 暴露 `configured` | `understanding.js` / `intent.js` | 复用；**规则演示模式标识必须前端可见** |
| 多轮上下文 | `session.draft` 合并槽位（`mergeSlots`/`clear_fields`）、`pending_question`、翻单 `lastPurchase`、"优先上次那家"读记忆、内联编辑 `/api/draft/edit` | `agent.js` | 复用并增强到多商品与卡片内联编辑 |
| 工具编排与执行轨迹 | `trace`：`parse_intent / load_memory / check_slots / search_catalog / compare_price / draft_task / update_task_draft / recompute` | `agent.js` / `web/app.js` | 复用作阿数状态机与执行过程的真实事件源，**禁止伪造** |
| 商品与比价 | 硬编码 3 供应商 / 9 SKU / 3 品类（打包盒、一次性手套、餐巾纸）；`quote()` 算起订量、整箱、运费、含运费总价、库存、ETA；`constraints.evaluate` 五项硬约束；金额由服务端算 | `catalog.js` / `constraints.js` | 复用为演示商品库，必须标注「演示商品库」 |
| 订单 | 单 SKU 订单；`createFromDraft` 服务端二次报价、`confirm` 重报价 + 幂等 + 报价变化 `QUOTE_CHANGED`、`cancel` 关单、`markPaid` / `markPaymentUnknown`；状态 `awaiting_confirm / awaiting_payment / paid / supplier_accepted / shipped / delivered / cancelled / payment_unknown` | `order.js` | 复用安全内核；**移除/禁用按固定秒数自动推进 `STEPS` 到 `delivered` 的行为**（改为显式履约事件） |
| 支付 | `payment.js` 适配层（`alipay` 默认 / `mock` 兜底）；`keys.js` 三模式 `local`(默认)/`sandbox`/`real`；`client.js` 电脑网站支付 `page.pay` + 异步通知验签 + 主动查询 + 关单；`gateway.js` 本地模拟支付宝网关（验签→收银台→签名通知→商户验签，全链路标注「非真实交易」）；`sign.js` RSA2 | `server/alipay/*` / `payment.js` | 复用为**支付适配层**；新增统一模式标识；未授权不得宣称 Agent Pay |
| 支付安全 | 通知验签→app_id→交易状态→金额一致→幂等；取消后收到通知标 `refund_needed`；同步回跳主动查询；私钥仅服务端 | `index.js` `settleNotify` / `keys.js` | 复用，P0 复核 |
| 周期任务 | 15s 巡检、`run_key` 幂等、`draft` 需求记录 → `promote` 生效、执行只生成待确认订单不自动付款、暂停/恢复/手动执行 | `tasks.js` | 复用；条件化触发放 P1 |
| 采购记忆 | 从**已支付**订单派生（按 sku/供应商聚合）、`hide/restore`、`setPrefs` | `memory.js` | 复用，收货后更新放 P0 |
| 供应链/询价 | `supply-chain.js` 只读资料页、`market.js` 三类节点（local/upstream/brand）、`inquiries.js` 落盘且明示「无真人回复」 | `server/market.js` 等 | 复用；不冒充 1688 实时数据 |
| 阿数资源 | `web/assets/ashu/` 4 张静态 WebP（board/desk/ok/avatar）；原型里 6 态是**手动按钮切换** | `asset-info.json` / `prototype/ashu.html` | 新建状态机，由真实业务事件驱动 |
| 前端 | 桌面工作台 5 项左导航；`/mobile.html` 四 tab 为 **首页/对话/订单/我的**；`app.js` 对话是纯文字气泡+chips，**结构化卡片在右栏工作台，不在对话内**；小程序 tabBar 同为 首页/对话/订单/我的 | `web/index.html` / `app.js` / `mobile.html` / `app.json` | 重构为 **阿数/采购/经营/我的**；对话内新增结构化卡片 |
| 演示种子 | `npm run demo:seed` 写 2 笔历史订单 + 1 周期任务，`payment.note='演示种子数据'` | `scripts/seed-demo.js` | 扩展并统一 `demo` 标记；与真实库隔离 |

### 1.3 实测运行态（`curl` 校验）

`/api/health` → `provider: 支付宝 · 模拟网关（真实签名）`；`/api/bootstrap` → `understanding.mode=rules, configured=false`、`provider.is_real=false, is_signed=true, mode=local`；3 供应商 / 9 SKU；`data/db.json` 现有 `sessions / orders / payments / tasks / prefs / counters / seq_log / memory_hidden` 共 8 个顶层键，**没有** 用户、商户、门店、库存、库存流水、历史报价、供应商档案、收货、报表、通知、操作日志等集合；全库单租户、无身份校验。

### 1.4 v1.0 关键差距（需求池的由来）

① 无登录/商户级隔离 ② 无库存台账与补货计算 ③ 无常购供应商档案与历史报价/涨价异常 ④ 仅单 SKU 采购 ⑤ 对话内无后端结构化字段驱动的业务卡片 ⑥ 阿数 IP 无业务事件状态机 ⑦ 候选卡直接 `create+confirm` 跳支付，**缺独立订单审核页** ⑧ 支付模式标识未全站显式化 ⑨ 履约靠固定延时自动推进，无收货确认/防重复入库 ⑩ 无经营周报 ⑪ 演示与真实数据未隔离 ⑫ 移动端四导航命名与信息架构不符。

---

## 2. 产品目标（v1.0 增量，三者正交）

| # | 目标 | 相对 v0.6.0 的增量 | 可度量判据 |
|---|---|---|---|
| G1 | **采购有阿数**：把「能对话」升级为「能执行任务的 Agent」 | 对话内 14 类结构化业务卡片（后端字段驱动）+ 多轮条件修改 + 阿数 12 状态由真实业务事件驱动 + 多商品联合采购清单 + 执行过程可公开阶段展示 | 黑客松 15 步链路可重复跑通；每步状态与接口返回一致；无一条伪造工具结果 |
| G2 | **经营有数**：把「下单工具」升级为「有账可查的采购管家」 | 库存盘点/补货计算、常购供应商档案与涨价异常、经营周报、收货更新库存与采购记忆、演示/真实模式隔离 | 首页动态任务卡、周报的每个数字可下钻到来源记录；无数据显示「—」不编造 |
| G3 | **可信可交付**：把「演示链路」升级为「有边界、可验收的商业化基础」 | 独立订单审核页（服务端重算）、支付适配层与模式标识、模拟履约/收货/防重复入库、基础登录与商户级隔离、全站数据来源可追溯与模拟标识 | 支付成功≠已收货；模拟支付不冒充真实交易；未配置模型显式显示「规则演示模式」；A 商户越权访问 B 数据被拒 |

**非目标（本次不做，防止范围膨胀）**：完整 ERP / 财务系统、自建模型训练、真实资金交易、1688 实时数据、真实物流、支付宝官方 Agent Pay 联调、小程序真机联调（均见 P2）。

---

## 3. 用户故事

| # | 角色 | 故事（As a … I want … so that …） | 覆盖章节 |
|---|---|---|---|
| U1 | 独立轻餐饮店主（老板） | 作为老板，我想在手机上用四个导航「阿数/采购/经营/我的」直接处理今天的采购待办，以便不打开电脑也能完成审核与支付授权 | 三、四 |
| U2 | 店主 | 作为店主，我想对阿数连续说「采购 1000 个打包盒」→「对，预算 200，周五前到」→「数量改成 500」/「换一家」/「不要超过 180 元」，以便它在**同一份**采购任务上修改条件而不是每条都当新单 | 五、十一 |
| U3 | 店主 | 作为店主，我想在对话里直接改采购数量、预算、供应商并看到对应业务卡片（比价/库存预警/补货建议/涨价提醒/多商品清单），以便不打字就能完成决策 | 五、七 |
| U4 | 店主 | 作为店主，我想说「下周补齐打包盒、餐巾纸和手套，总预算 500，优先之前的供应商」，以便阿数读真实演示历史与库存、发现涨价、给出可比较方案、按供应商拆单并生成统一清单供我审核 | 七、十四 |
| U5 | 店长 | 作为店长，我想做库存盘点、看到日均消耗不足时的补货建议与缺数据时的填写入口、确认收货并自动更新库存，以便账实一致且不重复入库 | 七、九 |
| U6 | 店主 | 作为店主，我想维护常用供应商档案（优先/备用/停用）并在报价上涨超阈值时收到异常卡，以便选择继续原供应商/看备用/改数量/暂缓，且换供应商必须经我授权 | 七 |
| U7 | 店主 | 作为店主，我想在支付前看到独立订单审核页（规格、数量、收款方、货款、运费、总额、收货、交期、报价有效期、方案来源，金额由服务端重算），以便确认后才进入授权支付，且知道当前是哪种支付模式 | 八 |
| U8 | 店主 | 作为店主，我想在支付成功后继续跟进模拟发货/收货、登记缺货破损，以便「支付成功」不被当成「采购完成」 | 九 |
| U9 | 店主 | 作为店主，我想收到来自真实系统数据的本周采购周报、下周补货建议、供应商异常提醒，以便做经营决策，且不看到虚构的节省比例或交易额 | 十 |
| U10 | 评委 / 演示者 | 作为评委，我想在演示模式下完整体验全链路并清楚看到所有模拟标识，以便区分「已实现」与「待授权」，不把演示数据误认为真实交易 | 十三、十四、十五 |
| U11 | 多商户 / 采购员 | 作为商户成员，我想登录后只看到本商户数据，且支付授权、订单审核等敏感操作由服务端校验角色，以便前端隐藏按钮不能替代权限 | 十二 |

### 3.1 第十四章黑客松 15 步核心演示链路（可重复测试，不是预写动画）

开场语：**「帮我把下周需要的打包盒、餐巾纸和手套准备好，总预算 500 元，优先找之前的供应商。」**

| 步 | 角色动作 / 系统真实行为 | 可测接口或状态 | 阿数状态 | 数据来源与标识 |
|---|---|---|---|---|
| 1 | 识别三种物料及规格 | `POST /api/chat` → `cards[].card_type=purchase_requirement`，`items[3]` | understanding → calculating | 演示采购记忆，`origin=demo` |
| 2 | 读取当前库存 | `GET /api/inventory?merchant_id=` 返回 3 项真实库存记录 | calculating | 演示库存台账，`origin=demo` |
| 3 | 计算预计补货数量（未来消耗/安全库存/可用库存/在途/交期/起订量/整箱） | `POST /api/replenish/calc` 返回逐项 `suggest_qty` 与计算依据；日均消耗缺数据时要求填写 | calculating | 计算依据可展开，不虚构 |
| 4 | 查询原供应商报价 | `GET /api/suppliers/:id/quotes` 返回历史报价与当前报价 | comparing | 演示报价，`origin=demo` |
| 5 | 发现其中一项报价上涨（示例 168→198，涨幅 17.9%） | `GET /api/alerts` 命中 `price_increase`，阈值可配置 | warning | **标注「演示数据」**，涨幅由记录计算 |
| 6 | 提供原供应商 vs 备用供应商比较 | `cards[].card_type=supplier_compare`，含规格/单价/起订量/运费/含运费总价/可供量/交期/资质/历史履约 | proposal_ready | 复用 `catalog.quote` + `constraints.evaluate` |
| 7 | 商家直接调整其中一项采购数量 | `POST /api/cards/:id/action`（或 `/api/draft/edit` 扩展）→ 同一 `purchase_task_id` 内修改 | calculating | 不新建任务，保留上下文 |
| 8 | 重新计算整份采购清单（含运费、阶梯价、总预算校验） | `GET /api/purchase-tasks/:id` 返回重算后 `total`、`over_budget`、`conflicts` | proposal_ready | 预算不足时给冲突说明与调整选项，不生成虚假报价 |
| 9 | 商家审核订单 | 独立订单审核页；`POST /api/orders/:id/review` **服务端重算金额** | awaiting_confirmation | 展示报价有效期与方案来源 |
| 10 | 按当前支付模式完成授权支付流程 | `POST /api/orders/:id/confirm` → `payment.mode` 决定跳模拟收银台/模拟结算 | paying | 全站显示 `payment_mode` 标识 |
| 11 | 后端验证支付状态 | 模拟网关签名通知 → `settleNotify` 验签/金额/幂等，或 `/api/alipay/reconcile/:id` | paid（**仅服务端确认后**） | 模拟交易带「非真实交易」 |
| 12 | 更新采购任务 | `purchase_task.status=ordered`，关联 `order_id` | awaiting_confirmation→（履约） | 不用固定延时切状态 |
| 13 | 进入履约状态 | `POST /api/orders/:id/ship`（模拟发货，明确标注「模拟履约」） | — | 不展示虚构真实物流 |
| 14 | 模拟收货确认（实际收货数量、缺货/破损反馈） | `POST /api/orders/:id/receive` → `order.status=received` | — | 重复调用返回 409 |
| 15 | 更新库存与采购记忆 | `stock_ledger` 新增且仅新增 1 条、`inventory` 增加、`memory.summary()` 反映新单 | completed | 收货后才置 completed |

**必须同时可测的异常场景**：预算不足、库存数据缺失（要求用户填日均消耗）、报价失效（`QUOTE_CHANGED` 重新确认）、支付取消、支付失败；每类都要有明确文案与正确阿数状态（warning / error / idle），不得静默成功。

---

## 4. 全局硬约束（P0 全部条目共同遵守，验收红线）

| 编号 | 约束 |
|---|---|
| **R1** | **支付成功 ≠ 已收货**。订单只有显式收货确认后才进入已完成；`paid` 只表示服务端核实的支付成功 |
| **R2** | **模拟支付不得冒充真实交易**：本地模拟网关/`mock` 通道全程带「模拟支付宝网关 · 非真实交易」标识；不得出现「已接入 Agent Pay / 已接通真实支付宝 / 真实资金交易」字样；不得伪造真实支付成功记录 |
| **R3** | **未配置模型必须显示规则演示模式**：`understanding.configured=false` 或 `AI_MODE=rules` 时，前端常驻显示「规则演示模式（未接入大模型）」，不得假装正在使用真实大模型 |
| **R4** | **数据来源可追溯 + 模拟标识**：所有金额、库存、起订量、运费、交期、报价、物流、周报数字必须带 `data_origin` / `simulated` / `source_ref`；演示数据带可见「演示」角标；无数据显示「—」，不得编造节省比例、商家数量、交易额 |
| **R5** | **禁止静态页 / Toast 假按钮 / 伪造工具调用结果**：四个一级导航及所有二级入口必须有真实接口与真实状态；执行过程步骤必须与 `trace` 中真实工具阶段绑定，只展示可公开步骤，不展示模型内部推理 |
| **R6** | **禁止固定延时自动推进状态**：不得用 `setTimeout/按秒数` 把「比价中/处理中」改成「成功」或把订单自动改成已签收；状态切换只由真实业务事件（工具返回、订单/支付状态、用户确认）驱动 |
| **R7** | **确定性业务逻辑在服务端**：金额、库存、补货、订单状态、支付安全由后端计算与校验；不信任前端价格；AI 不得直接改支付成功状态、不得绕过商家确认、不得执行未授权写操作 |
| **R8** | **密钥与凭证**：私钥/API Key 仅存服务端环境变量或 `.env`，不进源码、前端、日志、Git；未经明确授权不得发起实际资金交易 |
| **R9** | **无障碍与键盘**：动效可关闭、尊重 `prefers-reduced-motion`；移动端键盘弹出不遮挡输入框、发送按钮与消息内容 |

---

## 5. 需求池

> 优先级口径：**P0 = 本次会话内必须真实跑通、可用代码/HTTP/页面验证**；P1 = 需更多轮次、优先级次之；**P2 = 未实现 / 待授权，一律不得写成已实现，不得伪造**。
> 下表「验收方式」中的接口路径为**建议契约**（架构师可调整命名，但必须保留可测的状态字段）；`R*` 为第 4 节全局约束引用。

### 5.1 P0 · 必须跑通的核心闭环（12 项）

| 编号 | 需求 | 验收方式（可测接口 / 页面 / 状态） | 数据来源可追溯与模拟标识 | 复用基线 |
|---|---|---|---|---|
| **P0-01** | **移动端四导航「阿数 / 采购 / 经营 / 我的」真实可用**。阿数=默认首页+对话入口；采购=采购清单/待确认·待支付·在途·待收货·已完成·异常订单/一键复购/常用供应商/周期任务；经营=库存/盘点/补货/支出分析/价格趋势/供应商/异常/周报；我的=资料/门店/收货/偏好预算/Agent 记忆/通知/账号权限/支付设置/导入导出/隐私。每屏真实功能，禁止空白页与仅 Toast 的按钮 | `/mobile.html` 四 tab 逐个点击：每屏至少 1 个 `GET` 真实接口返回并渲染、至少 1 个可写操作成功落库并刷新可见；控制台无报错；桌面端 `/` 保留不回退 | 每屏顶部常驻「演示模式 / 真实模式」与「规则演示模式」标识（R3、R4） | `mobile.html` 四 tab 骨架（现为 首页/对话/订单/我的，需重构命名与 IA）、`web/index.html` |
| **P0-02** | **Agent 多轮上下文 + 对话内结构化业务卡片（后端结构化字段驱动）**。`POST /api/chat` 响应 `message.cards[]`，每项 `card_type + payload + actions`，前端按类型渲染，**不得从 Markdown 文本解析**；金额/库存/起订量/运费/交期来自工具调用与程序计算；支持卡片内联改数量/预算/供应商；执行过程展示与 `trace` 真实阶段绑定 | 连续 3 轮「采购1000个打包盒」→「对，预算200，周五前到」→「数量改成500」：`session_id` 不变、`draft.qty=500 / budget=200 / deadline` 保留、不新建任务；「换一家」「不要超过180元」同样命中同一 draft；`cards[]` 至少覆盖 5.2 节 14 类中的 P0 相关类型；卡片点击 `POST /api/cards/:id/action` 后重算并返回新卡片；`trace` 与真实工具阶段一一对应 | 卡片 `payload` 内每项业务数字带 `source_ref`（如 `catalog.quote` 的 sku_id）与 `simulated`；规则模式下卡片带「规则演示模式」标识（R3、R4、R5、R7） | `agent.js` 的 `mergeSlots/clear_fields/pending_question`、`understanding.parse` 证据校验、`/api/draft/edit`、`trace` |
| **P0-03** | **阿数 IP 状态机由真实业务事件驱动**（12 状态，映射表见 6.6）。独立状态模块；状态只能由工具阶段、订单/支付状态、异常事件、用户确认触发；不同状态对应不同图片资源或真实轻动画；资源不足时允许用现有 4 张静态 WebP + 清晰文字状态，但**不得伪造已完成的动画素材** | 逐事件验证：发消息→understanding、缺条件→clarification、比价→comparing、联合清单计算→calculating、出方案→proposal_ready、待审核→awaiting_confirmation、发起支付→paying、服务端确认支付→paid、涨价/缺货→warning、接口失败/取消→error、收货完成→completed；**人为制造失败时不得跳 paid**；重放同一支付通知状态不回退；支持关闭动效（R5、R6、R9） | 状态胶囊同步显示当前阶段与数据来源；「支付成功」只在服务端确认后出现（R1、R2） | `web/assets/ashu/` 4 张 WebP、`prototype/ashu.html` 状态实验室（现为手动切换，需改为事件驱动）、`agent.js` 的 `trace` |
| **P0-04** | **多商品联合采购清单**：单 SKU → 多 SKU。流程 识别多商品及规格→读采购记忆→取库存与需求→查多商品供应商→算商品金额/阶梯价/运费→总预算内组合→按供应商拆分实际订单→生成统一采购清单供审核；预算不满足时说明冲突并给「调数量/调预算/换供应商」选项，**不生成虚假报价** | 黑客松开场语 → `GET /api/purchase-tasks/:id` 返回 `items[3]`、`by_supplier` 拆分、`goods_amount/freight/total/over_budget/conflicts`；改第 2 项数量后 `total` 重算且 `purchase_task_id` 不变；预算改 50 元返回 `conflicts` 而非伪造方案；清单可一键进入订单审核页 | 每个商品行带 `sku_id / supplier_id / source_ref / simulated=true`；报价来源显示「演示商品库 · 供应商直供报价」（R4、R7） | `catalog.quote` / `constraints.evaluate` / `catalog.search` / `memory.summary` |
| **P0-05** | **库存盘点与补货计算**：物料字段 商品名称规格/当前库存/单位/日均消耗/安全库存/在途数量及预计到货/最近盘点时间/交货周期/采购包装规格；补货公式考虑未来预计消耗、安全库存、可用库存、预计按时到货在途，再按交期/起订量/整箱规格调整；支持手动盘点、库存增减流水、库存预警、补货建议、收货更新库存、**日均消耗无可靠数据时必须让用户填写或确认估算值，不得 AI 凭空生成** | `GET /api/inventory` 返回带字段的演示台账；`POST /api/inventory/:id/check` 写入盘点 + `stock_ledger` 流水一条；`POST /api/replenish/calc` 返回逐项 `suggest_qty` 与**可展开的计算依据**；`daily_usage` 为空时接口返回 `NEED_USAGE_ESTIMATE` 且不产出补货数量；库存低于安全库存触发预警卡 | 台账每条 `origin=demo / user_input`；补货依据逐项列出来源数值；估算值必须标记「用户确认估算」（R4、R7） | `catalog.js` 的 `moq / units_per_pack / sell_by_pack / lead_time_hours / stock`、`constraints.evaluate` |
| **P0-06** | **常用供应商管理 + 涨价异常**：商户独立供应商档案（名称/联系方式/主营/常购商品/历史采购价/起订量/运费/预计交期/合作状态/备注/历史履约），支持增删改停用、设优先/备用；AI 采购默认先查常用供应商而非每次找最低价；独立报价监测（历史报价/当前报价/涨幅%/阈值/缺货/交期异常/备用比较/用户确认）；异常卡提供 继续原供应商 / 查看备用供应商 / 修改采购数量 / 暂缓采购，**换供应商必须用户授权** | `GET/POST/PATCH /api/suppliers` 与 `/api/suppliers/:id/quotes` 可 CRUD 且按 `merchant_id` 隔离；设置阈值 10% 后导入演示上涨报价（168→198）→ `GET /api/alerts` 命中 `price_increase` 且 `change_pct=17.9` 由记录计算；异常卡 4 个操作各自落到真实状态；未授权调用换供应商返回 403 | 演示涨价数据带 `origin=demo` 与「演示数据」角标；涨幅为程序计算非文案写死；历史报价可下钻到 `source_ref`（R4、R7） | `catalog.SUPPLIERS`（3 家演示供应商）、`memory.summary` 的供应商聚合 |
| **P0-07** | **独立订单审核页（服务端重算金额）**：修复当前候选卡直接 `create+confirm` 跳支付。审核页展示 商品名称规格/采购数量/供应商及收款方/商品金额/运费/总金额/收货信息/预计交期/报价有效期/采购方案来源；商家明确确认后才进入授权支付；**订单金额由服务端重新校验，不信任前端传入价格** | 从候选卡点击只进入 `/order-review?id=...`（或等效页面），**不再直接创建支付单**；传入篡改 `total=0.01` 的确认请求被拒且订单金额保持服务端重算值；报价变更返回 `QUOTE_CHANGED` 并要求重新确认；确认后 `order.status=awaiting_payment` 才生成 `payment_id`；`confirm` 幂等键重复提交返回同一结果 | 审核页显示「报价来源 + 有效期 + 支付模式标识」；模拟支付标识常驻（R2、R7、R8） | `order.createFromDraft/confirm`（已有二次报价与 `QUOTE_CHANGED`）、`payment.create`；需修复 `web/app.js` / `mobile.html` / `miniapp/pages/chat/index.js` 的直跳逻辑 |
| **P0-08** | **支付适配层与模式标识**：统一 `payment_mode` 枚举 `mock_ui / local_signed_simulation / sandbox_page_pay / real_page_pay / agent_pay(unauthorized)`；`bootstrap` 与 `GET /api/payments/:id` 返回 `mode / is_real / is_simulated / label`；前端顶栏、订单审核页、收银台常驻当前模式标识；复核 服务端金额验证、回调验签、商户与订单身份验证、主动查询真实性、防重复支付、回调幂等、超时关单、失败取消处理、支付结果与业务订单关联、密钥仅服务端 | 切换 `PAYMENT_PROVIDER` / `ALIPAY_ENV` 后 `bootstrap.provider` 与页面标识一致；`agent_pay` 未授权时页面显示「未接入 · 待授权」而非「已接通」；重放同一通知 `p.status` 不重复入账；取消订单后再通知 → `refund_needed`；`DEMO_ALLOW_SIMULATE` 未开启时非 mock 模式 `/api/payments/:id/simulate` 返回 403；源码/前端/日志中无真实私钥 | 每种模式对应明确文案；`local_signed_simulation` 全程「模拟网关 · 真实签名 · 非真实交易」；不得把普通网站支付宣传为 Agent Pay（R2、R8） | `payment.js` / `alipay/keys.js` / `client.js` / `gateway.js` / `sign.js` / `index.js settleNotify` |
| **P0-09** | **模拟履约 / 收货 / 防重复入库**：订单详情、供应商发货记录、模拟物流状态（明确标注「模拟履约」）、收货确认、实际收货数量、缺货破损反馈、采购异常记录、采购凭证；收货后更新库存与采购记忆；**禁用 `order.js` 按固定秒数自动推进到 `delivered` 的逻辑**；重复收货不重复入库 | `POST /api/orders/:id/ship` → 状态 `shipped` 且带 `simulated=true`；`POST /api/orders/:id/receive` → `received`、写入 `stock_ledger` 恰好 1 条、`inventory` 增加、`memory.summary()` 反映该单；**第二次 receive 返回 409 且库存不变**；未收货订单不得出现 `delivered/completed`；支付成功后立即查询仍为 `paid`（R1、R4、R6） | 模拟物流节点不带真实承运商/单号；缺货破损如实记录；凭证标注「演示凭证」 | `order.js`（需移除 `STEPS`/`advance` 自动推进）、`memory.summary`、`inventory` 新建 |
| **P0-10** | **经营周报（及主动服务）**：本周/上周采购金额、分类支出、常购物料价格变化、供应商采购金额分布、待收货金额、库存异常数量、周期任务执行情况、实际采购节省金额（**仅在存在有效可比报价及成交依据时计算**）；周报/下周补货建议/供应商异常提醒/预算使用由真实系统数据与任务条件生成，可融入阿数对话流与首页 | `GET /api/reports/weekly?merchant_id=` 返回上述字段，每个数字带 `source_ref` 可下钻到订单；无数据字段返回 `null` 且页面显示「—」；构造两笔可比报价与成交后 `savings` 才出现非空值；周报可从首页动态任务卡/对话卡片直达；刷新页面数据不变化 | 严禁虚构节省比例/商家数/交易额；周报顶部标注统计口径与自然周（Asia/Shanghai）及 `origin`（R4、R5） | `memory.summary`、`order.list`、`inventory`、`alerts`、`tasks.runs` |
| **P0-11** | **演示模式与真实模式隔离**：演示模式含完整示例门店/供应商/库存/历史采购/报价变化/采购任务；真实模式连接已配置服务，未配置/未获批服务显示清晰提示且不自动用模拟结果冒充真实；两模式数据隔离，演示数据不污染真实商户数据 | 以 `merchant.type=demo` 与 `merchant.type=real` 两个账号分别登录：`GET /api/orders` 互不可见；在真实模式下列表无任何 `demo:true` 记录；重置演示库后真实库数据不变；`bootstrap` 返回 `mode`；所有演示记录带 `demo:true` 且界面带「演示」角标；演示全流程（对话→记忆→多商品→库存→涨价→周期→审核→模拟支付→模拟履约→收货更新库存）可重复跑 | 统一 `data_origin: demo/real/user_import/user_input` + `simulated` + `source_ref`；演示交易/物流/报价逐处可见标识（R4、R2） | `scripts/seed-demo.js`（扩展）、`store.js`（分区/集合化） |
| **P0-12** | **基础登录与商户级数据隔离**：用户表/商户表/门店表；登录会话由服务端签发；所有业务接口按 `merchant_id` 过滤；支付授权与订单审核等敏感操作服务端校验身份与角色，**前端隐藏按钮不能替代后端校验**；操作日志可查 | 用 A/B 两商户 token 分别 `GET /api/orders`、`/api/inventory`、`/api/reports/weekly`：结果集无交叉；A 带 B 的 `order_id` 直接访问返回 403/404；未登录访问业务接口返回 401；采购员角色调用支付授权返回 403；敏感动作写入 `operation_logs`；服务重启后会话与数据不丢 | 登录页明示当前运行模式；演示账号带「演示」标识；日志不记录密钥（R8、R9） | `store.js`（新增集合）、`index.js`（新增鉴权中间件与路由）、`env.js` |

### 5.2 P1 · 次优先（需更多轮次）

| 编号 | 需求 | 验收方式（可测） | 数据来源 / 模拟标识 |
|---|---|---|---|
| **P1-01** | Excel / CSV 采购记录导入 → **待审核结果**（识别 商品名称/规格/单位/数量/价格/供应商/日期），支持修改、删除、确认保存；未经用户确认不得写入正式采购记录 | `POST /api/imports`（CSV 解析）返回 `import_batch.status=pending_review` 与逐行 `rows[]`；`POST /api/imports/:id/confirm` 后才写入 `memory`/`quotes`；导入记录带 `origin=user_import` 与批次号 | 每行可追溯 `source_ref=import_batch:row`；确认前不进统计与周报 |
| **P1-02** | 图片上传识别的**配置指引 + 手动录入替代流程**（OCR 本身属 P2） | 上传入口在模型未配置时显示配置指引（缺哪些环境变量/如何开启）并提供「手动录入」表单；未确认的识别结果不写正式记录；不出现假识别结果 | 手动录入标 `origin=user_input`；指引明确「未接入 OCR/多模态」 |
| **P1-03** | 更完整权限角色（老板 / 店长 / 普通采购人员）矩阵，含门店维度 | 三角色逐接口权限矩阵可测；支付授权、供应商停用、数据导入导出按角色校验；服务端 403 而非仅前端隐藏 | 角色变更写 `operation_logs` |
| **P1-04** | 经营月报（在周报口径上扩展到月） | `GET /api/reports/monthly` 字段与周报同源可下钻；无数据显示「—」 | 同 P0-10 |
| **P1-05** | 退款 / 售后申请入口与售后状态 | `POST /api/orders/:id/aftersale` 创建 `aftersale` 记录，订单状态进入售后处理中；演示环境明确「模拟售后，无真实退款」 | 模拟标识常驻，不产生真实资金流 |
| **P1-06** | 周期任务条件化（如「每周一检查库存，预计不足 7 天则备单；预算≤300；涨价超 10% 提醒」） | `POST /api/tasks` 带 `conditions`；`PATCH /api/tasks/:id` 暂停/恢复/改阈值；手动 `run` 时按库存与报价条件判断是否生成待确认订单；**不默认自动扣款**；服务重启后任务与执行记录恢复 | 条件判断依据可下钻，不虚构库存/报价 |
| **P1-07** | 采购记忆手动添加常购商品 / 固定供应商，支持查看、修改、删除 | `POST /api/memory/items` 等 CRUD 落库，且 `memory.summary()` 反映；与 P0-06 供应商档案去重 | 手动项标 `origin=user_input` |
| **P1-08** | 桌面端 `web/index.html` 与小程序 `miniapp/` 代码同步对齐 v1.0 四导航信息架构与结构化卡片 | 桌面端导航与 `/mobile.html` 口径一致、无空白页；小程序 AXML/ACSS 结构与 `app.json` 页面注册完整、接口契约与服务端一致（**代码级对齐，不做真机验证**） | 两端均展示运行模式与模拟标识 |

### 5.3 P2 / 外部依赖 · **未实现 · 待授权**（禁止写成已实现，禁止伪造）

| 编号 | 事项 | 状态 | 缺失条件 | 允许做的事 |
|---|---|---|---|---|
| **P2-01** | 支付宝官方智能体支付 **Agent Pay** 真实接口联调 | **未接入 / 待授权** | 官方文档最新准入、应用形态、商户签约、接口权限、联调环境 | 仅实现适配层占位 + 输出缺失资质/配置/权限清单；**不得把普通电脑网站支付宣传为已接入 Agent Pay** |
| **P2-02** | 1688 官方开放平台实时商品/报价数据 | **未接入** | 官方接口能力与授权、使用规则 | 保留可运行的**演示商品库**与独立供应商数据适配接口；明确展示「演示商品库」来源；**不得伪造 1688 实时查询结果**，不得把第三方链接冒充正式采购渠道 |
| **P2-03** | OCR / 多模态识别 与 真实大模型 API | **未配置** | `AI_BASE_URL / AI_MODEL / AI_API_KEY`、兼容接口、费用与授权 | 规则演示模式 + 配置指引 + 手动录入替代；`understanding.js` 的 `model` 分支代码可保留但**未配置时必须显示「规则演示模式」，不得假装调用真实大模型** |
| **P2-04** | 真实物流接口 | **未接入** | 承运商接口与授权 | 使用明确标注的**模拟物流 / 人工维护状态**；不展示虚构真实物流信息、承运商与运单号 |
| **P2-05** | 支付宝小程序真机联调 | **未验证** | 支付宝开发者工具、真机、web-view 业务域名配置、小程序 AppID | 同步小程序代码与接口契约（P1-08）；**不得宣称真机已跑通** |
| **P2-06** | 支付宝沙箱 / 生产电脑网站支付真实签约 | **待授权** | 商户资质、`ALIPAY_APP_ID/PRIVATE_KEY/PUBLIC_KEY`、`PUBLIC_BASE_URL` 公网 HTTPS、签约产品 | `alipay/keys.js` 的 `sandbox/real` 分支代码已存在但**未验证不得宣称已接通**；默认运行 `local_signed_simulation` |
| **P2-07** | 任何真实资金交易 | **禁止** | 用户明确授权 + 全部资质 | 一律不发生；模拟交易全程标识（R2、R8） |

### 5.4 数据模型增量（供架构师一次性建集合，沿用 JSON 文件持久化）

| 集合 | 关键字段（最少） | 关联 P0 |
|---|---|---|
| `users` / `merchants` / `stores` | `id, merchant_id, role(owner/manager/buyer), name, mode(demo/real), store_id, prefs` | P0-11、P0-12、P1-03 |
| `products` | 由 `catalog.PRODUCTS` 演示数据映射，`id, category, spec, supplier_id, price_per_unit, moq, units_per_pack, sell_by_pack, freight, lead_time_hours, stock, data_origin` | P0-04、P0-05 |
| `suppliers`（商户级档案）/ `quotes`（历史报价） | 档案字段按任务书 7.2；`quotes: supplier_id, sku_id, price, freight, moq, lead_time, valid_until, recorded_at, source_ref, simulated` | P0-06 |
| `inventory` / `stock_ledger` | 台账字段按任务书 7.6；流水 `at, type(check/receive/adjust), qty_delta, ref_order_id, ref_receive_id, unique_key` | P0-05、P0-09 |
| `purchase_tasks` / `purchase_task_items` | `id, merchant_id, status, budget, total, over_budget, conflicts, items[], by_supplier[], origin` | P0-04 |
| `orders` / `order_items` | 在现有订单上扩展多商品 `items[]`、履约/收货/售后状态、`review` 确认记录、`quote_valid_until`、`plan_source` | P0-07、P0-09 |
| `payments` | 增加 `payment_mode, is_real, is_simulated, label, notify_raw, idempotency` | P0-08 |
| `fulfillments` / `receipts` | `order_id, ship_at, simulated, received_at, received_qty, shortage_damage, receive_unique_key` | P0-09 |
| `alerts` / `reports` | 异常告警与周/月报快照，每项数字带 `source_ref` | P0-06、P0-10 |
| `agent_memory` / `conversations` / `notifications` / `operation_logs` | 记忆可编辑、会话消息含 `cards[]`、通知由事件生成、敏感操作留痕 | P0-02、P0-10、P0-12 |
| `import_batches` | `status(pending_review/confirmed), rows[], source_ref` | P1-01 |

> 迁移：提供 `scripts/migrate-v06.js`，把 v0.6.0 的单租户 `db.json` 归入默认演示商户（`merchant.type=demo`），保留原 `sessions/orders/payments/tasks/prefs/memory_hidden` 全部数据，不丢单；迁移前备份。

### 5.5 建议接口契约增量（验收锚点，命名可由架构师调整）

| 方法 / 路径 | 用途 | 关联 |
|---|---|---|
| `POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/me` | 基础登录与当前身份/模式 | P0-12 |
| `POST /api/chat`（扩展 `message.cards[]`、`agent_state`、`trace`）、`GET /api/session/:id` | 结构化卡片、阿数状态、多轮上下文 | P0-02、P0-03 |
| `POST /api/cards/:id/action` | 卡片内联编辑与操作（改数量/预算/换供应商/确认） | P0-02、P0-04 |
| `GET/POST /api/purchase-tasks`、`GET /api/purchase-tasks/:id`、`POST /api/purchase-tasks/:id/recalc` | 多商品联合清单 | P0-04 |
| `GET /api/inventory`、`POST /api/inventory/:id/check`、`POST /api/replenish/calc` | 盘点与补货 | P0-05 |
| `GET/POST/PATCH /api/suppliers`、`GET /api/suppliers/:id/quotes`、`GET /api/alerts` | 供应商档案与涨价异常 | P0-06 |
| `POST /api/orders/:id/review`、`POST /api/orders/:id/confirm`（保留） | 独立审核 + 服务端重算 | P0-07 |
| `GET /api/bootstrap`（扩展 `payment_mode`）、`GET /api/payments/:id` | 模式标识 | P0-08 |
| `POST /api/orders/:id/ship`、`POST /api/orders/:id/receive` | 模拟履约与收货（幂等） | P0-09 |
| `GET /api/reports/weekly`（`GET /api/reports/monthly` 为 P1） | 经营周报 | P0-10 |
| `POST /api/demo/reset`、`GET /api/mode` | 演示库重置与模式查询 | P0-11 |
| 所有业务接口 | 强制 `merchant_id` 过滤 + 身份/角色校验 | P0-12 |

### 5.6 演示数据来源与模拟标识规则（每条 P0 均须满足）

| 规则 | 内容 |
|---|---|
| **三字段** | 每条业务记录带 `data_origin`（`demo` / `real` / `user_import` / `user_input`）、`simulated`（bool）、`source_ref`（可下钻来源：`catalog.sku_id` / `seed 批次` / `import_batch:row` / `order.id` / 接口名） |
| **可见标识** | 演示数据「演示」角标；模拟支付「模拟支付宝网关 · 非真实交易」；模拟履约「模拟履约」；规则模式「规则演示模式（未接入大模型）」；未授权能力「未接入 · 待授权」 |
| **可下钻** | 首页动态卡、周报、异常卡、比价卡、订单审核页的每个金额/库存/报价/涨幅都能点到来源记录 |
| **不编造** | 无数据 →「—」；节省金额仅在有有效可比报价与成交依据时计算；不虚构商家数、交易额、物流信息、模型调用与工具结果 |
| **隔离** | `demo` 与 `real` 分区；演示库重置不影响真实库；未配置服务不得自动用模拟结果冒充真实结果 |

---

## 6. UI 设计稿（文字版信息架构）

> 视觉沿用 `docs/交互设计-阿数陪伴版-20261206.md` 与 `docs/design-tokens.json`：浅蓝/白/深蓝文字、轻渐变背景、圆角卡片、统一间距与圆角、减少装饰；品牌蓝 `#447AC8`、深蓝 `#2F5EA8`、领带黄 `#F2B23A`、页底 `#EDF4FF`；阿数沿用现有蓝色蚂蚁/蓝西装/黄领带形象，不照搬支付宝 Logo 与阿宝/阿福人物形象。

### 6.1 信息架构（移动端优先）

```
底部四导航（常驻，66px，四屏切换不消失）
├─ 1 阿数（默认首页）
│   ├─ 首页：顶栏(历史对话 / 当前门店切换 / 消息通知 / 新建对话) → 阿数 IP + 动态问候 → 动态任务卡 → 无待办时的 4 条话头 → 底部固定输入框
│   └─ 对话：消息流(文字气泡 + 14 类结构化业务卡片) → 执行过程阶段条 → 底部固定输入框
├─ 2 采购
│   ├─ 采购清单（多商品联合清单 / 待审核）
│   ├─ 订单（待确认 / 待支付 / 已支付 / 在途 / 待收货 / 已完成 / 异常 / 历史，可筛选）
│   │   └─ 订单详情 → 独立订单审核页 → 支付状态 → 履约/收货
│   ├─ 常用供应商（列表 → 档案详情 / 历史报价 / 涨价异常）
│   └─ 周期采购任务（启用 / 暂停 / 恢复 / 执行记录）
├─ 3 经营
│   ├─ 门店物料库存（列表 → 盘点 / 增减流水）
│   ├─ 补货预测（建议卡 + 计算依据展开）
│   ├─ 采购支出分析 / 商品价格趋势
│   ├─ 采购异常分析
│   └─ 经营周报（月报 P1）
└─ 4 我的
    ├─ 商家资料 / 门店管理 / 收货信息
    ├─ 采购偏好 / 预算与采购规则 / Agent 记忆管理
    ├─ 通知设置 / 账号与权限 / 支付设置（含当前模式说明）
    ├─ 数据导入与导出（P1）
    └─ 隐私与安全 / 运行模式与版本
```

### 6.2 四导航每屏元素层级

| 屏 | 第 1 层（标题区） | 第 2 层（主体，自上而下） | 第 3 层（操作） | 真实数据来源 |
|---|---|---|---|---|
| **阿数·首页** | 历史对话入口 / 当前门店名+切换 / 消息通知 / 新建对话 | ① 阿数 IP + 自然问候（随真实任务数变化）② **动态采购任务卡**（见 6.3）③ 无待办时 4 条话头 ④ 供应商横滑（可选） | 底部固定输入框 + 快捷操作 | `/api/orders` `/api/tasks` `/api/inventory` `/api/alerts` `/api/reports/weekly` `/api/market` |
| **阿数·对话** | 返回 / 阿数头像+状态环 / 会话标题 / 状态胶囊 | 消息流：用户文字右对齐；阿数气泡左对齐，**结构化业务卡片全宽**；执行过程阶段条（真实 trace） | 底部固定输入框（文字 / 图片 / 文件 / 历史订单或商品选择；语音仅环境支持时出现） | `POST /api/chat` 的 `message.cards[]` + `trace` + `agent_state` |
| **采购** | 标题 + 状态筛选 + 刷新 | 采购清单卡 → 订单分组列表 → 常用供应商 → 周期任务 | 一键复购 / 去审核 / 去支付 / 收货确认 / 询价 | `/api/purchase-tasks` `/api/orders` `/api/suppliers` `/api/tasks` |
| **经营** | 标题 + 时间范围（本周/本月） | 关键指标条（本周采购额 / 待收货金额 / 库存异常数 / 周期任务执行）→ 库存台账 → 补货建议 → 支出分析/价格趋势 → 异常 → 周报入口 | 盘点 / 确认补货 / 查看计算依据 / 下钻来源 | `/api/inventory` `/api/replenish/calc` `/api/reports/weekly` `/api/alerts` |
| **我的** | 店铺信息 + 运行模式徽标 | 统计条（累计采购 / 合作供应商 / 记忆商品）→ 分组设置列表 → 关于与版本 | 各设置项均有真实读写；支付宝/模型/物流未配置处显示「未接入 · 待授权」+ 配置指引 | `/api/auth/me` `/api/memory` `/api/bootstrap` `/api/tasks` |

> 全局：加载骨架、空状态（带主行动按钮）、失败（保留输入 + 重试）、异常（明确文案）、成功（可验证的状态变化）；页面切换与历史返回正常；无无效按钮、无空白页、无明显控制台错误。

### 6.3 阿数首页动态任务卡（数据必须来自真实系统记录或明确标注演示数据）

| 卡类型 | 触发条件（真实） | 卡片文案示例 | 主行动 | 来源字段 |
|---|---|---|---|---|
| 补货预警 | `inventory` 低于安全库存 / 预计可用天数不足 | 「打包盒预计 2 天后用完，已准备补货方案」 | 查看补货建议 | `inventory` + `replenish/calc` 结果 |
| 涨价异常 | `alerts` 命中 `price_increase` 且超过阈值 | 「常用供应商报价上涨 17.9%，是否查看替代方案？」 | 查看原/备用比较 | `quotes` + `alerts`（涨幅程序计算） |
| 待收货 | 存在 `paid/shipped` 未收货订单 | 「一笔采购订单等待收货确认」 | 去收货 | `orders.status` |
| 支出异动 | 本周采购额较上周变化超过阈值 | 「本周采购支出比上周增加 12%，查看原因」 | 打开周报并下钻 | `reports/weekly` |
| 无待办 | 上述均为空 | 4 条话头：按上次规格补货 / 检查下周物料 / 比较打包盒供应商 / 整理本周支出 | 预填进对话 | 空态真实计数，不造假 |

每张卡：标题 / 数据值 / 「演示」或来源角标 / 主按钮 / 次按钮；点击必须跳转到有真实数据的页面，不得 Toast 了事（R5）。

### 6.4 底部固定输入框与键盘避让

- 输入框 `position:sticky/fixed` 常驻底部，四屏切换、卡片展开、浮层打开时不被遮挡；包含 文字输入、图片上传、文件上传、历史订单/商品选择；语音入口**仅在运行环境支持时渲染**，不支持时不展示无效入口。
- 移动端键盘弹起：使用 `visualViewport` 高度变化调整容器，保证 输入框、发送按钮、最后一条消息与当前业务卡片可见；`viewport-fit=cover` + `env(safe-area-inset-bottom)`；输入态保留草稿，失焦不丢文本。
- 输入区上方合规行：「内容由 AI 生成 / 规则演示模式，报价与库存以下单页为准」；未配置模型时明确写「规则演示模式（未接入大模型）」（R3）。
- 支持「减少动态」时关闭所有位移与循环动效（R9）。

### 6.5 对话内 14 类业务卡片：字段与操作

> 全部由 `message.cards[]` 的 `card_type + payload + actions` 驱动，字段来自后端结构化数据与程序计算（R7）；`—` 表示无数据显示，不编造。

| # | 卡片 `card_type` | 关键字段（payload） | 支持操作（actions） |
|---|---|---|---|
| 1 | 采购需求确认卡 `purchase_requirement` | 商品名/规格/数量/单位/预算/截止时间/收货/供应商偏好/缺项 `missing[]` | 逐项内联编辑、补缺项、确认需求、清空重来 |
| 2 | 商品推荐卡 `product_recommend` | sku_id、名称、规格、供应商、单价、起订量、库存、交期、含运费总价、推荐理由 `reasons[]` | 选它、看详情、换一个 |
| 3 | 多供应商比价卡 `supplier_compare` | 每家：规格/数量/单价/阶梯价/最小起订量/运费/**含运费总价**/当前可供量/预计交期/资质/历史履约/选择依据；标注「最低价≠最优」 | 选供应商、展开明细、按条件重排 |
| 4 | 历史采购记忆卡 `purchase_memory` | 上次商品/规格/供应商/成交单价/数量/日期/订单号 `source_ref` | 按上次规格复购、修改、删除该条记忆 |
| 5 | 库存预警卡 `inventory_warning` | 物料/当前库存/安全库存/可用天数/在途数量及预计到货/最近盘点时间 | 去盘点、生成补货建议、忽略 |
| 6 | 补货建议卡 `replenish_suggest` | 逐项 建议采购量 / 计算依据（未来消耗、安全库存、可用库存、在途、交期、起订量、整箱）/ 日均消耗来源（用户确认或实测） | 改数量、加入采购清单、展开依据、填写日均消耗估算 |
| 7 | 供应商涨价提醒卡 `price_alert` | 供应商/商品/原价/现价/涨幅%/阈值/历史报价 `source_ref`/备用供应商比较 | 继续原供应商 / 查看备用供应商 / 修改采购数量 / 暂缓采购（换供应商需授权） |
| 8 | 多商品采购清单卡 `purchase_list` | `items[]`（商品/规格/数量/单价/货款/运费/供应商/来源）、`by_supplier[]`、商品金额/运费/总额/预算/差额/`conflicts[]`、方案来源 | 改任一项数量、改预算、换供应商、按供应商拆单、**去审核**、导出清单 |
| 9 | 周期任务设置卡 `recurring_task` | 执行时间/商品规格/触发条件/数量/预算上限/常用供应商/涨价阈值/启用暂停/下次执行/历史执行 | 确认生效、暂停、恢复、改阈值、立即执行（仅生成待确认方案） |
| 10 | 订单确认卡 `order_review` | 商品名称规格/数量/供应商及收款方/商品金额/运费/总金额/收货信息/预计交期/**报价有效期**/采购方案来源/`payment_mode` | **明确确认后**进入支付、修改收货、取消、返回改清单 |
| 11 | 支付状态卡 `payment_status` | 订单号/金额/`payment_mode`/`is_real`/`is_simulated`/支付状态/交易号/时间/失败或取消原因 | 去支付、取消支付、主动查询对账、查看凭证 |
| 12 | 物流与收货状态卡 `fulfillment` | 订单号/发货时间/模拟物流节点/状态/实际收货数量/缺货破损反馈/`simulated` | **确认收货**、登记异常、查看凭证（重复收货被拒并提示） |
| 13 | 采购支出分析卡 `expense_analysis` | 本周/上周采购额/分类支出/供应商分布/待收货金额/价格变化/节省金额（有依据时）/`source_ref[]` | 切时间范围、下钻到订单、生成周报 |
| 14 | 异常处理卡 `exception` | 类型（预算不足/库存数据缺失/报价失效/支付取消/支付失败/缺货/交期异常）/原因/影响/可执行选项 | 调数量、调预算、换供应商、重试、填写缺失数据、暂缓 |

**通用**：每张卡带 `data_origin` / `simulated` / `source_ref` 角标；金额、库存、报价、交期不取自模型文本；卡片操作一律走真实接口并触发重算与状态更新。

### 6.6 阿数 12 状态与业务事件映射表

| 状态 | 触发条件（真实业务事件） | IP 表现（资源不足时用静态图 + 文字状态） | 禁止行为 |
|---|---|---|---|
| 待机 `idle` | 会话空闲、无进行中任务；或上一任务结束 | 现有 `ashu-board` 微笑/呼吸，文字「在等你说话」 | — |
| 理解中 `understanding` | `POST /api/chat` 已受理，`parse_intent` 阶段（`trace`） | `ashu-board` 思考/托腮，「我在理一下」 | 不得用固定延时跳到成功 |
| 需要补充 `clarification` | `draft.understanding_blocked=true` 或 `missing.length>0` | 疑惑表情 + 缺项问题与选项 | 不得自动补全未确认条件 |
| 比价中 `comparing` | `search_catalog` / `compare_price` / 供应商报价查询执行中 | `ashu-desk` 手持放大镜，「在比几家」 | 不得伪造查询进度或结果 |
| 计算中 `calculating` | 多商品组合优化 / 补货数量 / 含运费总价重算 | `ashu-desk` 查看清单，「在算数量与含运费总价」 | 不得由 AI 直接给金额 |
| 出方案 `proposal_ready` | 采购方案/联合清单生成完成（`candidates.available` 或 `purchase_task` 就绪） | `ashu-ok` 手持清单、开心，「方案好了」 | 方案金额必须有 `source_ref` |
| 等待确认 `awaiting_confirmation` | 订单 `awaiting_confirm` / 联合清单待商家审核 / 周期任务待确认 | `ashu-ok` 手持订单卡，「等你审核」 | 不得自动确认或自动扣款 |
| 支付中 `paying` | 已发起支付、`payment.status=pending` | 处理中，「去确认一下支付」 | 不得提前显示成功 |
| 支付成功 `paid` | **仅**服务端确认支付成功（异步通知验签 / 主动查询确认 / 模拟结算成功） | `ashu-ok` 绿色对勾，「付好了」 | **支付成功 ≠ 已收货**；不得由前端回调或定时器置位 |
| 异常 `warning` | 涨价超阈值 / 缺货 / 库存低于安全库存 / 预算冲突 / 交期异常 | 提醒与警示，「有个地方要你看一下」+ 异常卡 | 不得隐藏异常继续成功 |
| 失败 `error` | 查询/订单/支付执行失败、用户拒绝支付、取消订单、`AI_UNAVAILABLE` | 困惑 + 错误提示，旁附**重试按钮** | 不得静默成功；取消支付不得显示 paid |
| 已完成 `completed` | **收货确认完成**且库存与采购记忆已更新 | 开心/庆祝（一次，不循环） | 不得在 `paid` 时置 completed |

状态机约束：状态写入后端 `agent_state`，随 `/api/chat`、`GET /api/session/:id` 返回；同一事件幂等；支持「减少动态」；资源映射允许 `board/desk/ok/avatar` 四张静态 WebP 复用多状态并配清晰文字，**不得伪造已完成的动画素材**（R5、R6、R9）。

---

## 7. 待确认问题（已用合理默认值填死，不向用户追问）

| # | 问题 | 默认值（下游直接按此实现） | 理由 |
|---|---|---|---|
| Q1 | 持久化数据库是否换成 MySQL/PG？ | **不换**。沿用零依赖 JSON 文件存储，按 `merchant_id` 分区 + 集合化；提供 `scripts/migrate-v06.js` 迁移 | 任务书要求「不要从零重建」「适合当前交付」；零依赖是现有硬约束 |
| Q2 | 演示门店与示例数据？ | 一家独立轻餐饮门店「老陈快餐 · 中山石岐店」，沿用 `prefs.address/contact`；沿用 `catalog` 3 供应商 / 9 SKU 与 `seed-demo` 2 笔历史订单 + 1 周期任务，另**补齐**三项物料库存、历史报价、涨价记录；全部 `demo:true` | 与现有数据一致，评委开箱即用 |
| Q3 | 默认支付模式？ | `local_signed_simulation`（`PAYMENT_PROVIDER=alipay` + `ALIPAY_ENV=local`，模拟网关 + 真实 RSA2 签名）；`agent_pay` 恒为 `unauthorized` | 现有实测运行态；无需商户资质即可端到端演示 |
| Q4 | 默认理解引擎？ | `AI_MODE=rules` → 显示「规则演示模式（未接入大模型）」 | 实测 `configured=false`；R3 |
| Q5 | 登录与账号？ | 内置演示账号 3 个（老板/店长/采购员），本地校验 + 服务端签发会话；不接第三方 OAuth | P0 只要求基础登录与隔离，避免外部依赖 |
| Q6 | 权限矩阵范围？ | P0 先做 `merchant_id` 隔离 + 「支付授权 / 订单审核 / 供应商停用」需老板或店长；三角色完整矩阵放 P1-03 | 与 P0/P1 分级一致 |
| Q7 | 数据来源字段口径？ | 统一 `data_origin` / `simulated` / `source_ref` 三字段（见 5.6） | 全站可追溯，便于 QA 核验 |
| Q8 | 周报时间口径？ | Asia/Shanghai 自然周（周一至周日）；节省金额仅在有有效可比报价与成交依据时计算 | 与 `understanding.js` 的时区口径一致 |
| Q9 | 异常演示场景？ | 预置并可重复触发 5 类：预算不足、库存数据缺失、报价失效、支付取消、支付失败 | 任务书第十四章明确要求 |
| Q10 | 履约推进方式？ | **移除** `order.js` 按固定秒数自动推进 `STEPS` 到 `delivered`，改为 `ship` / `receive` 显式事件 | 任务书禁止固定延时自动切状态（R6、R1） |
| Q11 | 小程序端？ | P1-08 同步代码与接口契约；真机联调列 P2-05，不宣称已跑通 | 本机无支付宝开发者工具 |
| Q12 | 桌面端？ | 保留 `web/index.html` 全部既有能力不回退，P1-08 对齐四导航口径；P0 主验收以 `/mobile.html` 为准 | 任务书「移动端优先、桌面端适配」 |
| Q13 | 阿数动画素材？ | 允许用现有 4 张静态 WebP + 姿态切换 + 轻 CSS 微动 + 清晰文字状态；不得伪造新动画资源 | 任务书允许「资源不存在时先用原有静态图及文字状态」 |
| Q14 | 语音输入？ | 仅当运行环境明确支持时渲染入口，默认不展示 | 任务书「不支持时不要展示无效入口」 |

---

## 8. 交付给架构师的验收总表（对应任务书第十五章，P0 部分）

| 类别 | 必须可实测的项 |
|---|---|
| 功能 | 首页正常 / 双端布局 / 四导航可用 / 多轮改需求 / 真实工具调用与 trace / 商品供应商 CRUD / 多商品清单 / 比价金额正确 / 涨价提醒触发 / 周期任务创建暂停恢复 / 阿数状态与阶段同步 / 订单审核确认 / 按当前模式完成支付 / 支付失败与取消状态正确 / 收货更新库存 / 重复收货不重复入库 / 刷新与重启数据不丢 / 不同商户数据隔离 / 无无效按钮与空白页 |
| 交互 | 阿数为主入口 / 首页可直接处理待办 / 对话内结构化卡片 / 数量预算供应商可直接改 / 输入框不被键盘遮挡 / 加载空态失败异常完整 / 页面切换与返回正常 / **支付前独立审核页** / 模拟与真实状态明确区分 |
| 红线 | R1 支付成功≠已收货；R2 模拟支付不冒充真实交易；R3 未配置模型显示规则演示模式；R4 数据可追溯+模拟标识；R5 无伪造；R6 无固定延时；R7 服务端确定性；R8 密钥安全；R9 无障碍 |

---

*本 PRD 为增量文档：v0.6.0 已具备且未在本文列为增量的能力（供应链资料页、商家浏览询价、RSA2 签名网关、通知验签与主动查询、周期任务幂等、采购记忆派生、桌面工作台）一律保留、不得回退。*
