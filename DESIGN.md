# Design System: FocusGuide

**Project ID:** `3172889319249380753`  
**Design System Asset:** `assets/50f0a6afbe1140b989e0868d56dfdc3b`  
**Platform:** Desktop Web (`1440×900` primary viewport, responsive down to tablet & mobile)  
**Language & Script:** Simplified Chinese primary UI paired with crisp English technical labels and monospaced tabular numerals

### Stitch Screen Inventory

| # | Screen Name | Screen ID | Role |
| :- | :--- | :--- | :--- |
| 1 | FocusGuide - Main Dashboard | `86249f8e9a4340e9a5e1c57dc9ea3696` | 主仪表盘（状态栏、大号时钟、胶囊搜索与前缀联想、6×2 书签与文件夹网格、右下角番茄钟/待办面板） |
| 2 | FocusGuide - Folder Modal | `4fc23a2a8e4c4b0985180e3be243d526` | 文件夹展开弹窗（居中磨砂浮层、顶部内联编辑标题、4×2 子书签网格、悬停操作微按钮） |
| 3 | FocusGuide - Server Telemetry Modal | `5b72d98f7fe14f17937f985aa2e3084b` | 服务器监控面板（Komari 风格 2×2 节点卡片、实时汇总胶囊、筛选分段、进度条与离线降噪态） |
| 4 | FocusGuide - Settings Drawer | `f70d7811957c42a29a19be0e23241419` | 外观与壁纸设置抽屉（左侧实时预览画布 + 右侧滑出半透明面板、Bing 8 日壁纸网格、双滑块与鉴权入口） |
| 5 | FocusGuide - Bookmark & Widget Modal | `b450af03731f44fcba481e5f2ae682ca` | 书签与小组件管理弹窗（左右双栏磨砂工作区：书签编辑+实时图标预览、倒计时置顶与表单管理） |

---

## 1. Visual Theme & Atmosphere（视觉主题与氛围哲学）

FocusGuide 是一套面向知识工作者与开发者的**现代极简个人浏览器起始页设计系统**。整体视觉意象源自**破晓时分的薄雾高山湖泊**——克制、安静、低认知负荷且精准高效。

设计语言融合了以下三项核心原则：

1. **沉浸式画布与克制留白（Gallery-Restrained Minimalism）**：全屏高清自然风景壁纸作为视觉呼吸空间，界面模块严格约束在居中舒适视域内，保持充裕负空间，避免堆砌仪表盘噪音。
2. **细腻毛玻璃分层（Whisper-Thin Glassmorphism）**：摒弃厚重实色卡片与粗边框，采用低不透明度磨砂玻璃面（`backdrop-filter: blur() saturate()`）、`1px` 极细半透明高光描边（Hairline Border）与柔和漫射环境阴影（Ambient Shadow）建立轻盈的 Z 轴层级。
3. **跨壁纸亮度自适应可读性（Dual-Luminance Wallpaper Legibility）**：起始页必须同时兼容**高亮度壁纸**（如雪山、晴空、浅色海面）与**暗色壁纸**（如夜景、森林、深灰岩岸）。所有直接叠加在壁纸之上的文字与控件，通过三层保护机制确保稳定可读：
   - **可控全局遮罩与暗角（Protective Scrim & Vignette）**：壁纸上方叠加微弱的纵向渐变暗角，并支持用户通过 `Blur (0–32px)` 与 `Dim (0–80%)` 实时微调。
   - **磨砂材质锚定对比度**：所有交互载体（状态栏胶囊、搜索栏、书签磁贴、浮层弹窗）均拥有独立的 `backdrop-filter` 模糊层与半透明底色，不依赖壁纸局部亮度即可稳定满足文本对比度（正文 ≥ 4.5:1，大号显示 ≥ 3:1）。
   - **无边框裸字的柔和投影保护**：时钟与日期副标题等直接悬浮于壁纸的文字，强制附带柔和漫射文字阴影，彻底消除亮色高光背景下的文字吞没问题。

---

## 2. Color Palette & Dual-Theme System（色彩体系与深浅色配色）

FocusGuide 以低饱和度的**薄雾阿尔卑斯岩灰与雾凇冰蓝**为色相基底，克制使用单一主强调色（饱和度 < 55%），拒绝任何高饱和霓虹、赛博紫蓝渐变或纯黑（`#000000`）。系统原生规划 **深色模式（Dark，默认基准）**、**浅色模式（Light）** 与 **跟随系统（System Auto）** 三态协同。

### 2.1 Dark Mode Palette（深色磨砂模式 · Stitch 主基准）

#### 基础表面与中性色（Neutral Surfaces）

| 语义名称（Descriptive Name） | Token | Hex / RGBA | 功能角色（Functional Role） |
| :--- | :--- | :--- | :--- |
| **Deep Alpine Slate（深岩板黑）** | `background` / `surface` / `surface-dim` | `#0F141A` | 页面底层兜底色与深色磨砂玻璃基色（不透明度 `45%–85%`） |
| **Abyssal Mist（极深暮雾）** | `surface-container-lowest` | `#0A0F14` | 弹窗/抽屉背景遮罩（Backdrop Scrim）与嵌套输入槽底层 |
| **Charcoal Pine（炭松低面）** | `surface-container-low` | `#171C22` | 服务器节点子卡片、弹窗内表单输入框与折叠内嵌容器底色 |
| **Frost Charcoal（霜炭容器）** | `surface-container` | `#1B2026` | 浮层弹窗主面、次级玻璃卡片与悬浮面板基础层 |
| **Slate Elevation（抬升岩灰）** | `surface-container-high` | `#252A31` | 卡片悬停态、联想词激活行、分段器内部胶囊与徽章底色 |
| **Graphite Mist（石墨高面）** | `surface-container-highest` | `#30353C` | 进度条底轨、按钮激活态、极高交互层级表面 |
| **Pale Steel Bright（亮岩面）** | `surface-bright` | `#353A40` | 局部高亮控件表面或滚动条悬停态 |

