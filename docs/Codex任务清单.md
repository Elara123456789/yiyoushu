# 蚁有数 v1.0 · 可直接发送给 Codex 的任务指令清单

- 生成时间：2026-12-07 15:09
- 用法：下面每个 ```text``` 代码块都是**自包含指令**，整块复制发送给 Codex 即可，不需要附带本对话上下文。
- **按 CX-00 → CX-07 顺序逐个派发**，不要并行处理同一批文件（写冲突风险高）。
- 项目根统一为 `/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project`。
- 每个任务完成后要求 Codex 回报：改了哪些文件、跑了哪些命令与真实输出、未通过项与原因。

## 任务总表

| 编号 | 优先级 | 目标 | 主要路径 | 一句话验收 |
|---|---|---|---|---|
| CX-00 | **P0 最高** | IP 名称统一订正为「阿数」 | 全仓中文文案 | `grep 旧名` 内容命中 0，UI 显示「阿数」 |
| CX-01 | P0 | 完成 T05：独立审核页 + 必修 A + 支付模式 | `web/order-review.*`、`server/order.js`、`web/app.js`、`web/mobile.html`、`miniapp/` | `docs/任务列表-v1.0.md §6` 判据 1–10 全过 |
| CX-02 | P0 | 完成 T06：履约 / 收货 / 防重复入库 | `server/fulfillment.js`、`receipts.js`、`memory.js`、`agent-state.js` | §7 判据 1–6 全过，第二次收货 409 且库存不变 |
| CX-03 | P0 | 完成 T07：移动端四导航主演示面 | `web/mobile.html|js|css`、`cards.js`、`ashu-state.js` | §8 判据 1–7 全过，四 tab 实点无空白页 |
| CX-04 | P0 | 完成 T08：周报 / 重置 / 小程序 IA / 验收脚本 | `server/reports.js`、`demo.js`、`scripts/verify-v1.js`、`miniapp/app.json` | §9 判据 1–10 全过，`verify:v1` 全 PASS |
| CX-05 | P0 | 补齐 5 份交付文档与 README 三清单 | `docs/*`、`README.md` | 5 份文档齐全，P1/P2 全标「未实现 · 待授权」 |
| CX-06 | P1 | QA 独立验收 + 测试报告 + 关键页面截图 | `docs/测试报告-v1.0.md`、`docs/screenshots/` | 全量回归全绿 + 15 步链路 + 5 类异常 |
| CX-07 | P1 | 全量一致性审查 + Git 二次提交 | 全仓 | `IS_PASS: YES`，三个仓库有新提交 |

依赖：CX-00 必须最先做；CX-01→02→03→04 严格顺序；CX-05 可与 04 合并；CX-06 需 01–05 完成；CX-07 最后。

---

## CX-00 · P0 最高 · IP 名称统一订正为「阿数」

