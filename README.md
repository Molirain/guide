# FocusGuide

现代极简风格的个人浏览器起始页（Startpage）与轻量级服务器探针平台（参考 Komari 风格）。

- **沉浸式壁纸与细腻毛玻璃**：遵循 [DESIGN.md](DESIGN.md) 设计规范，支持 Bing 每日壁纸轮换、历史壁纸加载与右键本地收藏、自定义壁纸上传、双图层交叉淡入、模糊度/暗度 60fps 实时调节、自定义浏览器标签页标题与深浅色/跟随系统主题。
- **三层秒开与无感同步**：前端路由按需拆包 + 后端启动期预压缩静态 Gzip 与 JSON API Gzip + Service Worker 离线应用壳（持久化缓存壁纸/字体/图标）+ 聚合 `GET /api/v1/bootstrap`（`ETag / 304` 零字节协商）+ WebSocket `data_sync` 多端实时热同步。
- **高效检索与快捷指令**：一键切换 Bing / Google、新标签页默认打开（`Alt+Enter` 当前页打开）、自定义 Bang 快捷前缀（默认内置 `g` / `b` / `gh` / `bili` / `zh`）、JSONP 搜索联想（Bing / 百度可切换）以及 `@ ` 站内书签模糊直达。
- **书签、文件夹与两类智能图标**：支持每排列数/网格最大宽度/真实像素间距自定义、`@dnd-kit` 拖拽排序与拖入/合成文件夹、长名称悬停全名毛玻璃浮窗；图标自动分流——公开站点由服务端解析并每周后台静默刷新，自建 mTLS / 内网 / 被墙站点支持「浏览器直连」或浏览器代抓回传，并在设置面板支持一键重置图标缓存与热更新内网域名白名单。
- **日常与备考小组件**：右下角效率面板（时间戳防漂移番茄钟、待办清单与自动保存便签）、左下角对称修长**计划面板**（支持考试/作业/任务/日程分类、4 档优先级与具体时刻倒计时、按优先级与剩余时间自动排序、可滚动与一键最小化、专注模式自动淡隐）、顶部独立置顶倒计时、Open-Meteo 免费天气与城市定位。
- **服务器监控 v2（Komari-like）**：纯 Go 无 CGO 单二进制后端 + 极简只读探针 `agent/`（无任何远程命令执行能力），支持 1 年 SQLite 降采样历史归档、地区矢量旗帜与官方 OS 图标、节点分组与拖拽排序、在线状态条、累计流量与带宽/负载详情折线图，以及探针端 mTLS 与证书零停机热重载。
- **内置生产级安全加固**：严格限制通配符 CORS 凭证回显、SVG/上传资源 `CSP: sandbox` + `nosniff`、DNS 解析级防 SSRF、登录防爆破限流（10 次/5 分钟 `429`）与登出即时吊销 Token、WebSocket `Origin` 校验、前后端 URL 协议白名单、Gin 日志 Token 脱敏，以及可选 `PRIVATE_MODE=true` 全站私密模式。

---

## 目录结构

```text
.
├── .github/workflows/release.yml  # 打 v* 标签自动发布 GHCR 多架构镜像与全平台二进制
├── DESIGN.md                      # 完整设计系统与 CSS 令牌规范
├── docs/PROTOCOL.md               # 前后端与探针统一 REST / WebSocket 协议
├── web/                           # Vite + React 19 + TypeScript + Tailwind CSS v4 + SW 离线应用壳
├── server/                        # Go 1.23+ 后端（Gin + modernc.org/sqlite + coder/websocket + go:embed + Gzip）
├── agent/                         # 轻量级单文件服务器探针（gopsutil/v4 + WebSocket + mTLS 热重载，无 RCE）
├── data/                          # 运行时 SQLite、图标缓存、本地壁纸与 Bing 缓存（.gitignore 已忽略）
├── Makefile                       # 一键单二进制构建、测试与交叉编译
├── Dockerfile                     # 多阶段多架构（amd64/arm64）极简镜像构建
└── docker-compose.yml             # 从 GitHub Container Registry 拉取镜像的编排文件
```

---

## 1. Docker 部署（推荐：直接从 GitHub 拉取镜像）

镜像由 GitHub Actions 自动构建并发布至 GitHub Container Registry（支持 `linux/amd64` 与 `linux/arm64`）：

- 镜像地址：`ghcr.io/molirain/guide:latest`（或指定版本标签如 `ghcr.io/molirain/guide:v1.0.0`）

### 方式 A：Docker Compose 一键部署（无需克隆仓库）