#### 文本与极细描边（Typography & Hairlines）

| 语义名称（Descriptive Name） | Token | Hex / RGBA | 功能角色（Functional Role） |
| :--- | :--- | :--- | :--- |
| **Crisp Frost White（霜雪主文）** | `on-surface` / `on-background` | `#DEE3EB`（高亮态 `#F1F5F9`） | 主时钟、标题、正文内容、关键数值与图标主色 |
| **Muted Mist Gray（雾银次文）** | `on-surface-variant` | `#C3C7CE`（辅助标签 `#94A3B8`） | 日期副标题、表单标签、网站名称、次级指标说明 |
| **Slate Whisper（静默灰）** | `outline` | `#8D9198` | 输入框占位符（Placeholder）、快捷键提示（`Esc`）、离线节点数值 |
| **Hairline Slate（发丝线框）** | `outline-variant` | `#43474D` / `rgba(255, 255, 255, 0.08)` | 玻璃容器默认 `1px` 极细边框、面板内部分割线 |
| **Hairline Hover（微光悬停框）** | `border-hover` | `rgba(255, 255, 255, 0.16)` – `0.20` | 卡片/按钮/输入框悬停时的边框提亮态 |

#### 品牌强调与语义状态色（Accents & Semantics）

| 语义名称（Descriptive Name） | Token | Hex | 功能角色（Functional Role） |
| :--- | :--- | :--- | :--- |
| **Alpine Ice Blue（冰川雾蓝 · 主高光）** | `primary` / `surface-tint` | `#A9CAEE` | 活跃图标、快捷前缀标签文字（`gh`）、滑块拇指、选中项文字、倒计时高亮数字 |
| **Misty Slate Blue（薄雾板蓝 · 主容器）** | `primary-container` | `#7C9CBF` | 番茄钟进度环、CPU/内存/磁盘正常进度条、复选框填充、主按钮半透明底色（`22%–30%`） |
| **Deep Fjord Ink（峡湾深墨）** | `on-primary` / `on-primary-container` | `#0D3250` / `#0E3351` | 实心主色徽章/选中缩略图角标上的反色文字与勾选图标 |
| **Cool Frost Mist（冷霜辅助蓝）** | `secondary` / `secondary-container` | `#B4C9DD` / `#35495A` | 次级标签（`bili`）、辅助图标与次要状态提示 |
| **Warm Dawn Amber（晨曦暖琥珀）** | `tertiary` / `tertiary-container` | `#EDBF82` / `#BC925A` | 置顶倒计时旗帜图标、管理员锁定提示图标、服务器高负载预警（`70%–85%` 进度条） |
| **Soft Alpine Coral（柔雾珊瑚红）** | `error` / `error-container` | `#FFB4AB` / `#93000A` | 删除操作、表单校验错误、服务器严重过载（`> 85%`）或连接失败提示 |
| **Calm Pine Emerald（静谧松绿 · 探针在线态）** | `status-online` | `#62C39D`（克制替代可选 `#A9CAEE`） | 服务器节点在线指示圆点（低饱和柔和绿，避免荧光刺眼） |

---

### 2.2 Light Mode & System-Follow Palette（浅色磨砂模式与跟随系统映射）

当用户在设置抽屉切换至 **浅色（Light）** 或 **跟随系统（System Auto，`prefers-color-scheme: light`）** 时，设计语言保持同源的“冷调雾感 + 低饱和冰蓝”基因，通过**高亮度白霜玻璃（Light Frosted Glass）+ 深墨高对比文字**维持同等通透度与壁纸适配力：

| 语义角色 | Dark Mode Token 值 | Light Mode Token 值 | 协调设计说明 |
| :--- | :--- | :--- | :--- |
| **页面兜底与玻璃基色** | `#0F141A`（`rgba(15, 20, 26, 0.48)`） | `#F4F7FA`（`rgba(248, 250, 252, 0.68)`） | 浅色模式提高玻璃基色不透明度（`0.64–0.84`），确保深色文字在暗调或花哨壁纸上依然清晰 |
| **浮层弹窗主面** | `rgba(15, 20, 26, 0.75)` | `rgba(248, 250, 252, 0.84)` | 抽屉与模态框保持轻柔奶霜质感，彻底隔离复杂壁纸纹理 |
| **嵌套子卡 / 输入框** | `rgba(23, 28, 34, 0.65)` | `rgba(255, 255, 255, 0.58)` | 浅色嵌套表面采用柔和微白，配 `rgba(15, 23, 42, 0.08)` 极细内框 |
| **主文本色（`on-surface`）** | `#DEE3EB` | `#161E28`（Deep Slate Ink） | 避免纯黑 `#000000`，使用带极微冷调的深岩墨色 |
| **次级文本色（`on-surface-variant`）** | `#C3C7CE` | `#4E5D6E`（Muted Steel） | 在白霜玻璃上保持 ≥ 5.2:1 的 WCAG AA 对比度 |
| **占位符 / 静默灰（`outline`）** | `#8D9198` | `#7A8899` | 温和退后，不抢占主信息层级 |
| **主强调色（`primary`）** | `#A9CAEE`（容器 `#7C9CBF`） | `#3B6790`（Alpine Lake Blue，容器 `rgba(59, 103, 144, 0.14)`） | 同色相下调明度，确保在浅霜表面清晰锐利 |
| **预警色（`tertiary`）** | `#EDBF82` | `#B57622`（Warm Ochre） | 高负载进度条与提示图标在浅色面同样一眼可辨 |
| **错误 / 危险色（`error`）** | `#FFB4AB` | `#C44545`（Muted Crimson） | 克制暗红，保持清爽不刺眼 |
| **探针在线色（`status-online`）** | `#62C39D` | `#1F8A64`（Deep Pine） | 低饱和森林绿，兼顾语义清晰与雅致质感 |
| **玻璃极细边框** | `rgba(255, 255, 255, 0.08)` | `rgba(255, 255, 255, 0.65)` 内高光 + `rgba(15, 23, 42, 0.08)` 外轮廓 | 浅色玻璃用外柔边 + 内微高光勾勒精致边界 |
| **裸字时钟保护策略** | 纯白 `#F1F5F9` + 柔和暗影 | 依据壁纸平均亮度自动判定：暗壁纸保持 `#F8FAFC` + 柔和暗影；极亮壁纸自动启用极淡顶部暗角或切换 `#161E28` + 微白光晕 | 保证时钟与日期在任何亮度壁纸上永远可读 |

