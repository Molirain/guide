const connDot = document.getElementById('conn-dot');
const connText = document.getElementById('conn-text');
const globalMsg = document.getElementById('global-msg');

const openHomeBtn = document.getElementById('open-home-btn');
const tabFavicon = document.getElementById('tab-favicon');
const bmTitle = document.getElementById('bm-title');
const tabUrlText = document.getElementById('tab-url-text');
const bmFolder = document.getElementById('bm-folder');
const bmSaveBtn = document.getElementById('bm-save-btn');

const syncStatBadge = document.getElementById('sync-stat-badge');
const syncSummary = document.getElementById('sync-summary');
const syncMissingBtn = document.getElementById('sync-missing-btn');
const syncCurrentBtn = document.getElementById('sync-current-btn');
const optAutoSync = document.getElementById('opt-auto-sync');
const optOverrideNewTab = document.getElementById('opt-override-newtab');

const toggleCfgBtn = document.getElementById('toggle-cfg-btn');
const cfgSummary = document.getElementById('cfg-summary');
const cfgForm = document.getElementById('cfg-form');
const cfgUrl = document.getElementById('cfg-url');
const cfgPwd = document.getElementById('cfg-pwd');
const cfgSaveBtn = document.getElementById('cfg-save-btn');

let activeTab = null;
let currentServerUrl = '';

function setMsg(text, tone = 'info') {
  if (!text) {
    globalMsg.hidden = true;
    return;
  }
  globalMsg.textContent = text;
  globalMsg.className = `status-msg ${tone}`;
  globalMsg.hidden = false;
}

function setConfigExpanded(expanded) {
  cfgForm.hidden = !expanded;
  cfgForm.style.display = expanded ? 'flex' : 'none';
  toggleCfgBtn.textContent = expanded ? '收起' : '修改配置';
}

function populateFolders(folders) {
  const prev = bmFolder.value;
  bmFolder.innerHTML = '<option value="">桌面根目录</option>';
  for (const f of folders || []) {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = f.title || '未命名文件夹';
    bmFolder.appendChild(opt);
  }
  if (prev && Array.from(bmFolder.options).some((o) => o.value === prev)) {
    bmFolder.value = prev;
  }
}

async function refreshStatus() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    if (!res?.ok) {
      connDot.className = 'dot';
      connText.textContent = '未连接';
      return;
    }

    const { config, connected, authStatus, folders, bookmarksCount, missingCount } = res;
    currentServerUrl = config.serverUrl || '';
    cfgUrl.value = currentServerUrl;
    optAutoSync.checked = config.autoSyncIcons !== false;
    optOverrideNewTab.checked = config.overrideNewTab !== false;

    if (!currentServerUrl) {
      connDot.className = 'dot warn';
      connText.textContent = '未配置';
      cfgSummary.textContent = '请填写你的 FocusGuide 起始页地址';
      openHomeBtn.hidden = true;
      setConfigExpanded(true);
      bmSaveBtn.disabled = true;
      syncMissingBtn.disabled = true;
      syncCurrentBtn.disabled = true;
      syncStatBadge.textContent = '--';
      return;
    }

    cfgSummary.textContent = currentServerUrl;
    openHomeBtn.hidden = false;

    if (connected) {
      const unlocked = !authStatus?.auth_required || authStatus?.authenticated;
      connDot.className = unlocked ? 'dot online' : 'dot warn';
      connText.textContent = unlocked ? '已连接' : '只读(需登录)';
      setConfigExpanded(!unlocked && !config.hasToken);
      bmSaveBtn.disabled = !activeTab?.url || !/^https?:\/\//i.test(activeTab.url);
      syncMissingBtn.disabled = false;
      syncCurrentBtn.disabled = !activeTab?.url || !/^https?:\/\//i.test(activeTab.url);

      populateFolders(folders);
      syncStatBadge.textContent = `${bookmarksCount} 书签`;
      syncSummary.textContent =
        missingCount > 0
          ? `发现 ${missingCount} 个站点尚无缓存图标（点击下方一键同步）`
          : '全部书签图标已就绪，访问网站将自动更新';
    } else {
      connDot.className = 'dot';
      connText.textContent = '连接失败';
      setConfigExpanded(true);
      syncStatBadge.textContent = '离线';
      setMsg('无法连接到 FocusGuide 服务器，请检查地址或确认已通过 mTLS/网络访问', 'error');
    }
  } catch (err) {
    connDot.className = 'dot';
    connText.textContent = '异常';
    setMsg(err?.message || '获取状态失败', 'error');
  }
}