```bash
mkdir -p focusguide && cd focusguide

# 下载 docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/Molirain/guide/main/docker-compose.yml

# 写入生产环境 .env（强烈建议在生产环境配置精确 CORS_ORIGINS 与强密码）
cat <<'EOF' > .env
PORT=8080
IMAGE_TAG=latest
ADMIN_PASSWORD=your-strong-password
PRIVATE_MODE=false
CORS_ORIGINS=https://guide.example.com
EOF

# 从 GitHub 拉取最新镜像并后台启动
docker compose pull
docker compose up -d

# 查看状态与日志
docker compose ps
docker compose logs -f focusguide
```

### 方式 B：单行 `docker run` 部署

```bash
docker run -d \
  --name focusguide \
  --restart unless-stopped \
  -p 8080:8080 \
  -v "$(pwd)/data:/app/data" \
  -e TZ=Asia/Shanghai \
  -e ADMIN_PASSWORD="your-strong-password" \
  -e CORS_ORIGINS="https://guide.example.com" \
  ghcr.io/molirain/guide:latest
```

### 升级到最新版本

```bash
docker compose pull && docker compose up -d
```

所有配置、书签、倒计时、计划事件、图标缓存、历史监控数据与上传壁纸均持久化在宿主机 `./data` 目录，升级镜像零数据丢失。页面底部居中在后台同步完新版 Service Worker 后会给出刷新提示。

---

## 2. 环境变量说明

完整模板见 [`.env.example`](.env.example)：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `HOST` | `0.0.0.0` | 监听主机地址 |
| `PORT` | `8080` | 监听端口 |
| `DATA_DIR` | `./data`（容器内为 `/app/data`） | 运行时数据目录（SQLite、缓存图标、壁纸） |
| `ADMIN_PASSWORD` | 空（单机免密） | 设置后写操作、导入导出与 `/api/v1/nodes` 需登录鉴权（内置 10 次/5 分钟防爆破限流） |
| `PRIVATE_MODE` | `false` | 全站私密模式（需配合 `ADMIN_PASSWORD`）：开启后未登录访客无法读取书签/待办/壁纸/探针并自动弹出登录框 |
| `AUTH_SECRET` | 自动生成于 `data/.auth_secret` | 鉴权 Token 签名密钥 |
| `CORS_ORIGINS` | `*` | 允许跨域来源（逗号分隔；**生产环境强烈建议填精确站点域名**如 `https://guide.example.com:8443`） |
| `TRUSTED_PROXIES` | 私有网段与回环地址 | 受信任的反向代理 IP/CIDR（逗号分隔），用于解析 `X-Forwarded-For` 真实客户端 IP |
| `MAX_UPLOAD_MB` | `15` | 自定义壁纸上传体积上限（MB） |
| `TELEMETRY_RETENTION_DAYS` | `365` | 监控历史数据保留天数（默认 1 年，单节点约 1.1 MB/年） |
| `FAVICON_CLIENT_CERT` | 空 | 可选：后端抓取 mTLS 自建站点图标时使用的客户端证书 PEM 路径（支持热重载） |
| `FAVICON_CLIENT_KEY` | 空 | 可选：与 `FAVICON_CLIENT_CERT` 配对的私钥 PEM 路径 |
| `FAVICON_CA_CERT` | 空 | 可选：自建站点使用私有 CA 签发服务端证书时的自定义 CA 路径 |
| `FAVICON_ALLOW_HOSTS` | 空 | 可选：放行解析到内网 IP 的图标抓取域名白名单（如 `*.svc.example.com,nas.local`）；**也可直接在网页「设置 → 内网图标抓取白名单」中热编辑** |
| `ENABLE_MOCK_NODES` | `false` | 开启 3 台模拟探针节点（生产环境建议保持 `false`） |
| `GIN_MODE` | `debug`（容器内为 `release`） | 生产推荐 `release` |
| `PUID` / `PGID` | `10001`（仅 Docker） | 容器启动自动修正 `/app/data` 归属后降权运行，无需宿主机手动 `chown` |

---

## 3. 自建内网 / mTLS 网站图标配置建议

针对书签里包含的自建内网或 mTLS 站点（例如 `https://vault.svc.example.com:8443/`），FocusGuide 提供两种无痛方式：

1. **零配置方案（推荐单机/已配证书电脑）**：
   编辑该书签时将图标模式选为 **「浏览器直连」**（或保持「自动获取」等待自动记忆），页面会绕过服务端代理、直接由当前浏览器自动携带 mTLS 客户端证书加载目标站图标。