> **跟随系统策略（Auto Mode）**：通过 `window.matchMedia('(prefers-color-scheme: dark)')` 监听系统外观变化，动态切换根节点 `data-theme="dark" | "light"`，并配合 `200ms` 平滑过渡色值与边框透明度。

---

## 3. Glassmorphism, Elevation & Shadow System（毛玻璃参数、层级与阴影体系）

FocusGuide 严格定义 **5 级光学材质层级（L0–L4）**，所有玻璃容器均采用硬件合成属性，禁用厚重实心描边与高饱和外发光。

### 3.1 光学层级参数表

| 层级 | 适用组件 | Dark Mode 背景色 | Light Mode 背景色 | Backdrop Filter | 1px 极细边框（Dark / Light） | 环境阴影（Elevation Shadow） |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **L0 · Wallpaper Scrim** | 全屏壁纸暗角与自定义 Blur/Dim 遮罩 | `linear-gradient(180deg, rgba(10,15,20,0.55) 0%, rgba(15,20,26,0.35) 50%, rgba(10,15,20,0.75) 100%)` + 动态 `Dim (0–80%, 默认 32%)` | `linear-gradient(180deg, rgba(15,23,42,0.18) 0%, rgba(248,250,252,0.08) 50%, rgba(15,23,42,0.28) 100%)` + 动态 `Dim` | 壁纸层 `filter: blur(0–32px)`（默认 `12px` / 主屏 `0px`）+ `scale(1.05)` 防白边 | 无 | 无 |
| **L1 · Base Glass** | 顶部状态栏胶囊、居中搜索栏、右下角效率面板 | `rgba(15, 20, 26, 0.48)`（Hover `0.62`） | `rgba(248, 250, 252, 0.66)`（Hover `0.78`） | `blur(20px) saturate(140%)` | `rgba(255,255,255,0.08)` / `rgba(15,23,42,0.08)` | Dark: `0 12px 32px -8px rgba(0, 0, 0, 0.35)`<br>Light: `0 10px 28px -8px rgba(15, 23, 42, 0.12)` |
| **L1.5 · Interactive Tile** | 桌面书签磁贴、2×2 文件夹卡片 | `rgba(15, 20, 26, 0.46)`（Hover `0.68`） | `rgba(255, 255, 255, 0.62)`（Hover `0.82`） | `blur(20px) saturate(140%)` | 静息 `rgba(255,255,255,0.08)` → 悬停 `rgba(255,255,255,0.18)` | Dark: `0 10px 28px -8px rgba(0, 0, 0, 0.35)`<br>Hover: `0 14px 32px -8px rgba(0, 0, 0, 0.48)` |
| **L2 · Nested Surface** | 联想下拉框、弹窗内子磁贴、服务器节点子卡片、表单输入框 | `rgba(23, 28, 34, 0.52–0.65)` | `rgba(255, 255, 255, 0.56–0.72)` | `blur(16px)` | `rgba(255,255,255,0.07)` → Hover `rgba(169,202,238,0.24)` | `0 8px 24px -8px rgba(0, 0, 0, 0.28)`（悬停轻微抬升） |
| **L3 · Elevated Modal & Drawer** | 文件夹弹窗、服务器监控弹窗、设置滑出抽屉、书签与倒计时管理弹窗 | 弹窗 `rgba(15, 20, 26, 0.62–0.78)`；高信息密度监控面板 `rgba(27, 32, 38, 0.85)` | `rgba(248, 250, 252, 0.84–0.90)` | `blur(28px) saturate(150%)` | `rgba(255,255,255,0.09–0.10)`（含微弱内高光） | Dark: `0 24px 64px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255,255,255,0.09)`<br>Light: `0 24px 60px -12px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(255,255,255,0.7)` |
| **L4 · Modal Backdrop Scrim** | 弹窗/抽屉后方的全屏聚焦虚化层 | `rgba(10, 15, 20, 0.60)` | `rgba(15, 23, 42, 0.28)` | `blur(12px)` – `blur(24px)` | 无 | 无 |

### 3.2 裸字与图标可读性阴影（Text Legibility Shadows）