```text
【任务】蚁有数 v1.0 · IP 名称全仓订正
项目根：/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project

背景：用户 2026-12-07 14:41 紧急重申，AI Agent / IP 的名字是「阿数」。此前任务书、PRD、架构、任务列表、v0.6 代码与所有 UI 文案中的 IP 用字均为笔误，现全仓统一订正。

目标：把全仓所有中文显示文案统一改为「阿数」。
涉及路径（内容替换，不是改文件名）：
- web/ 下所有 HTML/JS/CSS 的中文文案、注释、Toast、状态标签、按钮文字
- server/ 下接口返回的中文文案与代码注释
- miniapp/ 下 axml/js/acss/json 的中文文案
- docs/ 下 PRD-v1.0-增量.md、架构设计-v1.0.md、任务列表-v1.0.md、system_design.md、sequence-diagram.mermaid、class-diagram.mermaid、实现进度-v1.0.md、工程状态与交接-v1.0.md、Codex任务清单.md 之外的历史说明文档
- README.md、env.example 注释、scripts/ 与 test/ 里的中文字符串
- 产品主张同步改为「经营有数，采购有阿数」
- 术语统一：阿数首页 / 阿数 IP 状态系统 / 阿数说 / 阿数陪伴版 / 阿数状态（一律使用订正后的名称）

必须保留（不要改）：
- 内部标识符与资源路径 `ashu`：web/assets/ashu/*、web/prototype/ashu.html|js|css、JS 变量名 ashuState、ASSET_MAP 的 key、路由 /prototype/ashu.html。理由：a-shu 拼音对两字都适用，改路径会破坏 v0.6 已跑通的引用。
- 历史交互设计文档（文件名沿用原始用字，保留不改），只订正文件内的中文显示文案。
- docs/产品任务书-v1.0.md 是用户原始需求存档：保留原文字样，仅在文件顶部加一行订正说明「订正（用户 2026-12-07 14:41）：IP 名称以『阿数』为准，本存档保留原始用字，仅为历史留痕，所有实现与文案一律使用『阿数』。」（若已有该行则不重复添加）。

验收标准：
1. 交付范围（业务代码、UI、README、历史设计文档、docs 交付文档）内 IP 显示名一律为「阿数」；`grep -rl "阿数" .` 命中文件数 > 0；旧名笔误无残留。统计时排除 gitignored 的 work/ 临时验证副本与 git/ 解压残留；历史交互设计文档文件名沿用原始用字、不计入内容命中。
2. 启动服务后网页端与手机端首屏、阿数状态标签、问候语显示「阿数」。
3. npm test、npm run verify:flows 仍通过（替换不得破坏功能）。
4. 在 docs/实现进度-v1.0.md 追加一条「命名订正」记录：时间、范围、保留项、执行替换的命令与命中文件数。

红线：不得改动任何业务数字、接口字段、文件路径或逻辑；不得把 P2 外部依赖写成已实现。
完成后回报：替换命令与命中文件数、两条 grep 结果、受影响文件清单、回归命令真实输出、未完成项。
```

---

## CX-01 · P0 · 完成 T05（独立订单审核页 + 必修 A + 支付模式）

```text
【任务】蚁有数 v1.0 · 完成批次 T05
项目根：/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project
前置阅读：docs/任务列表-v1.0.md §6（158–196 行，含 10 条判据）、docs/架构设计-v1.0.md §6.3（审核页八步契约）、docs/工程状态与交接-v1.0.md §6.3 红线。
当前状态：server/payment-mode.js 与 server/payment.js 已部分落盘；web/order-review.* 尚不存在；三处候选卡直跳支付未修；review_token 未实现。

目标：任何支付前必须经过独立订单审核页，金额由服务端重算；全站统一 payment_mode 标识；修复三处候选卡直跳。

涉及路径：
- 新建 web/order-review.html|js|css（响应式，12 项必备元素：规格/数量/收款方/货款/运费/总额只读/收货/交期/报价有效期/方案来源 source_ref/payment_mode 角标/规则演示模式标识/确认并进入支付/返回改清单/取消）
- server/order.js：实现 review(orderId, clientTotal, ctx) 八步重算 + review_token（total_hash 绑定重算金额与 items 摘要、15 分钟有效）；confirm 前置无 token→409 REVIEW_REQUIRED / 过期→QUOTE_EXPIRED / total_hash 不符→QUOTE_CHANGED，二次重算；只有 payment.create() 成功后才写 payment_id；emit payment_initiated；写 operation_logs
- server/index.js：注册 POST /api/orders/:id/review；bootstrap.provider 扩展 payment_mode{} + agent_pay + ai_mode_label；GET /api/payments/:id 带 payment_mode；settleNotify 成功后按 order.session_id 写 agent_state=paid 并 saveNow()，验签顺序不变、取消后通知仍 refund_needed
- server/alipay/keys.js：info() 加 payment_mode_hint，不动签名逻辑
- 必修 A 三处：web/app.js:566-580 与 web/secondary-pages.js:94-100、web/mobile.html:369-374、miniapp/pages/chat/index.js:106-131 与 miniapp/pages/order-detail/index.js:54-72 —— 全部改为「只 POST /api/orders 创建 → 跳 /order-review.html?order_id=」，删除 confirm 与 pay_url 直跳链
- 新建 miniapp/pages/order-review/index.{js,axml,acss,json}，miniapp/app.json 注册该页
- web/app.js 的 api() 加 Authorization header（localStorage token，无 token 由 compat 兜底）
- 同步更新 test/constraints.test.js、scripts/verify-flows.js、scripts/verify-miniapp.js 走 review→confirm 新链路（不要为旧脚本留 confirm 后门）

验收标准（逐条实测，详见任务列表 §6 判据 1–10；至少必须全过以下关键项）：
1. 三处候选卡点击只产生一笔 awaiting_confirm 订单、payment_id=null、未打开收银台；grep 三处无 '/confirm' 与 pay_url 直跳。
2. review {client_total:0.01} → 409 AMOUNT_TAMPERED，订单 total 仍为服务端重算值。
3. 无 token confirm → REVIEW_REQUIRED；过期 → QUOTE_EXPIRED；改价后旧 token → QUOTE_CHANGED。
4. review→confirm 后 status=awaiting_payment 且此刻才出现 payment_id；同一幂等键重复返回 replayed:true 且不生成第二笔 payment。
5. bootstrap.provider.payment_mode、GET /api/payments/:id、审核页角标三者一致；agent_pay 恒 unauthorized；全站 grep 无「已接入 Agent Pay」。
6. 重放同一 notify 两次只入账一次；取消后通知 refund_needed；DEMO_ALLOW_SIMULATE=0 且非 mock 时 /simulate→403。
7. npm test / verify:flows / verify:miniapp / verify:v1 / verify:payment 全绿。

红线：IP 名为「阿数」（内部 ashu 标识符不变）；响应保持裸对象不包装；旧 /api/* 零删除零字段删减；web/index.html 原有 15 link/9 script 一个不少；支付成功≠已收货；模拟支付不得冒充真实交易；零依赖；不改 backup/ 与桌面 zip。
完成后回报：每条判据的真实命令与输出、新增/修改文件清单、回归结果、未完成项。
```

