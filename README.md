# FocusGuide

现代极简风格的个人浏览器起始页（Startpage）与轻量级服务器探针平台（参考 Komari 风格）。

- **沉浸式壁纸与细腻毛玻璃**：遵循 [DESIGN.md](DESIGN.md) 设计规范，支持 Bing 每日 8 日壁纸轮换、自定义壁纸上传、双图层交叉淡入、模糊度/暗度 60fps 实时调节与深浅色/跟随系统主题。
- **高效检索与快捷指令**：一键切换 Bing / Google、自定义 Bang 快捷前缀（默认内置 `g` / `b` / `gh` / `bili` / `zh`）、JSONP 搜索联想（Bing / 百度可切换）以及 `@ ` 站内书签模糊直达。
- **书签、文件夹与 4 级防破图图标**：支持 `@dnd-kit` 拖拽排序、拖入文件夹、长停重合新建文件夹与内联重命名；后端自动解析缓存网站 Favicon。
- **日常与备考小组件**：时间戳防漂移番茄钟（自定义专注/短休/长休 + Notification + Web Audio 柔和提示音）、待办清单与自动保存便签、顶部置顶倒计时、Open-Meteo 免费天气与城市定位。
- **轻量级服务器监控（Komari-like）**：纯 Go 无 CGO 单二进制后端 + 极简只读探针 `agent/`（无任何远程命令执行能力），60 点内存环形缓冲与 2 秒 WebSocket 实时广播。

---

## 目录结构

```text
.
├── .github/workflows/release.yml  # 打 v* 标签自动发布 GHCR 多架构镜像与全平台二进制
├── DESIGN.md                      # 完整设计系统与 CSS 令牌规范
├── docs/PROTOCOL.md               # 前后端与探针统一 REST / WebSocket 协议
├── web/                           # Vite + React 19 + TypeScript + Tailwind CSS v4 前端
├── server/                        # Go 1.23+ 后端（Gin + modernc.org/sqlite + coder/websocket + go:embed）
├── agent/                         # 轻量级单文件服务器探针（gopsutil/v4 + WebSocket，无 RCE）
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

# 可选：写入 .env 设置管理员密码（留空则为单机免密模式）
cat <<'EOF' > .env
PORT=8080
ADMIN_PASSWORD=your-strong-password
IMAGE_TAG=latest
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
  ghcr.io/molirain/guide:latest
```

### 升级到最新版本

```bash
docker compose pull && docker compose up -d
```

所有配置、书签、倒计时、图标缓存与上传壁纸均持久化在宿主机 `./data` 目录，升级镜像零数据丢失。

---

## 2. 环境变量说明

完整模板见 [`.env.example`](.env.example)：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `HOST` | `0.0.0.0` | 监听主机地址 |
| `PORT` | `8080` | 监听端口 |
| `DATA_DIR` | `./data`（容器内为 `/app/data`） | 运行时数据目录（SQLite、缓存图标、壁纸） |
| `ADMIN_PASSWORD` | 空（单机免密） | 设置后写操作、导入导出与 `/api/v1/nodes` 需登录鉴权 |
| `AUTH_SECRET` | 自动生成于 `data/.auth_secret` | 鉴权 Token 签名密钥 |
| `CORS_ORIGINS` | `*` | 允许跨域来源（逗号分隔） |
| `MAX_UPLOAD_MB` | `15` | 自定义壁纸上传体积上限（MB） |
| `ENABLE_MOCK_NODES` | `false` | 开启 3 台模拟探针节点（生产环境建议保持 `false`） |
| `GIN_MODE` | `debug`（容器内为 `release`） | 生产推荐 `release` |

---

## 3. Nginx 反向代理配置（含 WebSocket 支持）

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

---

## 4. 服务器探针 Agent 接入指南

`agent/` 为单文件轻量级只读采集器，**严格不包含任何 Shell/远程命令执行（RCE）代码**，内存占用极低。

### 4.1 在 FocusGuide 网页中创建节点

1. 点击首页顶部探针胶囊或进入「设置 → 服务器探针与节点管理 → 管理探针节点」。
2. 填写节点名称、分组、地区与系统标签并创建节点，复制系统自动生成的 `token`。

### 4.2 从 GitHub Releases 下载预编译探针并配置 systemd（Linux）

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

# 2. 创建受保护的环境变量文件
sudo tee /etc/focusguide-agent.env >/dev/null <<'EOF'
FOCUSGUIDE_SERVER=https://guide.example.com
FOCUSGUIDE_TOKEN=替换为你的节点Token
FOCUSGUIDE_INTERVAL=2s
EOF
sudo chmod 600 /etc/focusguide-agent.env

# 3. 下载并启用 systemd 服务
sudo curl -fsSL https://github.com/Molirain/guide/releases/latest/download/focusguide-agent.service \
  -o /etc/systemd/system/focusguide-agent.service
sudo systemctl daemon-reload
sudo systemctl enable --now focusguide-agent
sudo systemctl status focusguide-agent
```

### 4.3 命令行直接运行 / Windows 节点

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

---

## 5. 发布新版本（触发 GitHub Actions 自动构建）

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

## 6. 本地开发与源码单二进制构建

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