用于未包裹在磨砂卡片中的直接前景文字（如大号时钟、日期副标题、卡片外部站点名）：

- **Hero Clock Shadow**：`0 4px 20px rgba(0, 0, 0, 0.45)`
- **Subline / Bookmark Label Shadow**：`0 2px 8px rgba(0, 0, 0, 0.40)`

---

## 4. Typography Rules & Scale Hierarchy（字体栈与字号层级）

### 4.1 字体家族栈（Font Stacks）

- **中英无衬线主字体（UI / Headings / Body）**：
  ```css
  --font-sans: "DM Sans", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif;
  ```
  `DM Sans` 提供克制、低对比度的现代几何西文字形，与苹方 / 思源黑体 / 微软雅黑搭配时基线齐平、字重衔接干净利落。
- **等宽数字与技术字体（Clock / Timers / Telemetry / Prefix Tags）**：
  ```css
  --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  ```
- **强制等宽数字规则（Mandatory `tabular-nums`）**：
  所有动态刷新的数值必须启用 `font-variant-numeric: tabular-nums;`，彻底杜绝秒数跳动或网速刷新造成的水平抖动：
  - 主屏大号时钟（`16:56`）
  - 顶部天气温度（`22°C`）与置顶倒计时天数（`128`）
  - 番茄钟倒计时（`24:15`）
  - 服务器监控全部指标（`3/4 在线`、`↑12.4M ↓45.8M`、`CPU / 内存 / 磁盘 %`、延迟 `38 ms`、在线时长）
  - 设置抽屉实时滑块读数（`12 px`、`32%`、`64 px`、`16 px`）与倒计时日期（`2027-05-01`）

### 4.2 字号与排版层级表（Type Scale）

| Token | Font Family | Size | Line Height | Weight | Letter Spacing | Tabular Nums | 典型应用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `display-clock` | `JetBrains Mono` | `64px`（桌面可按需扩展至 `72px`） | `72px` (`1.125`) | `300` (Light) | `-0.02em` | **Required** | 主屏居中大号极简时钟 |
| `headline-lg` | `DM Sans` + CJK | `32px` | `40px` (`1.25`) | `500` (Medium) | `-0.015em` | Optional | 桌面一级页面大标题 |
| `headline-md` | `DM Sans` + CJK | `24px` | `32px` (`1.33`) | `500` (Medium) | `-0.01em` | Optional | 文件夹可编辑标题、管理弹窗主标题 |
| `headline-sm` | `DM Sans` + CJK | `18px` | `26px` (`1.44`) | `500` (Medium) | `-0.005em` | Optional | 顶部品牌名、抽屉/弹窗栏标题、分区副标题 |
| `mono-metric` | `JetBrains Mono` | `20px` | `28px` (`1.40`) | `400` (Regular) | `-0.01em` | **Required** | 倒计时大号剩余天数、关键监控指标数值 |
| `body-lg` | `DM Sans` + CJK | `16px` | `24px` (`1.50`) | `400`–`500` | `0` | Optional | 服务器节点名称（如 `Tokyo-Edge-01`）、强调正文 |
| `body-md` | `DM Sans` + CJK | `14px` | `20px` (`1.43`) | `400` (Regular) | `0` | Optional | 搜索框输入、联想建议行、表单输入值、设置项名称、日期副标题 |
| `label-md` | `DM Sans` + CJK | `13px` | `18px` (`1.38`) | `500` (Medium) | `+0.01em` | Per-Context | 状态栏胶囊文字、书签名称、按钮文字、资源进度项标签与百分比 |
| `body-sm` | `DM Sans` + CJK | `12px` | `18px` (`1.50`) | `400` (Regular) | `0` | Per-Context | 待办事项、节点规格说明（`3.8 / 8.0 GB`）、底部页脚提示与网速行 |
| `label-sm` | `DM Sans` + CJK | `11px` | `16px` (`1.45`) | `500` (Medium) | `+0.04em` | Per-Context | 抽屉分组大写标题、快捷前缀胶囊（`gh` / `bili`）、地域/系统微徽章、`Esc 关闭` |

---

## 5. Geometry, Radius & Spacing Tokens（圆角规范与间距系统）

### 5.1 几何圆角规范（Border Radius）

FocusGuide 采用柔和而理性的圆角体系，并支持用户自定义书签卡片圆角：

| Token | Value | 自然语言形态 | 适用元素 |
| :--- | :--- | :--- | :--- |
| `radius-sm` | `4px` (`0.25rem`) | 微柔边角（Slightly softened） | 快捷键提示微标签（`Esc`）、复选框、置顶微标 |
| `radius-default` | `8px` (`0.5rem`) | 轻柔圆角（Gently rounded） | 表单输入框、普通操作按钮、分段器内部滑块、Bing 壁纸缩略图 |
| `radius-md` | `12px` (`0.75rem`) | 适中圆角（Softly rounded） | 联想建议高亮行、自定义上传区、快捷前缀列表容器、倒计时卡片 |
| `radius-lg` | `16px` (`1rem`) | 舒展圆角（Generously rounded） | 书签磁贴（默认）、2×2 文件夹卡片、联想下拉菜单、服务器节点卡片、效率面板 |
| `radius-xl` | `24px` (`1.5rem`) | 大尺度枕形圆角（Pillow-like modal） | 居中玻璃弹窗（文件夹弹窗、服务器监控面板、书签与小组件管理弹窗） |
| `radius-full` | `9999px` | 胶囊 / 纯圆（Pill / Circular） | 顶部悬浮状态栏、天气/探针/倒计时胶囊、搜索框、图标按钮、开关、进度条轨道 |