---

## CX-02 · P0 · 完成 T06（履约 / 收货 / 防重复入库）

```text
【任务】蚁有数 v1.0 · 完成批次 T06
项目根：/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project
前置阅读：docs/任务列表-v1.0.md §7（199–225 行，6 条判据）、docs/架构设计-v1.0.md §6.2 阿数状态事件表。
前置条件：CX-01 已完成且 review→confirm 链路可用。

目标：paid 之后必须由显式 ship/receive 事件推进；收货恰好写 1 条库存流水并更新库存与采购记忆；完成后才置 completed。

涉及路径：
- 新建 server/fulfillment.js：ship 仅允许 paid，写 fulfillments{simulated:true,nodes:[{at,text:'商家已确认发货（模拟履约）'}]}，节点不得含承运商/运单号；receive 仅允许 shipped，以 receive_unique_key='rcv:'+orderId 查 receipts，已存在→409 DUPLICATE_RECEIVE，否则事务内 receipts 1 条 + stock_ledger 恰好 1 条 unique_key='ledger:rcv:'+orderId（写入前二次查重）+ inventory.on_hand += 实收量 + memory.refreshFromReceipt() + order.status='received' + emit('order_received',{ledger_ok:true})→completed，全部一次 saveNow()
- 新建 server/receipts.js：演示凭证、缺货破损如实记录、getByOrder()
- server/memory.js：summary(ctx) 按 merchant 过滤 + refreshFromReceipt(receipt,ctx)，保留原 4 个导出
- server/agent-state.js：加 order_shipped（保持 paid）与 order_received（守卫 ledger_ok===true 才 completed）
- server/index.js：注册 POST /api/orders/:id/ship、/receive，写 operation_logs，GET /api/orders/:id 返回 fulfillment/receipt/agent_state
- web/order-review.js：展示 fulfillment / payment_status 卡、确认收货按钮、第二次 409 明确提示「已收货，不重复入库」

验收标准（逐条实测）：
1. 支付成功立即查仍 paid，不是 delivered/received/completed。
2. ship → shipped、simulated=true、模拟节点无承运商/运单号。
3. receive → received；ledger:rcv: 唯一键恰好 1 条；inventory.on_hand 增量等于实收量；GET /api/memory 反映该单。
4. 第二次 receive → 409 DUPLICATE_RECEIVE，且 stock_ledger 条数、库存、memory.orders_count 全不变。
5. 收货后 GET /api/agent-state → completed；未收货前任何事件都得不到 completed。
6. 对 awaiting_payment 订单 ship → 409。
7. npm test / verify:flows / verify:v1 全绿。

红线：阿数状态只能由真实事件驱动，禁止定时器或前端自置；支付成功≠已收货；模拟履约不得冒充真实物流；只用现有 4 张 WebP；IP 名「阿数」。
完成后回报：每条判据真实输出、文件清单、回归结果、未完成项。
```