2. **服务端代抓永久缓存（适合多设备/未装证书手机也能看图标）**：
   - 在 `docker-compose.yml` 只读挂载客户端证书并配置 `FAVICON_CLIENT_CERT` / `FAVICON_CLIENT_KEY`（自签服务端证书额外配置 `FAVICON_CA_CERT`）；
   - 如果该自建域名在容器内通过 Split-DNS 解析到私有内网 IP，打开网页 **设置 → 内网图标抓取白名单** 添加 `*.svc.example.com`（支持直接粘贴完整网址自动提取域名），保存后无需重启容器即刻生效。

---

## 4. Nginx 反向代理配置（含 WebSocket 支持）

将 FocusGuide 部署在域名 HTTPS 后方时，务必为 `/api/v1/ws/telemetry` 与 `/api/v1/agent/ws` 透传 WebSocket 升级头并放宽上传体积：

```nginx
server {
    listen 80;
    server_name guide.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name guide.example.com;

    ssl_certificate     /etc/letsencrypt/live/guide.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/guide.example.com/privkey.pem;

    # 允许上传高清自定义壁纸（与服务端 MAX_UPLOAD_MB 保持一致）
    client_max_body_size 20m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket 透传（用于前端监控订阅 /api/v1/ws/telemetry 与探针 /api/v1/agent/ws）
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

> 若在 Nginx Proxy Manager（NPM）中同时开启 mTLS（如 `8443` 端口），只需在 NPM 开启 **Websockets Support**，并在高级配置中设置 `client_max_body_size 20m;`、`proxy_read_timeout 3600s;` 与 `ssl_client_certificate` / `ssl_crl` / `ssl_verify_client on;`。服务端已内置静态预压缩 Gzip 与 API Gzip，反代无需额外配置即可自动压缩。

---

## 5. 服务器探针 Agent 接入指南

`agent/` 为单文件轻量级只读采集器，**严格不包含任何 Shell/远程命令执行（RCE）代码**，内存占用极低。

### 5.1 在 FocusGuide 网页中创建节点

1. 点击首页顶部探针胶囊或进入「设置 → 服务器探针与节点管理 → 管理探针节点」。
2. 填写节点名称、分组、地区（如 `JP 东京`、`HK 香港`、`SG 新加坡`、`US 洛杉矶`、`DE 法兰克福`、`CN 上海`，面板将自动渲染对应矢量地区旗帜并美化地名显示）与系统标签并创建节点，复制系统自动生成的 `token`。已创建节点支持随时编辑分组/地区/名称、轮换 Token 以及按分组与卡片拖拽排序。

### 5.2 从 GitHub Releases 下载预编译探针并配置 systemd（Linux）

```bash
# 1. 自动识别架构并从 GitHub Releases 下载最新静态二进制
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64)  AGENT_BIN="focusguide-agent-linux-amd64" ;;
  aarch64) AGENT_BIN="focusguide-agent-linux-arm64" ;;
  *)       echo "Unsupported arch: $ARCH"; exit 1 ;;
esac

sudo curl -fsSL "https://github.com/Molirain/guide/releases/latest/download/${AGENT_BIN}" \
  -o /usr/local/bin/focusguide-agent
sudo chmod +x /usr/local/bin/focusguide-agent

# 2. 创建受保护的环境变量文件（若服务端开启 mTLS，一并配置客户端证书路径）
sudo tee /etc/focusguide-agent.env >/dev/null <<'EOF'
FOCUSGUIDE_SERVER=https://guide.example.com
FOCUSGUIDE_TOKEN=替换为你的节点Token
FOCUSGUIDE_INTERVAL=2s
# 可选：服务端开启 mTLS 双向认证时配置（每 30s 自动检测变更热重载，也支持 systemctl reload 立即生效）
# FOCUSGUIDE_CLIENT_CERT=/etc/focusguide/mtls/client.crt
# FOCUSGUIDE_CLIENT_KEY=/etc/focusguide/mtls/client.key
# FOCUSGUIDE_CA_CERT=/etc/focusguide/mtls/ca.crt
EOF
sudo chmod 600 /etc/focusguide-agent.env

# 3. 下载并启用 systemd 服务
sudo curl -fsSL https://github.com/Molirain/guide/releases/latest/download/focusguide-agent.service \
  -o /etc/systemd/system/focusguide-agent.service
sudo systemctl daemon-reload
sudo systemctl enable --now focusguide-agent
sudo systemctl status focusguide-agent
```

### 5.3 命令行直接运行 / Windows 节点

从 [GitHub Releases](https://github.com/Molirain/guide/releases/latest) 下载对应平台文件（支持 `linux-amd64`、`linux-arm64`、`windows-amd64.exe`、`darwin-amd64`、`darwin-arm64`）：

```bash
./focusguide-agent \
  --server https://guide.example.com \
  --token <node_token> \
  --interval 2s