**用户可调动态几何令牌（Settings Drawer 实时绑定）**：
- `--fg-icon-size`：范围 `40px – 88px`（步长 `4px`，默认 `64px`）
- `--fg-card-radius`：范围 `4px – 28px`（步长 `2px`，默认 `16px`）
- `--fg-wallpaper-blur`：范围 `0px – 32px`（步长 `1px`，默认 `12px`；主屏默认清新态 `0px`）
- `--fg-wallpaper-dim`：范围 `0% – 80%`（步长 `1%`，默认 `32%`）

### 5.2 间距与网格布局系统（Spacing & Layout Grid）

以 `4px`（`0.25rem`）为原子单位，面向 `1440×900` 桌面端采用 12 列流式栅格与宽裕留白：

| Token | Value | 用途说明 |
| :--- | :--- | :--- |
| `space-xs` | `4px` (`0.25rem`) | 紧密徽章内间距、标题与副标题微距 |
| `space-sm` | `8px` (`0.5rem`) | 图标与标签间距、相邻胶囊间距、紧凑列表项间距 |
| `space-md` | `16px` (`1rem`) | 卡片默认内边距、表单字段纵距、节点卡片网格间距 |
| `space-gutter` | `20px` (`1.25rem`) | 书签网格列间距、文件夹子网格间距、表单分组间呼吸距 |
| `space-lg` | `24px` (`1.5rem`) | 弹窗主内边距、抽屉水平内边距、书签网格行间距 |
| `space-xl` | `32px` (`2rem`) | 焦点区与书签区纵向留白、弹窗大区块分隔 |
| `space-margin` | `40px` (`2.5rem`) | 桌面端视口左右外边距（Tablet 降至 `24px`，Mobile 降至 `16px`） |

**核心容器尺寸约束（Desktop 1440×900）**：
- 视口最大安全宽度：`1440px`；主内容容器：`max-width: 1200px`
- 顶部悬浮状态栏：`max-width: 1280px`，高度约 `56px`，水平内边距 `40px`
- 居中胶囊搜索栏与联想下拉框：`max-width: 600px`
- 桌面书签网格区：`max-width: 840px`（6 列 × 2 行对称排布，确保与右下角悬浮效率面板保持清晰留白、零重叠）
- 右下角悬浮效率面板：宽度 `272px`（定位 `bottom: 20px; right: 24px`）
- 文件夹弹窗：`max-width: 640px`（4×2 对称子网格，单磁贴 `80×80px`）
- 书签与小组件管理弹窗：`max-width: 880px`（左栏 `55%` 书签表单 / 右栏 `45%` 倒计时管理）
- 服务器监控面板：`max-width: 1020px`（2×2 节点卡片网格）
- 设置滑出抽屉：右侧定宽 `480px`（左侧保留约 `960px` 实时预览画布）

---

## 6. Motion Curves & Micro-Interactions（动效曲线与交互规范）

FocusGuide 的动效哲学是**“静水微澜”**：所有过渡必须迅速、顺滑、克制，仅使用 GPU 合成属性（`transform`、`opacity`、`backdrop-filter`），绝不使用浮夸弹跳动画。

| 动效类别 | Duration | Easing Curve（缓动曲线） | 行为描述与应用场景 |
| :--- | :--- | :--- | :--- |
| **微交互响应（Micro-Interaction）** | `150ms` | `cubic-bezier(0.2, 0, 0, 1)`（等效 `ease-out`） | 胶囊按钮、图标悬停、边框提亮、开关滑动、分段器切换、复选框勾选 |
| **磁贴悬停与按压（Tactile Feedback）** | `150ms` | `cubic-bezier(0.2, 0, 0, 1)` | 书签卡片悬停 `translateY(-2px)`；按钮按压 `scale(0.98)` 或图标按钮 `scale(0.95)` |
| **弹窗显隐（Modal Entrance / Exit）** | 进入 `220ms`<br>退出 `160ms` | 进入 `cubic-bezier(0.16, 1, 0.3, 1)`<br>退出 `cubic-bezier(0.4, 0, 1, 1)` | 背景遮罩淡入 + 弹窗本体 `scale(0.96) translateY(8px) → scale(1) translateY(0)` |
| **右侧抽屉滑出（Drawer Slide）** | `260ms` | `cubic-bezier(0.16, 1, 0.3, 1)`（Quintic Calm Out） | 设置抽屉自右侧 `translateX(100%) → translateX(0)` 平滑滑入，同时画布保持实时响应 |
| **专注模式淡隐（Focus Mode Dim）** | `240ms` | `cubic-bezier(0.25, 0.1, 0.25, 1)` | 点击专注模式后，书签网格、联想下拉与次要面板优雅淡出（`opacity: 0` / 降权至 `0.15`），仅留时钟与搜索 |
| **壁纸参数实时调优（Live Tuning）** | `200ms–300ms` | `ease-out` | 拖动 Blur/Dim 滑块或切换 Bing 壁纸时的柔和过渡（拖动过程中关闭延迟以保证 60fps 跟手） |
| **探针心跳呼吸（Live Pulse）** | `2000ms` 循环 | `cubic-bezier(0.4, 0, 0.6, 1)` | 服务器监控标题与在线胶囊的极微弱脉冲圆环，传达 WebSocket 实时流活性 |
| **无障碍降级（Reduced Motion）** | `0ms` / 淡入替代 | `@media (prefers-reduced-motion: reduce)` | 禁用一切位移动画、呼吸脉冲与旋转刷新，保留纯透明度瞬间切换 |