---

## CX-03 · P0 · 完成 T07（移动端四导航主演示面）

```text
【任务】蚁有数 v1.0 · 完成批次 T07（本次黑客松主演示面）
项目根：/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project
前置阅读：docs/任务列表-v1.0.md §8（228–257 行，7 条判据）、docs/PRD-v1.0-增量.md 第 6 章 UI 设计稿、docs/架构设计-v1.0.md §6.2。
前置条件：CX-01（审核页）、CX-02（履约数据）已完成；T04 的 14 类 card_type 枚举已就位。

目标：把 /mobile.html 重构为「阿数 / 采购 / 经营 / 我的」四导航，每屏有真实 GET 渲染与真实写操作落库；对话内 14 类卡片按类型渲染；阿数 12 态用 4 张静态图 + 文字状态。

涉及路径：
- web/mobile.html 重构四 tab（当前仍是旧「首页/对话/订单/我的」）：阿数屏=首页动态任务卡 + 对话屏；采购屏=清单/订单分组/常用供应商/周期任务；经营屏=指标条/库存台账/补货建议/支出趋势/异常/周报入口；我的屏=店铺/门店/收货/偏好预算/Agent 记忆/通知/账号权限/支付设置/运行模式；顶栏常驻「演示模式」「规则演示模式（未接入大模型）」「支付模式」三徽标
- 新建 web/mobile.js（登录态、tab 控制、四屏加载与刷新、hash 路由 #/order-review?order_id=、首页 5 类动态任务卡全部来自真实接口）、web/mobile.css（66px tabbar、safe-area、visualViewport 键盘避让、五态、prefers-reduced-motion）
- 新建 web/cards.js（14 类 card_type 查表渲染，禁止解析 Markdown；通用 data_origin/simulated/source_ref 角标；actions → POST /api/cards/:id/action 后用响应 cards[] 重渲染）、web/ashu-state.js|css（12 态→4 张 WebP 复用表 + 文字胶囊 + 绑 trace 阶段条 + 轮询 GET /api/agent-state）
- web/index.html 只增三徽标与审核页入口，不删任何既有 link/script；web/app.js 气泡内渲染 message.cards[]、顶栏渲染 agent_state，右栏工作台函数全部保留
- web/prototype/ashu.html|js|css：6 态手动按钮改为订阅真实事件流，标注「设计原型，不进主导航」

验收标准（浏览器实点，逐条验证）：
1. 四 tab 每屏 ≥1 个真实 GET 渲染出数据行，≥1 个写操作落库且刷新后可见；无空白页、无仅 Toast 的假按钮、控制台无报错。
2. 桌面 / 原有 5 项导航与工作台全部可用无回退。
3. 顶栏三徽标常驻；configured=false 时不出现「正在使用大模型」类文案。
4. 卡片按 card_type 渲染，塞 Markdown 不会生成卡片；改数量后 total 重算且同一 purchase_task_id。
5. 阿数状态随真实事件切换（understanding/clarification/comparing/proposal_ready/awaiting_confirmation/paying/paid/warning/error/completed），人为失败不跳 paid，重放通知不回退。
6. web/assets/ashu/ 无新增伪造动画文件。
7. 键盘弹起输入框/发送键/最后消息/当前卡片可见；reduced-motion 下无循环位移动效。

红线：IP 名一律「阿数」（内部 ashu 路径与变量名不变）；禁止静态页/假按钮/伪造工具调用结果；卡片数据必须来自后端结构化字段；桌面 15 link/9 script 一个不少。
完成后回报：四 tab 实点证据（Network 请求与写操作前后数据）、7 条判据结果、文件清单、未完成项。
```

