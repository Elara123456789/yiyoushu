# 蚁有数 v1.0 · 大模型 API 接入说明

> 当前状态：**规则演示模式（未接入真实大模型）**。所有对话理解由本地规则识别 + 程序计算完成，不调用任何外部模型。

## 1. 两种理解模式

| 模式 | 配置 | 行为 |
|---|---|---|
| `rules`（默认） | 无需任何配置 | 本地规则识别 + 约束计算，无外部请求，可离线运行 |
| `model` | 需配置 AI_BASE_URL / AI_MODEL / AI_API_KEY | 调用兼容 Chat Completions 的服务做需求抽取 |

切换：环境变量 `AI_MODE=rules|model`（或 `.env` 中设置）。未配置模型时强制按 `rules` 处理，界面常驻「规则演示模式（未接入大模型）」标识，**不假装调用真实大模型**。

## 2. 配置项（`.env`，仅服务端）

```bash
AI_MODE=model
# 兼容 Chat Completions 的服务基地址；程序在其后追加 /chat/completions
# 例：服务文档要求 /v1/chat/completions 时，填 https://服务域名/v1
AI_BASE_URL=
AI_MODEL=
# 只保存在本机服务端 .env；不要提交、不要下发前端
AI_API_KEY=
AI_TIMEOUT_MS=10000
# 服务支持 JSON Output 时保持 1；不支持时设 0，服务端仍严格校验 JSON
AI_JSON_MODE=1
# DeepSeek 官方需求抽取建议 disabled；其他不支持此参数的服务使用 omit
AI_THINKING=omit
```

## 3. 证据校验与安全边界

- `model` 分支**只负责抽取结构化槽位**（商品 / 数量 / 预算 / 交期 / 供应商偏好），**不出金额、不出卡片、不出结论**——金额、库存、运费、交期、比价全部由服务端 `catalog.quote()` 与 `constraints.evaluate()` 程序计算，模型输出仅作输入。
- `understanding.parse` 对模型返回做严格 JSON 校验；模型不可用 / 超时 / 鉴权失败时，**保留旧条件并明确标记「理解不可用」**，不向前端泄露原始错误。
- 上游鉴权错误可恢复；同会话并发修改被串行保护。

## 4. 当前接入状态

- **未接入**：未配置 `AI_BASE_URL / AI_MODEL / AI_API_KEY`，也未完成真实大模型（含 OCR / 多模态，P2-03）联调。
- 界面与 `GET /api/mode` 均明确标注「规则演示模式（未接入大模型）」，前端状态只含模式与配置就绪信息，**不含密钥**。