---

## 7. Component Stylings & 5-Screen Blueprint（核心组件规范）

### 7.1 顶部极简状态栏（Top Floating Status Bar）
- **形态**：悬浮大圆角胶囊条（`rounded-full`，`L1` 毛玻璃），或透明横栏内嵌独立玻璃胶囊；左右两端对齐。
- **左侧簇**：品牌字标 `FocusGuide` + **天气胶囊**（线框天气图标 + `22°C` + `上海 · 多云`）+ **服务器探针微缩胶囊**（柔和状态圆点 + `3/3 Online · ↑12.4M ↓45.8M`，`JetBrains Mono` 等宽数字，点击展开 Screen 3 监控面板）。
- **右侧簇**：**置顶倒计时徽章**（暖琥珀旗帜图标 + `距离目标还有` + 高亮等宽数字 `128` + `天`，点击打开管理弹窗）+ **专注模式圆形图标按钮**（`36×36px`）+ **设置圆形图标按钮**（`36×36px`，点击滑出 Screen 4 抽屉）。

### 7.2 中上部焦点区：时钟、搜索栏与联想列表（Hero Focus Zone）
- **数字时钟**：居中 `display-clock`（`64px` / `JetBrains Mono` Light / `tabular-nums`）配柔和暗影；正下方 `body-md` 中文日期与星期副标题（`12月8日 星期二`）。
- **胶囊搜索栏**：`max-w-[600px]`、`rounded-full`、`L1` 毛玻璃，聚焦时 `1px` 边框过渡为 `primary/60`。
  - 左侧：引擎切换按钮（Google / Bing 图标 + 微型下拉箭头）。
  - 输入区左内嵌：激活的快捷前缀胶囊标签（如 `gh`，`primary-container/25` 淡蓝玻璃底 + `primary` 等宽文字）。
  - 右内嵌：轻量前缀快捷键提示胶囊（如 `bili · Tab`）。
- **联想词毛玻璃下拉列表**：紧接搜索栏下方 `10px` 间距，独立 `rounded-2xl`（`16px`）玻璃浮卡；首行键盘选中态填充 `surface-container-high/55` 并于右侧显示 `↵` 回车提示，支持识别快捷前缀高亮显示。

### 7.3 书签网格、文件夹卡片与展开弹窗（Bookmark Grid & Folder Modal）
- **普通书签磁贴**：默认 `64×64px` 磨砂圆角方形容器（`L1.5`）+ 居中精简图标（`26px`）+ 下方可开关的居中 `label-md` 站点名。支持通过设置实时调整尺寸、圆角与名称显隐。
- **文件夹卡片**：同尺寸外框内嵌入 `2×2` 缩略图子网格（`padding: 10px`, `gap: 6px`），直观预览内部 4 个代表站点图标。
- **文件夹展开弹窗（Screen 2）**：居中 `640px` 的 `L3` 磨砂浮层（`rounded-3xl` / `24px`）。
  - 顶部左侧为支持点击即改的**内联可编辑文件夹标题**（默认带极细主色下划线 + 铅笔微图标）与数量胶囊（`8 项`）；右侧为 `+ 添加` 幽灵胶囊与圆形关闭按钮。
  - 中部为 `4×2` 对称子书签网格（单磁贴 `80×80px`），悬停时磁贴轻微上浮并显现右上角三点操作微按钮。
  - 底部以 `1px` 极细线分隔，展示拖拽排序/拖出文件夹操作说明与 `Esc 关闭` 键帽。

### 7.4 Komari 风格服务器监控面板（Server Telemetry Modal · Screen 3）
- **头部总览栏**：实时脉冲圆点 + `服务器节点监控` + 等宽数字汇总胶囊（`3/4 在线`、`总上行 ↑ 12.4 MB/s`、`总下行 ↓ 45.8 MB/s`）；右侧提供 `全部 / 在线 / 离线` 三段筛选胶囊、`3s 自动刷新` + 手动刷新图标按钮与关闭按钮。
- **2×2 节点监控卡片**：每张卡片采用 `L2` 嵌套玻璃面（`rounded-2xl`，`padding: 20px`）：
  - **节点头部**：在线状态圆点 + 节点名（如 `Tokyo-Edge-01`）+ 右侧地域与系统微徽章（`JP 东京`、`Debian 12`）。
  - **资源进度条**：`CPU` / `内存` / `磁盘` 三条 `6px`（`h-1.5`）极细圆角进度条，左侧显示规格（如 `3.8 / 8.0 GB`），右侧对齐等宽百分比。色彩阈值：`< 70%` 使用 `primary-container`（`#7C9CBF`）；`70%–85%` 转为 `tertiary-container`（`#BC925A`）配 `tertiary` 文字；`> 85%` 转为 `error`。
  - **底部实时指标行**：以极细顶线分隔，等宽展示实时上下行网速（`↑ 4.8 MB/s` · `↓ 19.2 MB/s`）、延迟（`38 ms`）与在线时长（`在线 42天 14时`）。
  - **离线态卡片**：整卡降低不透明度至 `70%`，圆点置灰并标注 `离线` 胶囊，实时轨道置空显示 `--`，保留最后已知磁盘与失联时间，实现一眼降噪。