---

## CX-04 · P0 · 完成 T08（周报 / 演示重置 / 小程序 IA / 收尾）

```text
【任务】蚁有数 v1.0 · 完成批次 T08
项目根：/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project
前置阅读：docs/任务列表-v1.0.md §9（260–297 行，10 条判据）、§12 共享知识、§15 未实现清单。
前置条件：CX-01/02/03 已完成；T03/T06 的真实数据可用。

目标：周报每项数字可下钻；演示重置不误伤真实分区；小程序代码级对齐新 IA；端到端验收脚本跑通 15 步 + 5 类异常；README 明确三清单。

涉及路径：
- 新建 server/reports.js：weekly(ctx)，Asia/Shanghai 自然周聚合，指标 week_purchase/last_week_purchase/by_category[]/price_changes[]/supplier_distribution[]/pending_receipt_amount/stock_anomaly_count/task_runs/savings；每项 {value,source_ref,data_origin}；无数据 value:null；savings 仅在 ≥2 笔有效可比报价且有成交依据时非空
- 新建 server/demo.js：mode()、reset(ctx) 只删 m_demo 分区并重新 seed、返回 real_partition_untouched:true、重置前写 data/db.json.bak-<ts> 快照、仅 owner 可调、写 operation_logs；scripts/demo-reset.js 入口
- server/index.js：注册 GET /api/reports/weekly、POST /api/demo/reset、GET /api/mode；bootstrap 补齐 mode/payment_mode/agent_pay/ai_mode_label/auth_mode
- miniapp/app.json：tabBar 恰好 4 项且名为「阿数/采购/经营/我的」，注册 order-review/ashu/procure/ops 等新页；新建 miniapp/pages/ashu|procure|ops/index.*，改 miniapp/pages/me/index.*；miniapp/utils/api.js 加 Bearer token 与登录；miniapp/app.js|app.acss 加 globalData token/merchant/mode 与模式角标
- scripts/verify-v1.js 补全：15 步黑客松链路 + 5 类异常（预算不足/库存数据缺失/报价失效/支付取消/支付失败）+ 12 项 P0 + R1–R9 断言，逐项 PASS/FAIL，失败退出码非 0
- env.example 补注释；README.md 三清单：① 已实现 12 项 P0 ② 模拟/演示项 ③ 未实现 · 待授权（P1 全部 + P2-01~07），附迁移/启动/演示账号/模式切换/15 步流程

验收标准（任务列表 §9 判据 1–10，逐条实测）：周报每项带 source_ref 且无数据 null；savings 两笔可比报价才非空；A/B 周报无交叉；demo/reset 后 B 商户数据完全不变且快照存在；/api/mode 字段齐全；miniapp tabBar 恰好 4 项且名字正确、verify-miniapp 通过（不做真机验证）；verify:v1 全 PASS；npm test / verify:flows / verify:ai / verify:payment / verify:tasks 全绿；README 中 P1/P2 全部带「未实现 · 待授权」且全文无「已接入 Agent Pay / 真机已跑通 / 真实资金交易已完成」；重启后 token/订单/流水/任务/日志不丢。

红线：IP 名「阿数」；不得虚构节省比例、商家数、交易额；agent_pay 恒 unauthorized；P2 一律不得写成已实现。
完成后回报：10 条判据真实输出、文件清单、全量回归结果、未完成项。
```

---

## CX-05 · P0 · 补齐交付文档

