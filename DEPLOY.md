# 部署说明（GitHub + 免费托管）

> 结论：**GitHub 放代码，不负责跑服务；跑服务用 Render 免费实例（0 元）。不需要买服务器。**

---

## 一、为什么 GitHub 不能直接跑这个项目

| 能力 | GitHub Pages | GitHub 仓库 |
|---|---|---|
| 托管静态文件（HTML/CSS/JS） | ✅ | — |
| 跑 Node 后端（我们的 `server/`） | ❌ **不支持** | — |
| 存代码 / 展示工程能力 | — | ✅ |
| 触发自动部署（Render/Railway） | — | ✅ |

我们项目是**零依赖 Node 服务**（`npm start` 起 8787），有后端接口、有文件存储，所以：

- **GitHub = 代码与材料**（评审点得开、看得出工程能力）
- **Render = 可点开的真实演示**（白拿一个公网地址）

---

## 二、四条路对比（按性价比排序）

| 方案 | 成本 | 能跑 Node？ | 公网地址 | 适合 |
|---|---|---|---|---|
| **Render 免费 Web Service** | **¥0** | ✅ | `https://xxx.onrender.com` | ✅ **推荐**：连 GitHub 自动部署 |
| Railway | 有免费额度，超出按量 | ✅ | `https://xxx.up.railway.app` | 更快、无休眠 |
| 阿里云/腾讯云轻量 | ¥60–100/月 | ✅ | 需域名备案，或直接 `IP:8787` | 最稳、国内访问快 |
| cloudflared 隧道 | ¥0 | ✅ | `https://xxx.trycloudflare.com` | 只适合**今晚截图/录屏**（电脑必须一直开着） |

评审期是 12.10–12.25，你的电脑不可能一直开着，所以**别用隧道当演示地址**。

---

## 三、Render 部署（两种方式，任选）

### 方式 A：蓝图部署（推荐，2 次点击）

仓库里已有 `render.yaml`，Render 会自动识别：

1. 把仓库推到 GitHub（见第四节）
2. 打开 <https://dashboard.render.com/blueprints> → New Blueprint Instance → 选你的仓库
3. 按提示填环境变量（见下）→ Apply

### 方式 B：手动 New Web Service

| 配置项 | 填什么 |
|---|---|
| Environment | `Node` |
| Build Command | `npm install --omit=dev`（零依赖，留空也行） |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |
| Instance Type | `Free` |

### 环境变量（在 Render 的 Environment 里加）

```ini
ALIPAY_ENV=sandbox
ALIPAY_APP_ID=9021000174600997
ALIPAY_PRIVATE_KEY=<你的应用私钥，多行用 \n 连接>
ALIPAY_PUBLIC_KEY=<支付宝公钥>
PUBLIC_BASE_URL=https://<你的服务名>.onrender.com
SKILL_TOKEN=<随机串>
ALIPAY_ALLOW_REAL=0
AI_PAY_ENABLED=0
```

> `PORT` 不要自己设，Render 会注入，代码已读 `process.env.PORT`。

### 免费实例的两个限制（可接受）

- 15 分钟无访问会休眠，冷启动约 30–60 秒（评审首次点开会转圈，正常）
- 文件系统是临时的：重启后 `data/db.json` 重置为演示数据（对演示无影响）

---

## 四、推到 GitHub

```bash
cd <项目目录>
# 1) 先在 GitHub 网页上创建一个空仓库（不要勾选初始化 README）
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git branch -M main
git push -u origin main
```

> 仓库里已配置好 `.gitignore`：`.env`、`keys-in/`、`data/keys/`、`*.pem`、`data/db.json` 都不会上传。
> **永远不要**把私钥写进仓库；私钥只放在 Render 的环境变量里。

---

## 五、额外收益：真实异步通知

项目里 `notify_url` 是由 `PUBLIC_BASE_URL` 拼出来的。部署到 Render 之后：

```
notify_url = https://<你的服务>.onrender.com/api/alipay/notify
```

这时支付宝的**服务端异步通知能真的打进来**，我们就能补上目前唯一缺的证据类型：`payment.notify_raw` 有值（真实异步通知 + 验签通过）。

验证方法：在 Render 上再下一单付款 → 看日志出现 `[notify]` → 查支付单 `notify_raw` 非空。

---

## 六、今晚只想要一张截图的话

```powershell
cloudflared tunnel --url http://127.0.0.1:8787
```

拿到 `https://xxx.trycloudflare.com` 后：
1. 截一张「从手机流量点开能出首页」的图（证明公网可达）
2. 别把它写进提交材料的「演示地址」——评审期访问不到
