# FocusGuide Shared Protocol Specification

本文档定义了 **FocusGuide** Monorepo 中前端 (`web/`)、后端 (`server/`) 与轻量级服务器探针 (`agent/`) 之间的统一接口协议与数据结构。

---

## 1. 统一 REST 响应信封

所有 `/api/v1/*` JSON 接口（`GET /favicon` 二进制流除外）统一遵循如下结构：

```json
{
  "code": 0,
  "message": "ok",
  "data": {}
}
```

- `code = 0` 表示成功；非 `0` 表示错误（对应 HTTP 状态码或业务错误码）。
- 时间戳统一使用 **Unix 秒级整型**（`int64`）。

---

## 2. 鉴权协议

- 当环境变量 `ADMIN_PASSWORD` **未设置** 时：服务处于**单机免密模式**，所有读写与节点管理接口直接放行。
- 当环境变量 `ADMIN_PASSWORD` **已设置** 时：
  - **公开只读接口**：`GET /health`、`GET /auth/status`、`GET /bootstrap`、`GET /config`、`GET /bookmarks`、`GET /todos`、`GET /countdowns`、`GET /plans`、`GET /wallpapers`、`GET /bing/wallpapers`、`GET /favicon`、`GET /telemetry/snapshot`、`WS /ws/telemetry`（开启 `PRIVATE_MODE=true` 后除 `/health`、`/auth/*` 与锁屏壳 `/bootstrap` 外均需登录）。
  - **受保护接口**（需通过 `Authorization: Bearer <token>` 或 `HttpOnly` Cookie `focusguide_token` 鉴权）：
    - 所有写操作（`POST` / `PUT` / `DELETE`）及 `GET /export`、`POST /import`。
    - 全部节点管理接口（`GET/POST/PUT/DELETE /api/v1/nodes`）。

---

## 3. 核心资源接口 (`/api/v1`)

| 模块 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| 健康检查 | `GET /health` | 返回服务状态、时间、Mock 状态 |
| 鉴权 | `GET /auth/status` | 返回 `{ auth_required, authenticated, mode }` |
| 鉴权 | `POST /auth/login` | `{ password }` → 返回 `{ token, expires_at }` 并下发 Cookie |
| 鉴权 | `POST /auth/logout` | 清除鉴权 Cookie |
| 配置 | `GET /config` / `PUT /config` | 读取 / 更新全局 `AppConfig` JSON |
| 备份 | `GET /export` / `POST /import` | 导出 / 原子事务导入全量配置、书签、待办、倒计时与计划事件 |
| 聚合启动 | `GET /bootstrap` | 一次拉取全量启动状态（含 `plans`），支持 `ETag / 304` 零字节协商 |
| 书签 | `GET/POST /bookmarks`、`PUT/DELETE /bookmarks/:id` | 支持 `type: "link" \| "folder"` 与 `parent_id` 嵌套 |
| 排序 | `PUT /bookmarks/reorder` | 批量事务更新 `{ items: [{ id, parent_id, sort_order }] }` |
| 待办/便签 | `GET/POST /todos`、`PUT/DELETE /todos/:id` | 支持 `type: "todo" \| "note"`、`completed`、`pinned`、`sort_order` |
| 倒计时 | `GET/POST /countdowns`、`PUT/DELETE /countdowns/:id` | 支持 `pinned` 自动互斥置顶 |
| 计划面板 | `GET/POST /plans`、`PUT/DELETE /plans/:id`、`DELETE /plans/completed` | 支持 `category`（`exam`/`homework`/`task`/`event`）、`priority`（`urgent`/`high`/`medium`/`low`）、可选 `due_date`/`due_time` 与备注，按优先级与剩余时间自动排序 |
| Bing 壁纸 | `GET /bing/wallpapers` | 代理最近 8 天中文区 Bing 每日壁纸（内存 + 磁盘 6h 缓存） |
| 本地壁纸 | `GET /wallpapers`、`POST /wallpapers/upload`、`DELETE /wallpapers/:id` | 限制大小与真实图片 MIME，静态访问路径 `/uploads/wallpapers/:filename` |
| 图标缓存 | `GET /favicon?url=...`、`POST /favicon/check`、`POST /favicon/cache`、`DELETE /favicon/cache` | 纯本地 `data/icons/` 磁盘缓存（服务端零外网抓取），由配套浏览器扩展同步上传并通过 WebSocket 实时广播 `favicon_updated` |
| 节点管理 | `GET/POST /nodes`、`PUT/DELETE /nodes/:id` | 创建自动生成 32-byte 随机上报 Token |

---

## 4. 服务器探针协议（Komari-like Telemetry）

### 4.1 Agent 上报接口

支持两种上报方式（均校验节点 `token`）：

1. **HTTP 推送**：`POST /api/v1/agent/report`
   - 鉴权请求头：`Authorization: Bearer <node_token>` 或 `X-Agent-Token: <node_token>`
2. **WebSocket 长连接推送**：`GET /api/v1/agent/ws?token=<node_token>`（亦支持 `Authorization: Bearer <node_token>` / `X-Agent-Token`）

**单帧上报 JSON 载荷（`MetricReport`）**：

```json
{
  "cpu_usage": 24.6,
  "cpu_cores": 4,
  "mem_used": 4080218931,
  "mem_total": 8589934592,
  "disk_used": 30923764531,
  "disk_total": 85899345920,
  "net_in_speed": 20132659,
  "net_out_speed": 5033164,
  "load_1": 0.42,
  "uptime": 3679200,
  "latency_ms": 38,
  "timestamp": 1733648000
}
```

- 单位约定：`cpu_usage` 为百分比 (`0–100`)；`mem_*` / `disk_*` 为字节 (`bytes`)；`net_*_speed` 为字节/秒 (`bytes/s`)；`uptime` 为秒 (`seconds`)；`latency_ms` 为毫秒 (`ms`)。
- 若上报未带 `timestamp`，服务端自动填充当前 Unix 秒级时间戳。
- 节点超过 **15 秒** 未收到有效心跳，自动标记为 `offline`。

### 4.2 前端实时订阅流

- **WebSocket 订阅**：`GET /api/v1/ws/telemetry`（建连立即推送一次快照，随后每 **2 秒** 广播全量快照）
- **HTTP 快照兜底**：`GET /api/v1/telemetry/snapshot`

**广播消息载荷（`TelemetryBroadcast`）**：

```json
{
  "type": "telemetry_snapshot",
  "timestamp": 1733648002,
  "summary": {
    "total_nodes": 3,
    "online_nodes": 3,
    "total_net_in_speed": 48024780,
    "total_net_out_speed": 13002342
  },
  "nodes": [
    {
      "id": "mock-tokyo-01",
      "name": "Tokyo-Edge-01",
      "group_name": "Production",
      "region": "JP 东京",
      "os": "Debian 12",
      "status": "online",
      "is_mock": true,
      "last_seen": 1733648001,
      "latest": {
        "cpu_usage": 24.6,
        "cpu_cores": 4,
        "mem_used": 4080218931,
        "mem_total": 8589934592,
        "disk_used": 30923764531,
        "disk_total": 85899345920,
        "net_in_speed": 20132659,
        "net_out_speed": 5033164,
        "load_1": 0.42,
        "uptime": 3679200,
        "latency_ms": 38,
        "timestamp": 1733648001
      },
      "history": [
        {
          "cpu_usage": 23.8,
          "mem_percent": 47.5,
          "net_in_speed": 19500000,
          "net_out_speed": 4800000,
          "latency_ms": 37,
          "timestamp": 1733647999
        }
      ]
    }
  ]
}
```
