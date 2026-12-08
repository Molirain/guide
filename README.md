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
├── DESIGN.md              # 完整设计系统与 CSS 令牌规范
├── docs/PROTOCOL.md       # 前后端与探针统一 REST / WebSocket 协议
├── web/                   # Vite + React 19 + TypeScript + Tailwind CSS v4 前端
├── server/                # Go 1.23+ 后端（Gin + modernc.org/sqlite + coder/websocket + go:embed）
├── agent/                 # 轻量级单文件服务器探针（gopsutil/v4 + WebSocket，无 RCE）
├── data/                  # 运行时 SQLite、图标缓存、本地壁纸与 Bing 缓存（.gitignore 已忽略）
├── Makefile               # 一键单二进制构建、测试与交叉编译
├── Dockerfile             # 多阶段极简镜像构建
└── docker-compose.yml     # 生产部署编排文件
```

---

## 1. 本地开发（前后端联调）

环境要求：**Go 1.23+**、**Node.js 20+**。

### 启动后端（开启内置 Mock 节点便于联调）

```powershell
# Windows PowerShell
cd server
$env:ENABLE_MOCK_NODES="true"
go run ./cmd/server
```

```bash
# macOS / Linux
cd server
ENABLE_MOCK_NODES=true go run ./cmd/server
```

### 启动前端开发服务器

```bash
cd web
npm install
npm run dev
```

打开浏览器访问 `http://localhost:5173`。Vite 已自动将 `/api`（含 WebSocket）与 `/uploads` 代理至本地 `127.0.0.1:8080`。

### 全局快捷键

| 快捷键 | 功能（输入框聚焦时自动禁用） |
| :--- | :--- |
| `/` | 立即聚焦搜索栏 |
| `1` – `9` | 打开当前排序前 9 个书签（若为文件夹则展开弹窗） |
| `z` | 切换专注净屏模式（Zen Mode） |
| `Esc` | 逐层关闭弹窗/抽屉或失焦搜索框 |

---

## 2. 一体化单二进制构建与部署

使用根目录 `Makefile` 一键完成「前端打包 → 嵌入 `server/webembed/dist` → 编译单二进制」：

```bash
# macOS / Linux / Git Bash
make build
./bin/focusguide
```

Windows PowerShell 手动执行等价命令：

```powershell
cd web; npm install; npm run build:embed
cd ..\server; $env:CGO_ENABLED="0"; go build -trimpath -ldflags="-s -w" -o ..\bin\focusguide.exe ./cmd/server
cd ..; .\bin\focusguide.exe
```

单二进制内置完整前端静态资源与纯 Go SQLite 驱动（无需 CGO 或外部数据库），直接运行即可在 `http://localhost:8080` 提供服务。

### 环境变量一览

完整示例见 [`.env.example`](.env.example)：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `HOST` | `0.0.0.0` | 监听主机地址 |
| `PORT` | `8080` | 监听端口 |
| `DATA_DIR` | `./data` | 运行时数据目录（SQLite、缓存图标、壁纸） |
| `ADMIN_PASSWORD` | 空（单机免密） | 设置后写操作、导入导出与 `/api/v1/nodes` 需登录鉴权 |
| `AUTH_SECRET` | 自动生成于 `data/.auth_secret` | 鉴权 Token 签名密钥 |
| `CORS_ORIGINS` | `*` | 允许跨域来源（逗号分隔） |
| `MAX_UPLOAD_MB` | `15` | 自定义壁纸上传体积上限（MB） |
| `ENABLE_MOCK_NODES` | `false` | 开启 3 台模拟探针节点（生产建议关闭） |
| `GIN_MODE` | `debug` | 生产推荐 `release` |

---

## 3. Docker 与 Docker Compose 部署

```bash
# 1. 可选：创建 .env 设置管理员密码
echo "ADMIN_PASSWORD=your-strong-password" > .env

# 2. 构建并后台启动
docker compose up -d --build

# 3. 查看健康状态与日志
docker compose ps
docker compose logs -f focusguide
```

持久化数据自动挂载至宿主机 `./data:/app/data`，升级镜像不会丢失任何配置、书签或壁纸。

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

---

## 5. 服务器探针 Agent 接入指南

`agent/` 为单文件轻量级只读采集器，**严格不包含任何 Shell/远程命令执行（RCE）代码**，内存占用极低。

### 5.1 一键交叉编译三端静态二进制

```bash
# Linux / macOS / Git Bash（输出至 agent/dist/）
bash agent/build.sh

# Windows PowerShell
.\agent\build.ps1
```

产物包含：
- `agent/dist/focusguide-agent-linux-amd64`
- `agent/dist/focusguide-agent-linux-arm64`
- `agent/dist/focusguide-agent-windows-amd64.exe`

### 5.2 在 FocusGuide 网页中创建节点

1. 点击首页顶部探针胶囊或进入「设置 → 服务器探针与节点管理 → 管理探针节点」。
2. 填写节点名称、分组、地区与系统标签并创建节点，复制系统自动生成的 `token`。

### 5.3 命令行快速运行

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

### 5.4 Linux systemd 托管部署

```bash
# 1. 复制对应架构的二进制到 /usr/local/bin/
sudo install -m 0755 focusguide-agent-linux-amd64 /usr/local/bin/focusguide-agent

# 2. 创建受保护的环境变量文件
sudo tee /etc/focusguide-agent.env >/dev/null <<'EOF'
FOCUSGUIDE_SERVER=https://guide.example.com
FOCUSGUIDE_TOKEN=替换为你的节点Token
FOCUSGUIDE_INTERVAL=2s
EOF
sudo chmod 600 /etc/focusguide-agent.env

# 3. 安装并启动 systemd 服务
sudo cp agent/focusguide-agent.service /etc/systemd/system/focusguide-agent.service
sudo systemctl daemon-reload
sudo systemctl enable --now focusguide-agent
sudo systemctl status focusguide-agent
```
