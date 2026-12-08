# System Design Index · 蚁有数 v1.0

> 本文件为**兼容索引**。正式交付文档为中文，请以下列两份为准：
>
> | 文档 | 内容 |
> |---|---|
> | **`docs/架构设计-v1.0.md`** | Part A 系统设计的完整中文版：实现方案与框架选型、完整文件列表、22 集合 JSON Schema、接口契约表、时序图/状态图/类图/依赖图、隔离方案、状态机映射表、审核页契约、R1–R9 保障点、待明确默认值 |
> | **`docs/任务列表-v1.0.md`** | Part B 任务分解的完整中文版：8 个实现批次（含涉及文件 / P0 编号 / 依赖 / 可测判据）、依赖包列表（空）、共享知识、两处必修索引、P0→批次矩阵、未实现·待授权清单 |
> | `docs/sequence-diagram.mermaid` | 15 步全链路时序图（独立文件） |
> | `docs/class-diagram.mermaid` | 数据模型 + 服务类图（独立文件） |

## Quick Summary

| Item | Value |
|---|---|
| Stack | Node 22 零依赖 `http`+`fs`、原生 HTML/CSS/JS、JSON 文件持久化、支付宝小程序 AXML/ACSS |
| Dependencies | **None**（`package.json` 不新增任何依赖） |
| Architecture | Layered Monolith + regex route table + 请求级 `ctx` 中间件 + `merchant_id` 分区 + 纯领域服务 |
| Isolation | 单库 `data/db.json` + 强制 `scope` 分区；迁移脚本 `scripts/migrate-v06.js` |
| Auth | `AUTH_MODE=compat`(默认) / `strict`(QA 验收 401)；`Authorization: Bearer` |
| Payment | `payment_mode`: `mock_ui` / `local_signed_simulation`(默认) / `sandbox_page_pay` / `real_page_pay` / `agent_pay`(恒 unauthorized) |
| Agent states | 12 states, event-driven only (`server/agent-state.js`), no timers |
| Cards | 14 `card_type`, backend-generated structured `card_type+payload+actions`, never parsed from Markdown |
| Tasks | **T01–T08**（8 批），关键路径 T01→T02→T04→T05→T06→T08 |
| Must-fix items | **【必修 A】** 三处候选卡直跳支付 → T05；**【必修 B】** `order.js` STEPS 自动推进 → T02 |
| Out of scope | P1 / P2 全部标注「未实现 · 待授权」 |

> 详见 `docs/任务列表-v1.0.md` §2–§9 获取每批完整文件清单与完成判据。