async function initPopup() {
  setConfigExpanded(false);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tab || null;
    if (activeTab?.url && /^https?:\/\//i.test(activeTab.url)) {
      bmTitle.value = activeTab.title || '';
      tabUrlText.textContent = activeTab.url;
      if (activeTab.favIconUrl) {
        tabFavicon.src = activeTab.favIconUrl;
      }
      bmSaveBtn.disabled = false;
      syncCurrentBtn.disabled = false;
    } else {
      bmTitle.value = '';
      bmTitle.placeholder = '当前标签页不支持收藏';
      bmTitle.disabled = true;
      tabUrlText.textContent = activeTab?.url || '非 http/https 页面';
      bmSaveBtn.disabled = true;
      syncCurrentBtn.disabled = true;
    }
  } catch {
    bmSaveBtn.disabled = true;
    syncCurrentBtn.disabled = true;
  }

  await refreshStatus();
}

toggleCfgBtn.addEventListener('click', () => {
  setConfigExpanded(cfgForm.hidden);
});

openHomeBtn.addEventListener('click', () => {
  if (currentServerUrl) {
    void chrome.tabs.create({ url: currentServerUrl });
  }
});

cfgSaveBtn.addEventListener('click', async () => {
  const url = cfgUrl.value.trim();
  if (!url) {
    setMsg('请输入服务器地址', 'error');
    return;
  }
  cfgSaveBtn.disabled = true;
  setMsg('正在连接并校验 FocusGuide…', 'info');
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'SAVE_CONFIG',
      serverUrl: url,
      password: cfgPwd.value.trim(),
      overrideNewTab: optOverrideNewTab.checked,
      autoSyncIcons: optAutoSync.checked,
    });
    if (!res?.ok) {
      setMsg(res?.error || '保存失败', 'error');
      return;
    }
    cfgPwd.value = '';
    setMsg('服务器连接成功，右键收藏菜单已同步最新分组', 'success');
    setConfigExpanded(false);
    await refreshStatus();
  } catch (err) {
    setMsg(err?.message || '连接失败', 'error');
  } finally {
    cfgSaveBtn.disabled = false;
  }
});

bmSaveBtn.addEventListener('click', async () => {
  if (!activeTab?.url) return;
  bmSaveBtn.disabled = true;
  setMsg('正在收藏并同步当前页面图标…', 'info');
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'ADD_BOOKMARK',
      title: bmTitle.value.trim() || activeTab.title || '',
      url: activeTab.url,
      parentId: bmFolder.value || null,
      favIconUrl: activeTab.favIconUrl || '',
    });
    if (!res?.ok) {
      const hint =
        res?.status === 401
          ? '管理员未解锁：请先在 FocusGuide 网页解锁，或在下方输入管理员密码'
          : res?.error || '收藏失败';
      setMsg(hint, 'error');
      return;
    }
    setMsg(`已收藏「${res.bookmark?.title || ''}」${res.iconSynced ? '（图标已同步）' : ''}`, 'success');
    await refreshStatus();
  } finally {
    bmSaveBtn.disabled = false;
  }
});

syncMissingBtn.addEventListener('click', async () => {
  syncMissingBtn.disabled = true;
  setMsg('正在从 Edge 本地图标库同步缺失图标…', 'info');
  try {
    const res = await chrome.runtime.sendMessage({ type: 'SYNC_MISSING_ICONS' });
    if (!res?.ok) {
      setMsg(res?.error || '同步失败', 'error');
      return;
    }
    const { totalMissing, synced, skippedNoIcon, authRequired } = res.stats;
    if (authRequired) {
      setMsg('需要管理员权限：请先在 FocusGuide 网页解锁或在下方输入管理员密码', 'error');
    } else if (totalMissing === 0) {
      setMsg('所有书签图标都已缓存，无需补齐', 'success');
    } else {
      setMsg(
        `同步完成：新增 ${synced} 个图标${skippedNoIcon > 0 ? `，${skippedNoIcon} 个未访问或无图标站点保持首字母` : ''}`,
        synced > 0 ? 'success' : 'info',
      );
    }
    await refreshStatus();
  } finally {
    syncMissingBtn.disabled = false;
  }
});

syncCurrentBtn.addEventListener('click', async () => {
  if (!activeTab?.url) return;
  syncCurrentBtn.disabled = true;
  setMsg('正在上传当前标签页真实图标…', 'info');
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'SYNC_ACTIVE_TAB_ICON',
      url: activeTab.url,
      favIconUrl: activeTab.favIconUrl || '',
    });
    if (res?.ok) {
      setMsg('当前网站图标已刷新并实时推送到 FocusGuide', 'success');
      await refreshStatus();
    } else {
      setMsg('当前页面无可用图标（或站点本身无图标），将保持首字母显示', 'info');
    }
  } finally {
    syncCurrentBtn.disabled = false;
  }
});

optAutoSync.addEventListener('change', () => {
  void chrome.runtime.sendMessage({
    type: 'UPDATE_PREFS',
    autoSyncIcons: optAutoSync.checked,
  });
});

optOverrideNewTab.addEventListener('change', () => {
  void chrome.runtime.sendMessage({
    type: 'UPDATE_PREFS',
    overrideNewTab: optOverrideNewTab.checked,
  });
});

void initPopup();