```

可选参数 / 环境变量：
- `--server` / `FOCUSGUIDE_SERVER`：服务端地址（必需）
- `--token` / `FOCUSGUIDE_TOKEN`：节点上报 Token（必需）
- `--interval` / `FOCUSGUIDE_INTERVAL`：上报周期，默认 `2s`
- `--mode` / `FOCUSGUIDE_MODE`：`ws`（默认，断线自动指数退避重连）或 `http`
- `--ping-target` / `FOCUSGUIDE_PING_TARGET`：自定义 TCP 延迟探测目标（默认自动探测服务端主机端口）
- `--disk-path` / `FOCUSGUIDE_DISK_PATH`：监控磁盘挂载点（Linux 默认 `/`，Windows 默认 `C:\`）
- `--client-cert` / `FOCUSGUIDE_CLIENT_CERT`：mTLS 客户端证书 PEM 路径（需与 `--client-key` 配对使用，支持自动热重载）
- `--client-key` / `FOCUSGUIDE_CLIENT_KEY`：mTLS 客户端私钥 PEM 路径
- `--ca-cert` / `FOCUSGUIDE_CA_CERT`：可选自定义 CA 根证书 PEM 路径（支持多 CA 合并文件与热重载，自签服务端证书时可替代 `--insecure`）

### 5.4 探针更新与指定版本回滚（Linux）

探针仅依赖单一静态二进制文件，更新时**不会覆盖** `/etc/focusguide-agent.env` 中的 Token 与证书配置：

```bash
# 1. 自动识别架构（如需锁定或回滚指定版本，把下方 URL 改为对应版本 tag）
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64)  AGENT_BIN="focusguide-agent-linux-amd64" ;;
  aarch64) AGENT_BIN="focusguide-agent-linux-arm64" ;;
  *)       echo "Unsupported arch: $ARCH"; exit 1 ;;
esac

# 默认更新到最新版本；若指定版本请改为:
# URL="https://github.com/Molirain/guide/releases/download/v1.1.0/${AGENT_BIN}"
URL="https://github.com/Molirain/guide/releases/latest/download/${AGENT_BIN}"

# 2. 下载到临时文件并原子替换，避免覆盖运行中的二进制报错
sudo curl -fsSL "$URL" -o /usr/local/bin/focusguide-agent.new
sudo chmod +x /usr/local/bin/focusguide-agent.new
sudo mv -f /usr/local/bin/focusguide-agent.new /usr/local/bin/focusguide-agent

# 3. 同步最新 systemd 模板（如含 ExecReload 等更新）并重启服务
sudo curl -fsSL "https://github.com/Molirain/guide/releases/latest/download/focusguide-agent.service" \
  -o /etc/systemd/system/focusguide-agent.service
sudo systemctl daemon-reload
sudo systemctl restart focusguide-agent