### 7.5 外观与壁纸设置抽屉（Settings Drawer · Screen 4）
- **画布联动布局**：抽屉自视口右侧滑出（宽 `480px`，`L3` 毛玻璃，左侧 `1px` 极细边框），左侧 `~960px` 保留实时可预览主画布与底部参数提示（`Blur 12px · Dim 32%`）。
- **五大分区结构**：
  1. **壁纸源**：Bing 每日自动轮换开关 + `4×2` 最近 8 天 Bing 风景缩略图选择网格（`16:10` 比例，当前选中项配 `2px primary` 聚焦环与右上角勾选圆标）+ 虚线半透明自定义壁纸上传区（支持 JPG/PNG/WebP）。
  2. **背景微调**：`背景模糊度 (Blur)` 与 `暗度遮罩 (Dim)` 双极细滑块（`4px` 轨道、`14px` 冰蓝拇指），右侧实时对齐等宽数值。
  3. **外观与卡片**：`浅色 / 深色 / 跟随系统` 三段式选择器 + `图标尺寸`、`卡片圆角` 双滑块 + `显示网站名称` 开关。
  4. **快捷搜索前缀**：紧凑玻璃分组列表（`gh`、`bili`、`mdn` 等），前缀胶囊 + URL 模板 + 行内编辑/删除微按钮 + 顶部 `+ 新增`。
  5. **数据与管理员鉴权**：等宽双按钮（`导出数据 (JSON)` / `导入数据 (JSON)`）+ 管理员鉴权安全状态卡片（锁图标 + `未解锁 · 只读模式` + `验证解锁` 胶囊按钮）。

### 7.6 书签与小组件管理弹窗（Bookmark & Widget Modal · Screen 5）
- **双栏工作区**：居中 `880px` 玻璃浮层，内部以 `1px` 极细垂直线分隔左右双栏（移动端自动堆叠）：
  - **左栏（55%）— 添加 / 编辑书签**：网址输入框（内嵌右侧 `自动拉取` 按钮）、名称输入框、**图标配置复合卡片**（左侧实时渲染磨砂书签磁贴效果与拉取状态，右侧提供 `自动获取 / 图标 URL / 上传图片` 三段式切换、URL 输入框与本地 `SVG/PNG` 上传按钮）、所属分组下拉选择器与快捷分组胶囊（含 `+ 新建分组`），底部为 `删除 / 取消 / 保存书签` 操作栏。
  - **右栏（45%）— 倒计时管理**：上方展示已保存倒计时卡片列表（置顶项配 `primary/25` 边框与 `已置顶` 徽章，右侧突出展示 `mono-metric` 等宽天数及编辑/删除/置顶图标）；下方通过极细分隔线衔接 `新增倒计时` 表单（事件名称、目标日期选择器 + 自动计算的 `剩余 144 天` 预览胶囊、`置顶显示在顶部状态栏` 开关与通栏 `保存倒计时` 主按钮）。

### 7.7 右下角悬浮效率面板（Collapsible Productivity Panel）
- **形态**：固定于右下角（`bottom: 20px; right: 24px`）、宽 `272px` 的 `L1` 玻璃圆角卡片，顶部配备折叠/展开箭头按钮，可一键收起为极简胶囊避免遮挡壁纸。
- **番茄钟模块**：`56×56px` SVG 极细圆环（`2.5px` 描边，轨道 `rgba(255,255,255,0.08)`，进度弧 `#7C9CBF` `stroke-linecap: round`），圆心居中 `tabular-nums` 倒计时（`24:15`），右侧配状态说明（`专注中 · Pomodoro 25m`）及暂停/重置圆形按钮。
- **待办/便签模块**：以极细分割线衔接紧凑任务列表（`16px` 磨砂复选框，完成后文字变灰并添加删除线）以及底部无框底线快速输入行（`+ 添加待办或便签`，回车即加）。

---

## 8. Production CSS Custom Properties（可直接落地的 CSS 设计令牌）

