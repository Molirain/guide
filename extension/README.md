# FocusGuide Companion（Edge / Chrome 配套扩展）

纯原生 Manifest V3 浏览器扩展，零第三方依赖，专为 FocusGuide 起始页打造：

1. **接管新标签页（New Tab）**：打开新标签页自动瞬间跳转至你的 FocusGuide 实例（完整保留 Service Worker 秒开、Cookie 登录态、Win11 mTLS 自动选证与快捷键）。
2. **右键一键收藏**：在任意网页或链接上右键 → **收藏到 FocusGuide** → 直接选「桌面根目录」或任意已有文件夹，保存书签的同时自动把当前标签页高清图标一并存进服务端。
3. **访问即刷新图标（与 Edge 收藏夹同源）**：
   - 只监听你已收藏书签所在的域名，不收集任何其他浏览记录。
   - 每次访问书签网站时直接读取浏览器内核渲染出的真实 `tab.favIconUrl`（原生继承你的 mTLS 证书与代理，无需后端配证书/白名单），过滤空白占位图后静默上传到 FocusGuide，已打开的起始页通过 WebSocket 实时热更新免刷新生效。
   - 点击扩展弹窗里的 **「从 Edge 同步缺失图标」**，可直接从浏览器原生 `/_favicon/` 数据库一键补齐所有访问过的历史书签图标（自动识别并跳过浏览器默认地球占位图，无图标站点稳稳显示高对比度首字母）。

## 安装步骤（30 秒完成）

1. 打开 Edge 浏览器访问 `edge://extensions`（Chrome 访问 `chrome://extensions`）。
2. 打开左侧或右上角的 **「开发人员模式」**。
3. 点击 **「加载解压缩的扩展」**，选中本仓库的 `extension/` 目录（或从 GitHub Release 下载解压的 `focusguide-extension` 文件夹）。
4. 新建一个标签页（或点击工具栏扩展图标），输入你的 FocusGuide 地址（如 `https://guide.svc.molirain.com:8443`）保存即可：
   - 如果你在同浏览器中已解锁过 FocusGuide 管理员，密码可直接留空（自动复用登录 Cookie）。
   - 点一次弹窗里的 **「从 Edge 同步缺失图标」**，即可把现有书签图标瞬间补齐到服务端。