```text
【任务】蚁有数 v1.0 · 补齐用户任务书第十六章要求的交付文档
项目根：/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project
前置阅读：docs/产品任务书-v1.0.md 第十六章、docs/PRD-v1.0-增量.md、docs/工程状态与交接-v1.0.md。
前置条件：CX-01～CX-04 已完成（文档要写真实已实现状态，不能预写未实现功能）。

目标：在 docs/ 下新建 5 份文档并修订 README，全部使用「阿数」。
涉及路径与内容：
1. docs/启动与部署说明-v1.0.md：迁移命令（node scripts/migrate-v06.js，幂等）、npm start、端口 8787、演示账号表（demo_owner/demo_manager/demo_buyer/real_owner + demo1234）、compat/strict、PAYMENT_PROVIDER 切换、npm run demo:reset、零依赖无需 npm install。
2. docs/大模型API接入说明.md：rules 规则演示模式 vs model 分支、兼容 Chat Completions 的配置项与 evidence 校验、未配置时必须显示「规则演示模式（未接入大模型）」、明确当前未接入。
3. docs/支付宝支付与AgentPay接入说明.md：严格区分普通网站支付 / 官方智能体支付 Agent Pay / 本地模拟支付 / 沙箱联调；说明现有 RSA2 签名、异步通知验签、主动查询能力；**列出缺少的商户资质、配置、接口权限、联调条件**；禁止宣称已接通 Agent Pay。
4. docs/黑客松演示流程.md：第十四章 15 步逐步操作（说什么、点哪里、预期状态、接口、阿数状态、数据来源），以及 5 类异常（预算不足/库存数据缺失/报价失效/支付取消/支付失败）的复现与预期。
5. docs/升级变更记录-v1.0.md：新增/修改文件清单、两处必修（删 STEPS 自动推进、三处候选卡直跳）、破坏性变更与兼容说明、备份位置、命名订正记录。
6. README.md 末尾三清单：已实现 12 项 P0 / 模拟功能（明确标识）/ 未实现 · 待授权（P1 全部 + P2-01~07）。

验收标准：5 份文档均存在且内容覆盖上述要点；IP 显示名全部为「阿数」、旧名笔误内容命中 0（任务书存档等订正说明性文档除外）；全文 grep 无「已接入 Agent Pay / 真机已跑通 / 真实资金交易已完成」；P1/P2 每条都带「未实现 · 待授权」；启动命令照文档执行可让 /api/health 返回 200。
红线：不得把未实现功能写成已实现；不得伪造资质或接口权限。
完成后回报：5 份文档路径与字数、grep 核验结果、按文档实测启动的结果、未完成项。
```

---

## CX-06 · P1 · QA 独立验收 + 测试报告 + 截图

```text
【任务】蚁有数 v1.0 · 独立验收（用新视角验证代码确实能跑，不是确认文件存在）
项目根：/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project
前置阅读：docs/产品任务书-v1.0.md 第十五章功能/交互验收清单、docs/任务列表-v1.0.md 各批判据、docs/工程状态与交接-v1.0.md §6.3 红线。
前置条件：CX-01～CX-05 全部完成。

目标：实际启动项目并逐项验收，产出测试报告与关键页面运行截图。
执行：
1. 重启服务（先停占用 8787 的进程），确认 /api/health、/、/mobile.html、/order-review.html 均 200。
2. 跑全量回归：npm test、verify:flows、verify:ai、verify:payment、verify:tasks、verify:miniapp、verify:v1、node scripts/verify-t03-t04.js，记录每项真实输出与退出码。
3. 跑黑客松 15 步链路（多商品 → 库存 → 涨价 17.9% → 改数量重算 → 审核 → 模拟支付 → 履约 → 收货 → 更新库存与记忆），逐步核对接口返回与阿数状态；再跑 5 类异常。
4. 浏览器实点四导航，检查空白页/假按钮/控制台报错；用 Chrome headless 截图关键页面（首页、对话卡片、采购清单、经营周报、订单审核页、收货后状态），存到 docs/screenshots/。
5. 检查无旧名笔误文案、无越权话术、无 STEPS/advance、无前端自置状态、无私钥入库。
产出：docs/测试报告-v1.0.md（逐项 PASS/FAIL + 真实命令输出 + 遗留问题清单）、docs/screenshots/*.png。

验收标准：报告覆盖第十五章全部功能与交互验收项；每条结论都有可复现命令或截图；失败项如实列出并标注原因，不得粉饰；截图能看到真实数据而非空白页。
红线：不得修改业务源码来「让测试通过」；发现源码 Bug 只记录并回报，交给修复任务处理。
完成后回报：全量回归结果、15 步链路与 5 类异常结果、截图路径清单、遗留问题与建议修复顺序。
```