```css
:root,
[data-theme="dark"] {
  /* === Typography === */
  --fg-font-sans: "DM Sans", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif;
  --fg-font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

  /* === Core Palette (Dark Frosted Default) === */
  --fg-bg: #0f141a;
  --fg-surface-lowest: #0a0f14;
  --fg-surface-low: #171c22;
  --fg-surface: #1b2026;
  --fg-surface-high: #252a31;
  --fg-surface-highest: #30353c;

  --fg-text-primary: #dee3eb;
  --fg-text-strong: #f1f5f9;
  --fg-text-secondary: #c3c7ce;
  --fg-text-muted: #8d9198;

  --fg-primary: #a9caee;
  --fg-primary-container: #7c9cbf;
  --fg-on-primary: #0d3250;
  --fg-secondary: #b4c9dd;
  --fg-tertiary: #edbf82;
  --fg-tertiary-container: #bc925a;
  --fg-error: #ffb4ab;
  --fg-error-container: #93000a;
  --fg-status-online: #62c39d;

  /* === Glassmorphism Surfaces === */
  --fg-glass-base-bg: rgba(15, 20, 26, 0.48);
  --fg-glass-base-hover: rgba(15, 20, 26, 0.62);
  --fg-glass-tile-bg: rgba(15, 20, 26, 0.46);
  --fg-glass-tile-hover: rgba(15, 20, 26, 0.68);
  --fg-glass-nested-bg: rgba(23, 28, 34, 0.62);
  --fg-glass-modal-bg: rgba(15, 20, 26, 0.76);
  --fg-glass-telemetry-bg: rgba(27, 32, 38, 0.85);
  --fg-scrim-bg: rgba(10, 15, 20, 0.60);

  --fg-blur-sm: blur(16px) saturate(135%);
  --fg-blur-md: blur(20px) saturate(140%);
  --fg-blur-lg: blur(28px) saturate(150%);

  /* === Borders & Elevation === */
  --fg-border-subtle: rgba(255, 255, 255, 0.08);
  --fg-border-hover: rgba(255, 255, 255, 0.18);
  --fg-border-focus: rgba(169, 202, 238, 0.55);
  --fg-divider: rgba(255, 255, 255, 0.08);

  --fg-shadow-glass: 0 12px 32px -8px rgba(0, 0, 0, 0.35);
  --fg-shadow-tile: 0 10px 28px -8px rgba(0, 0, 0, 0.35);
  --fg-shadow-modal: 0 24px 64px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.09);
  --fg-text-shadow-clock: 0 4px 20px rgba(0, 0, 0, 0.45);
  --fg-text-shadow-label: 0 2px 8px rgba(0, 0, 0, 0.40);

  /* === Radius & User-Configurable Geometry === */
  --fg-radius-sm: 4px;
  --fg-radius-default: 8px;
  --fg-radius-md: 12px;
  --fg-radius-lg: 16px;
  --fg-radius-xl: 24px;
  --fg-radius-full: 9999px;

  --fg-icon-size: 64px;
  --fg-card-radius: 16px;
  --fg-wallpaper-blur: 0px;
  --fg-wallpaper-dim: 0.32;

  /* === Spacing === */
  --fg-space-xs: 4px;
  --fg-space-sm: 8px;
  --fg-space-md: 16px;
  --fg-space-gutter: 20px;
  --fg-space-lg: 24px;
  --fg-space-xl: 32px;
  --fg-space-margin: 40px;

  /* === Motion === */
  --fg-ease-micro: cubic-bezier(0.2, 0, 0, 1);
  --fg-ease-calm: cubic-bezier(0.16, 1, 0.3, 1);
  --fg-ease-exit: cubic-bezier(0.4, 0, 1, 1);
  --fg-duration-micro: 150ms;
  --fg-duration-modal: 220ms;
  --fg-duration-drawer: 260ms;
}

[data-theme="light"] {
  --fg-bg: #f4f7fa;
  --fg-surface-lowest: #e9eff5;
  --fg-surface-low: #f8fafc;
  --fg-surface: #ffffff;
  --fg-surface-high: #eef3f8;
  --fg-surface-highest: #dfe7ef;

  --fg-text-primary: #161e28;
  --fg-text-strong: #0f172a;
  --fg-text-secondary: #4e5d6e;
  --fg-text-muted: #7a8899;

  --fg-primary: #3b6790;
  --fg-primary-container: #5c87b2;
  --fg-on-primary: #f8fafc;
  --fg-secondary: #53718d;
  --fg-tertiary: #b57622;
  --fg-tertiary-container: #d89b44;
  --fg-error: #c44545;
  --fg-error-container: #fde8e8;
  --fg-status-online: #1f8a64;

  --fg-glass-base-bg: rgba(248, 250, 252, 0.66);
  --fg-glass-base-hover: rgba(255, 255, 255, 0.80);
  --fg-glass-tile-bg: rgba(255, 255, 255, 0.62);
  --fg-glass-tile-hover: rgba(255, 255, 255, 0.84);
  --fg-glass-nested-bg: rgba(255, 255, 255, 0.58);
  --fg-glass-modal-bg: rgba(248, 250, 252, 0.85);
  --fg-glass-telemetry-bg: rgba(248, 250, 252, 0.90);
  --fg-scrim-bg: rgba(15, 23, 42, 0.28);

  --fg-blur-sm: blur(16px) saturate(150%);
  --fg-blur-md: blur(20px) saturate(160%);
  --fg-blur-lg: blur(28px) saturate(170%);

  --fg-border-subtle: rgba(15, 23, 42, 0.08);
  --fg-border-hover: rgba(15, 23, 42, 0.16);
  --fg-border-focus: rgba(59, 103, 144, 0.50);
  --fg-divider: rgba(15, 23, 42, 0.08);

  --fg-shadow-glass: 0 10px 28px -8px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.65);
  --fg-shadow-tile: 0 8px 24px -8px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.70);
  --fg-shadow-modal: 0 24px 60px -12px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(255, 255, 255, 0.72);
}
```

---

## 9. Anti-Patterns & Guardrails（设计禁忌清单）

在后续前端实现与扩展新小组件时，必须严格遵守以下红线：

- **禁止花哨渐变与霓虹光晕**：严禁使用高饱和紫/蓝/粉多色渐变按钮、文字渐变或 `box-shadow` 霓虹外发光。
- **禁止厚重边框与纯黑背景**：严禁使用超过 `1px` 的高不透明度边框；严禁使用纯黑 `#000000` 替代 `#0F141A` / `#0A0F14`。
- **禁止动态数字使用比例字体**：时钟、倒计时、番茄钟、服务器网速/负载/延迟与滑块读数必须始终绑定 `font-variant-numeric: tabular-nums`（优先使用 `JetBrains Mono`）。
- **禁止无保护裸字直贴高光壁纸**：任何脱离玻璃容器的文字必须附带柔和漫射投影或渐变暗角遮罩。
- **禁止悬浮组件遮挡主书签区**：右下角效率面板须与书签网格保持安全间距或可折叠收起，避免 `1440×900` 标准桌面端发生元素重叠。
- **禁止卡通 Emoji 替代功能图标**：状态栏、天气、搜索前缀、服务器监控与设置项统一使用线性极简图标（`Material Symbols Outlined` 或同风格 `1.5px` 线性 SVG 图标）。