# 4. 校验版本号与运行日志
/usr/local/bin/focusguide-agent --version
sudo journalctl -u focusguide-agent -n 20 --no-pager
```

### 5.5 mTLS 证书部署与零停机轮换（含更换 CA 根证书）

#### 1. 首次部署客户端证书

将签发给该节点的客户端证书与私钥放置于受保护目录（若服务端本身使用自签/私有 CA，同时放上 `ca.crt`）：

```bash
sudo mkdir -p /etc/focusguide/mtls
# 上传或复制 client.crt、client.key（及可选 ca.crt）至 /etc/focusguide/mtls/
sudo chmod 700 /etc/focusguide/mtls
sudo chmod 600 /etc/focusguide/mtls/*
```

在 `/etc/focusguide-agent.env` 中启用配置（服务端走 8443 等非标端口时 URL 需带上端口）：

```dotenv
FOCUSGUIDE_SERVER=https://guide.example.com:8443
FOCUSGUIDE_TOKEN=替换为你的节点Token
FOCUSGUIDE_CLIENT_CERT=/etc/focusguide/mtls/client.crt
FOCUSGUIDE_CLIENT_KEY=/etc/focusguide/mtls/client.key
# 若服务端 TLS 证书由公共 CA（如 Let's Encrypt）签发，可省略 FOCUSGUIDE_CA_CERT；
# 若服务端证书由你自己的私有 CA 签发，则填入私有 CA 路径：
# FOCUSGUIDE_CA_CERT=/etc/focusguide/mtls/ca.crt
```

#### 2. 日常替换客户端证书（零重启热重载）

探针内置了证书热重载机制（每 **30 秒**自动校验 `client.crt`、`client.key`、`ca.crt` 的 SHA-256 指纹变更，同时支持 `SIGHUP`）：
- 直接用新证书覆盖 `/etc/focusguide/mtls/client.crt` 与 `client.key`（如果正在复制一半文件尚未配对，探针会自动跳过并保持旧证书在线，绝不会崩溃）。
- 最多等待 30 秒探针就会自动加载新证书并平滑重连 WebSocket；如需**立刻生效**，执行：
  ```bash
  sudo systemctl reload focusguide-agent
  ```

#### 3. 平滑更换 CA 根证书（例如明年 CA 到期/换新，零中断 4 步法）

因为 Nginx 的 `ssl_client_certificate` 与探针的 `FOCUSGUIDE_CA_CERT` 均原生支持**单个 PEM 文件中包含多个 CA 证书**，更换 CA 建议按以下 4 步无缝过渡：

1. **合并双 CA（过渡期同时信任新旧 CA）**：
   ```bash
   cat new-ca.crt old-ca.crt > ca-bundle.crt
   ```
   - 将 `ca-bundle.crt` 更新到反代服务端（例如 NPM 的 `/data/mtls/ca.crt`）并重载 Nginx；
   - 如果探针配置了 `FOCUSGUIDE_CA_CERT`，也把 `ca-bundle.crt` 覆盖到 `/etc/focusguide/mtls/ca.crt`（探针 30s 内自动热重载或 `systemctl reload`）。
2. **签发并下发新客户端证书**：用 `new-ca` 签发新的 `client.crt` / `client.key`，逐台覆盖探针机器上的 `/etc/focusguide/mtls/client.crt` 和 `client.key`（以及更新服务端证书）。
3. **验证全部节点切换成功**：在 FocusGuide 监控面板确认所有探针在线且 `journalctl -u focusguide-agent` 已打印 `reloaded ... TLS/mTLS certificates`。
4. **移除旧 CA**：将服务端和探针的 `ca.crt` 替换为仅包含 `new-ca.crt` 的文件并重载，至此旧 CA 正式下线，全程监控不中断。

---

## 6. 发布新版本（触发 GitHub Actions 自动构建）

工作流 [.github/workflows/release.yml](.github/workflows/release.yml) 仅在推送以 `v` 开头的版本标签时触发：

```bash
git tag v1.0.0
git push origin v1.0.0
```

推送标签后，GitHub Actions 将自动执行：
1. **Verify**：运行 `server/` Go 单元测试、`agent/` 静态检查、`web/` TypeScript 校验与构建。
2. **Docker（GHCR）**：原生交叉编译并推送 `linux/amd64` + `linux/arm64` 双架构镜像至 `ghcr.io/molirain/guide:v1.0.0` 与 `:latest`。
3. **GitHub Release**：自动编译并上传全平台 `focusguide-agent-*` 探针、`focusguide-*` 单二进制服务端、`focusguide-agent.service` 与 `checksums.txt`。

> **首次发布提示**：首次推送镜像到 GHCR 后，如果包默认继承为 Private，请前往 GitHub 仓库右侧 **Packages → guide → Package settings → Change visibility** 切换为 **Public**，此后即可免登录直接 `docker pull ghcr.io/molirain/guide:latest`。

---

## 7. 本地开发与源码单二进制构建

环境要求：**Go 1.23+**、**Node.js 20+**。

### 本地前后端联调

```powershell
# 终端 1：启动后端（开启内置 3 台 Mock 探针节点）
cd server
$env:ENABLE_MOCK_NODES="true"
go run ./cmd/server

# 终端 2：启动 Vite 前端（自动代理 /api、/uploads 及 WebSocket 到本地 8080）
cd web
npm install
npm run dev
```

全局快捷键（输入框聚焦时自动禁用）：`/` 聚焦搜索栏、`1–9` 打开前 9 个书签/文件夹、`z` 切换专注净屏模式、`Esc` 逐层关闭浮层或失焦。

### 源码一键打包单二进制

```bash
# macOS / Linux / Git Bash
make build          # 构建前端并嵌入 Go 单二进制 -> bin/focusguide
make agent          # 交叉编译三平台探针 -> agent/dist/
```

```powershell
# Windows PowerShell
cd web; npm install; npm run build:embed
cd ..\server; $env:CGO_ENABLED="0"; go build -trimpath -ldflags="-s -w" -o ..\bin\focusguide.exe ./cmd/server
.\..\agent\build.ps1
```