---

## CX-07 · P1 · 全量一致性审查 + Git 二次提交

```text
【任务】蚁有数 v1.0 · 全量全局一致性审查与版本收口
项目根：/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project
前置条件：CX-01～CX-06 完成且测试报告无阻断项。

目标：对 T01–T08 全量范围做一次一致性审查（此前 IS_PASS 只覆盖 T01–T04），并把最终代码提交到 Git。
审查项：
1. 跨文件字段命名、导出/引用一致、路由无重复、旧 31 条路由零删除。
2. 全仓 grep "STEPS|advance(" server/ 无命中；无按秒推进业务状态。
3. 无前端自置 agent_state / payment.status / order.status；无 {code,data,message} 包装。
4. web/index.html 原有 15 link / 9 script 一个不少；4 张 WebP 齐全且无伪造动画素材。
5. 源码/前端/日志无 ALIPAY_PRIVATE_KEY 值、AI_API_KEY 值、token 值；data/keys/*.pem 未被 git 跟踪。
6. 全站无旧名笔误文案（任务书存档、交接文档与 Codex 清单等订正说明性文档除外）、无「已接入 Agent Pay / 真机已跑通 / 真实资金交易已完成」。
7. README 三清单齐全；P1/P2 全部标「未实现 · 待授权」。
输出 IS_PASS: YES/NO；NO 则修复后重审，最多 2 轮。

Git 收口：三个仓库均已存在且各有首次提交，不要重新 git init、不要改全局配置：
- A 主工程：/Users/hao/WorkBuddy/2026-12-07-10-17-38/ant-project
- B 基线快照：/Users/hao/WorkBuddy/2026-12-07-10-17-38/backup/v0.6.0-original（只读基线，除非确有基线变更否则不必再提交）
- C 交付层：/Users/hao/WorkBuddy/2026-12-07-10-17-38（只跟踪 delivery/）
在仓库 A 执行 git add -A && git commit -m "feat(v1.0): ..."；提交前用 git status --short 确认 data/keys/、data/db.json、work/、git/ 都未被跟踪；提交后给出 commit hash 与 git log -1。

验收标准：IS_PASS: YES；git status 干净；commit hash 可查；git ls-files | grep -E "keys/|db.json|work/" 无输出。
完成后回报：审查逐项结果、IS_PASS、commit hash、git status 与 git ls-files 核验输出、遗留项。
```

---

## 不派发给 Codex 的 P2 事项（禁止伪造，仅列条件）

| 编号 | 事项 | 缺少的条件 |
|---|---|---|
| P2-01 | 支付宝官方 Agent Pay 真实联调 | 官方接口准入、商户签约、应用形态审核、联调环境 |
| P2-02 | 1688 官方实时商品数据 | 开放平台接口权限与授权 |
| P2-03 | OCR / 多模态 / 真实大模型 API | API Key、模型服务、配置与合规评估 |
| P2-04 | 真实物流 | 物流服务商接口与签约 |
| P2-05 | 小程序真机联调 | 支付宝开发者工具 + 真机 + 小程序账号 |
| P2-06 | 沙箱 / 生产真实签约 | 商户资质、证书、生产配置 |
| P2-07 | 任何真实资金交易 | 一律禁止，未经明确授权不得发起 |

这些只保留适配层占位与「未接入 · 待授权」提示，不得写成已实现，不得伪造支付成功或实时查询结果。
