// FocusGuide Companion — MV3 Background Service Worker
// Features:
// 1. Dynamic right-click context menu ("收藏到 FocusGuide" -> 桌面根目录 & all FocusGuide folders)
// 2. Passive visit-time favicon sync (reads Edge/Chrome native tab.favIconUrl with browser mTLS & proxy)
// 3. One-click backfill from Edge/Chrome native /_favicon/ database with dynamic generic-globe filtering

const STORAGE_KEYS = {
  serverUrl: 'fg_server_url',
  authToken: 'fg_auth_token',
  overrideNewTab: 'fg_override_newtab',
  autoSyncIcons: 'fg_auto_sync_icons',
  folders: 'fg_folders',
  bookmarkedOrigins: 'fg_bookmarked_origins',
  syncedMeta: 'fg_synced_meta',
  lastRefreshAt: 'fg_last_refresh_at',
};

const ALARM_REFRESH = 'fg-refresh-bookmarks';
const SYNC_REFRESH_TTL_MS = 24 * 60 * 60 * 1000; // Re-sync same URL at most once per 24h on visit
const BOOKMARK_STALE_MS = 60 * 1000;

const inFlightOrigins = new Set();
let menuQueue = Promise.resolve();
let defaultGlobeHashPromise = null;

function normalizeServerUrl(raw) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withProto);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

function normalizeOrigin(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

function isHttpUrl(rawUrl) {
  return /^https?:\/\//i.test(String(rawUrl || '').trim());
}

async function getConfig() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.serverUrl,
    STORAGE_KEYS.authToken,
    STORAGE_KEYS.overrideNewTab,
    STORAGE_KEYS.autoSyncIcons,
    STORAGE_KEYS.folders,
    STORAGE_KEYS.bookmarkedOrigins,
    STORAGE_KEYS.syncedMeta,
    STORAGE_KEYS.lastRefreshAt,
  ]);
  return {
    serverUrl: normalizeServerUrl(data[STORAGE_KEYS.serverUrl] || ''),
    authToken: String(data[STORAGE_KEYS.authToken] || ''),
    overrideNewTab: data[STORAGE_KEYS.overrideNewTab] !== false,
    autoSyncIcons: data[STORAGE_KEYS.autoSyncIcons] !== false,
    folders: Array.isArray(data[STORAGE_KEYS.folders]) ? data[STORAGE_KEYS.folders] : [],
    bookmarkedOrigins: Array.isArray(data[STORAGE_KEYS.bookmarkedOrigins]) ? data[STORAGE_KEYS.bookmarkedOrigins] : [],
    syncedMeta: data[STORAGE_KEYS.syncedMeta] && typeof data[STORAGE_KEYS.syncedMeta] === 'object'
      ? data[STORAGE_KEYS.syncedMeta]
      : {},
    lastRefreshAt: Number(data[STORAGE_KEYS.lastRefreshAt] || 0),
  };
}

async function fgFetch(path, options = {}, overrideCfg = null) {
  const cfg = overrideCfg || (await getConfig());
  if (!cfg.serverUrl) {
    const err = new Error('尚未配置 FocusGuide 服务器地址');
    err.code = 'NO_SERVER';
    throw err;
  }

  const headers = new Headers(options.headers || {});
  if (cfg.authToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${cfg.authToken}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(`${cfg.serverUrl}/api/v1${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await resp.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!resp.ok || (parsed && typeof parsed.code === 'number' && parsed.code !== 0)) {
    const err = new Error(parsed?.message || `HTTP ${resp.status}`);
    err.status = resp.status;
    throw err;
  }

  return parsed ? parsed.data : null;
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Computes the exact byte hash of Edge/Chrome's built-in generic missing-favicon globe
 * at runtime so we NEVER upload generic fallback globes for sites that genuinely have no icon.
 */
function getDefaultGlobeHash() {
  if (!defaultGlobeHashPromise) {
    defaultGlobeHashPromise = (async () => {
      try {
        const probeUrl = chrome.runtime.getURL('/_favicon/') +
          '?pageUrl=' + encodeURIComponent('https://nonexistent-focusguide-probe.invalid/') + '&size=64';
        const resp = await fetch(probeUrl);
        if (!resp.ok) return '';
        const buf = await resp.arrayBuffer();
        return await sha256Hex(buf);
      } catch {
        return '';
      }
    })();
  }
  return defaultGlobeHashPromise;
}

/**
 * Rejects empty, HTML error pages, 100% transparent, or pure solid-white blank icons
 * before uploading to FocusGuide so iconless sites cleanly display high-contrast monograms.
 */
async function validateIconBlob(blob) {
  if (!blob || blob.size < 32 || blob.size > 512 * 1024) return false;
  const mime = (blob.type || '').toLowerCase();
  if (mime.includes('text/html') || mime.includes('application/json') || mime.includes('text/plain')) {
    return false;
  }

  if (mime.includes('svg')) {
    const txt = (await blob.text()).trim().toLowerCase();
    return txt.includes('<svg') && !txt.startsWith('<!doctype') && !txt.startsWith('<html');
  }

  if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width < 8 || bitmap.height < 8) {
        bitmap.close();
        return false;
      }
      const canvas = new OffscreenCanvas(24, 24);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.clearRect(0, 0, 24, 24);
        ctx.drawImage(bitmap, 0, 0, 24, 24);
        const pixels = ctx.getImageData(0, 0, 24, 24).data;
        let visible = 0;
        let transparent = 0;
        let nonWhiteVisible = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const a = pixels[i + 3];
          if (a >= 20) {
            visible++;
            if (pixels[i] < 240 || pixels[i + 1] < 240 || pixels[i + 2] < 240) {
              nonWhiteVisible++;
            }
          } else {
            transparent++;
          }
        }
        bitmap.close();
        if (visible <= 2) return false;
        if (transparent === 0 && nonWhiteVisible === 0) return false;
        return true;
      }
      bitmap.close();
      return true;
    } catch {
      // Some multi-frame ICOs may not decode via createImageBitmap; check ICO magic header fallback.
      const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      const isICO = head.length === 4 && head[0] === 0x00 && head[1] === 0x00 && head[2] === 0x01 && head[3] === 0x00;
      return isICO;
    }
  }

  return mime.startsWith('image/');
}

async function downloadFaviconUrl(favIconUrl) {
  if (!favIconUrl) return null;
  if (favIconUrl.startsWith('data:image/')) {
    try {
      const resp = await fetch(favIconUrl);
      const blob = await resp.blob();
      return (await validateIconBlob(blob)) ? blob : null;
    } catch {
      return null;
    }
  }
  if (!isHttpUrl(favIconUrl)) return null;

  for (const creds of ['include', 'omit']) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(favIconUrl, {
        credentials: creds,
        cache: 'force-cache',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) continue;
      const blob = await resp.blob();
      if (await validateIconBlob(blob)) {
        return blob;
      }
    } catch {
      // Try next credentials mode
    }
  }
  return null;
}

/**
 * Reads an icon straight from Edge/Chrome's native /_favicon/ database (same DB as browser favorites),
 * rejecting Edge's generic missing-globe placeholder via SHA-256 fingerprint comparison.
 */
async function readBrowserCachedFavicon(pageUrl) {
  const defaultHash = await getDefaultGlobeHash();
  const origin = normalizeOrigin(pageUrl);
  const targets = [pageUrl];
  if (origin && `${origin}/` !== pageUrl) {
    targets.push(`${origin}/`);
  }

  for (const target of targets) {
    try {
      const url = chrome.runtime.getURL('/_favicon/') +
        '?pageUrl=' + encodeURIComponent(target) + '&size=64';
      const resp = await fetch(url);
      if (!resp.ok) continue;
      const buf = await resp.arrayBuffer();
      if (buf.byteLength < 32) continue;
      if (defaultHash) {
        const hash = await sha256Hex(buf);
        if (hash === defaultHash) {
          continue; // Generic browser missing-globe placeholder -> skip!
        }
      }
      const blob = new Blob([buf], { type: resp.headers.get('content-type') || 'image/png' });
      if (await validateIconBlob(blob)) {
        return blob;
      }
    } catch {
      // Try next URL
    }
  }
  return null;
}

async function uploadIconBlob(targetUrl, blob, cfg = null) {
  const form = new FormData();
  form.append('url', targetUrl);
  form.append('file', blob, 'favicon');
  await fgFetch('/favicon/cache', { method: 'POST', body: form }, cfg);
}

async function syncOriginFromTab(pageUrl, favIconUrl, force = false) {
  const origin = normalizeOrigin(pageUrl);
  if (!origin || !favIconUrl) return false;
  if (inFlightOrigins.has(origin)) return false;

  const cfg = await getConfig();
  if (!cfg.serverUrl) return false;

  const prev = cfg.syncedMeta[origin];
  if (
    !force &&
    prev &&
    prev.favIconUrl === favIconUrl &&
    Date.now() - Number(prev.syncedAt || 0) < SYNC_REFRESH_TTL_MS
  ) {
    return false;
  }

  inFlightOrigins.add(origin);
  try {
    let blob = await downloadFaviconUrl(favIconUrl);
    if (!blob) {
      blob = await readBrowserCachedFavicon(pageUrl);
    }
    if (!blob) return false;

    await uploadIconBlob(origin, blob, cfg);
    const latest = await getConfig();
    const nextMeta = {
      ...latest.syncedMeta,
      [origin]: { favIconUrl, syncedAt: Date.now() },
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.syncedMeta]: nextMeta });
    return true;
  } catch {
    return false;
  } finally {
    inFlightOrigins.delete(origin);
  }
}

function enqueueMenuRebuild(folders, hasServer) {
  menuQueue = menuQueue
    .then(async () => {
      await chrome.contextMenus.removeAll();
      const parentId = 'fg-save-root';
      chrome.contextMenus.create({
        id: parentId,
        title: '收藏到 FocusGuide',
        contexts: ['page', 'link'],
      });

      if (!hasServer) {
        chrome.contextMenus.create({
          id: 'fg-open-setup',
          parentId,
          title: '请先点击扩展图标配置服务器地址…',
          contexts: ['page', 'link'],
        });
        return;
      }

      chrome.contextMenus.create({
        id: 'fg-save-folder:__root__',
        parentId,
        title: '桌面根目录',
        contexts: ['page', 'link'],
      });

      if (folders.length > 0) {
        chrome.contextMenus.create({
          id: 'fg-save-sep',
          parentId,
          type: 'separator',
          contexts: ['page', 'link'],
        });
        for (const folder of folders) {
          chrome.contextMenus.create({
            id: `fg-save-folder:${folder.id}`,
            parentId,
            title: folder.title || '未命名文件夹',
            contexts: ['page', 'link'],
          });
        }
      }
    })
    .catch(() => {
      // Ignore transient contextMenu errors on SW reload
    });
  return menuQueue;
}

async function refreshBookmarksFromServer(overrideCfg = null) {
  const cfg = overrideCfg || (await getConfig());
  if (!cfg.serverUrl) {
    await enqueueMenuRebuild([], false);
    return { ok: false, error: 'NO_SERVER', bookmarks: [], folders: [] };
  }

  try {
    const bookmarks = (await fgFetch('/bookmarks', { method: 'GET' }, cfg)) || [];
    const folders = bookmarks
      .filter((b) => b.type === 'folder')
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
      .map((f) => ({ id: f.id, title: f.title }));

    const originSet = new Set();
    for (const b of bookmarks) {
      if (b.type === 'link' && b.url) {
        const origin = normalizeOrigin(b.url);
        if (origin) originSet.add(origin);
      }
    }

    const bookmarkedOrigins = Array.from(originSet);
    await chrome.storage.local.set({
      [STORAGE_KEYS.folders]: folders,
      [STORAGE_KEYS.bookmarkedOrigins]: bookmarkedOrigins,
      [STORAGE_KEYS.lastRefreshAt]: Date.now(),
    });
    await enqueueMenuRebuild(folders, true);
    return { ok: true, bookmarks, folders, bookmarkedOrigins };
  } catch (err) {
    return {
      ok: false,
      status: err.status || 0,
      error: err.message || '连接失败',
      bookmarks: [],
      folders: cfg.folders,
    };
  }
}

function notifyUser(title, message) {
  try {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title,
      message,
    });
  } catch {
    // Ignore notification permission errors
  }
}

async function saveBookmarkAndIcon({ title, url, parentId, favIconUrl }) {
  const cfg = await getConfig();
  if (!cfg.serverUrl) {
    throw new Error('请先在扩展弹窗中配置 FocusGuide 服务器地址');
  }
  const cleanUrl = String(url || '').trim();
  if (!isHttpUrl(cleanUrl)) {
    throw new Error('仅支持收藏 http/https 网页');
  }
  let cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    try {
      cleanTitle = new URL(cleanUrl).hostname.replace(/^www\./, '');
    } catch {
      cleanTitle = cleanUrl;
    }
  }

  const created = await fgFetch(
    '/bookmarks',
    {
      method: 'POST',
      body: JSON.stringify({
        type: 'link',
        title: cleanTitle,
        url: cleanUrl,
        parent_id: parentId || null,
        icon_type: 'auto',
        icon_value: '',
      }),
    },
    cfg,
  );

  // Immediately upload real icon from the active tab or browser's native /_favicon/ DB
  let iconSynced = false;
  try {
    let blob = favIconUrl ? await downloadFaviconUrl(favIconUrl) : null;
    if (!blob) {
      blob = await readBrowserCachedFavicon(cleanUrl);
    }
    if (blob) {
      await uploadIconBlob(cleanUrl, blob, cfg);
      const origin = normalizeOrigin(cleanUrl);
      if (origin) {
        const latest = await getConfig();
        await chrome.storage.local.set({
          [STORAGE_KEYS.syncedMeta]: {
            ...latest.syncedMeta,
            [origin]: { favIconUrl: favIconUrl || 'browser-db', syncedAt: Date.now() },
          },
        });
      }
      iconSynced = true;
    }
  } catch {
    // Bookmark succeeded even if site has no icon
  }

  await refreshBookmarksFromServer(cfg);
  return { bookmark: created, iconSynced };
}

/**
 * One-click backfill: queries server for missing bookmark icons, then pulls them straight
 * from open tabs and Edge/Chrome's native /_favicon/ database (zero CORS, auto mTLS & proxy).
 */
async function syncMissingIconsNow() {
  const cfg = await getConfig();
  if (!cfg.serverUrl) {
    throw new Error('请先配置 FocusGuide 服务器地址');
  }

  const refreshed = await refreshBookmarksFromServer(cfg);
  if (!refreshed.ok) {
    const err = new Error(refreshed.error || '无法读取书签列表');
    err.status = refreshed.status;
    throw err;
  }

  const autoUrls = [];
  const seen = new Set();
  for (const b of refreshed.bookmarks) {
    if (b.type !== 'link' || !b.url) continue;
    if (b.icon_type === 'url' || b.icon_type === 'upload') continue;
    const origin = normalizeOrigin(b.url);
    if (!origin || seen.has(origin)) continue;
    seen.add(origin);
    autoUrls.push(b.url);
  }

  if (autoUrls.length === 0) {
    return { totalBookmarks: 0, totalMissing: 0, synced: 0, skippedNoIcon: 0, authRequired: false };
  }

  const checkRes = await fgFetch(
    '/favicon/check',
    { method: 'POST', body: JSON.stringify({ urls: autoUrls }) },
    cfg,
  );
  const missingUrls = Array.isArray(checkRes?.missing_urls) ? checkRes.missing_urls : [];
  if (missingUrls.length === 0) {
    return {
      totalBookmarks: autoUrls.length,
      totalMissing: 0,
      synced: 0,
      skippedNoIcon: 0,
      authRequired: false,
    };
  }

  // Index currently open tabs so we get full-resolution favIconUrl whenever available
  const openTabs = await chrome.tabs.query({});
  const openFavMap = new Map();
  for (const t of openTabs) {
    if (t.url && t.favIconUrl) {
      const origin = normalizeOrigin(t.url);
      if (origin && !openFavMap.has(origin)) {
        openFavMap.set(origin, t.favIconUrl);
      }
    }
  }

  let synced = 0;
  let skippedNoIcon = 0;
  let authRequired = false;
  const nextMeta = { ...cfg.syncedMeta };

  for (const url of missingUrls) {
    const origin = normalizeOrigin(url);
    if (!origin) continue;
    // Clear stale local record so future visits also retry if still missing
    delete nextMeta[origin];

    let blob = null;
    const liveFavUrl = openFavMap.get(origin);
    if (liveFavUrl) {
      blob = await downloadFaviconUrl(liveFavUrl);
    }
    if (!blob) {
      blob = await readBrowserCachedFavicon(url);
    }
    if (!blob) {
      skippedNoIcon++;
      continue;
    }

    try {
      await uploadIconBlob(url, blob, cfg);
      nextMeta[origin] = { favIconUrl: liveFavUrl || 'browser-db', syncedAt: Date.now() };
      synced++;
    } catch (err) {
      if (err.status === 401) {
        authRequired = true;
        break;
      }
      skippedNoIcon++;
    }
  }

  await chrome.storage.local.set({ [STORAGE_KEYS.syncedMeta]: nextMeta });
  return {
    totalBookmarks: autoUrls.length,
    totalMissing: missingUrls.length,
    synced,
    skippedNoIcon,
    authRequired,
  };
}

// === Chrome / Edge Event Listeners ===

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_REFRESH, { periodInMinutes: 15 });
  void refreshBookmarksFromServer();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM_REFRESH, { periodInMinutes: 15 });
  void refreshBookmarksFromServer();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_REFRESH) {
    void refreshBookmarksFromServer();
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const menuId = String(info.menuItemId || '');
  if (menuId === 'fg-open-setup') {
    await chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html?setup=1') });
    return;
  }
  if (!menuId.startsWith('fg-save-folder:')) return;

  const folderKey = menuId.slice('fg-save-folder:'.length);
  const parentId = folderKey === '__root__' ? null : folderKey;

  const targetUrl = info.linkUrl || info.pageUrl || tab?.url || '';
  if (!isHttpUrl(targetUrl)) {
    notifyUser('FocusGuide 收藏失败', '当前页面不是可收藏的 http/https 网址');
    return;
  }

  const targetTitle = info.linkUrl
    ? (info.selectionText || '').trim() || new URL(targetUrl).hostname.replace(/^www\./, '')
    : (tab?.title || '').trim();

  const favIconUrl = !info.linkUrl ? tab?.favIconUrl || '' : '';

  try {
    const cfg = await getConfig();
    const folderName = parentId
      ? cfg.folders.find((f) => f.id === parentId)?.title || '分组'
      : '桌面根目录';
    const { bookmark, iconSynced } = await saveBookmarkAndIcon({
      title: targetTitle,
      url: targetUrl,
      parentId,
      favIconUrl,
    });
    notifyUser(
      '已收藏到 FocusGuide',
      `「${bookmark.title}」已保存到 ${folderName}${iconSynced ? '（图标已同步）' : ''}`,
    );
  } catch (err) {
    const msg =
      err.status === 401
        ? '管理员未解锁：请先在 FocusGuide 网页或扩展弹窗登录管理员密码'
        : err.message || '收藏失败';
    notifyUser('FocusGuide 收藏失败', msg);
  }
});

// Passive visit-time favicon sync (just like Edge Favorites!)
chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (!tab?.url || !isHttpUrl(tab.url)) return;
  if (!changeInfo.favIconUrl && changeInfo.status !== 'complete') return;

  const favIconUrl = changeInfo.favIconUrl || tab.favIconUrl || '';
  if (!favIconUrl) return;

  const cfg = await getConfig();
  if (!cfg.serverUrl || !cfg.autoSyncIcons) return;

  const tabOrigin = normalizeOrigin(tab.url);
  if (!tabOrigin) return;

  // Never upload FocusGuide's own icon onto itself unnecessarily
  const serverOrigin = normalizeOrigin(cfg.serverUrl);
  if (tabOrigin === serverOrigin) return;

  let origins = cfg.bookmarkedOrigins;
  // Refresh bookmark set if stale or tab was just opened from FocusGuide
  let openedFromFocusGuide = false;
  if (typeof tab.openerTabId === 'number' && serverOrigin) {
    try {
      const opener = await chrome.tabs.get(tab.openerTabId);
      if (opener?.url && normalizeOrigin(opener.url) === serverOrigin) {
        openedFromFocusGuide = true;
      }
    } catch {
      // Opener tab already closed
    }
  }

  if (
    !origins.includes(tabOrigin) &&
    (openedFromFocusGuide || Date.now() - cfg.lastRefreshAt > BOOKMARK_STALE_MS)
  ) {
    const refreshed = await refreshBookmarksFromServer(cfg);
    if (refreshed.ok) {
      origins = refreshed.bookmarkedOrigins;
    }
  }

  if (!origins.includes(tabOrigin)) return;

  // Force refresh when favIconUrl changed or sync is stale
  void syncOriginFromTab(tab.url, favIconUrl, false);
});

// Message bridge for popup.js & newtab.js
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handle = async () => {
    switch (msg?.type) {
      case 'GET_STATUS': {
        const cfg = await getConfig();
        let connected = false;
        let authStatus = null;
        let bookmarksCount = cfg.bookmarkedOrigins.length;
        let missingCount = 0;

        if (cfg.serverUrl) {
          try {
            authStatus = await fgFetch('/auth/status', { method: 'GET' }, cfg);
            connected = true;
            const refreshed = await refreshBookmarksFromServer(cfg);
            if (refreshed.ok) {
              const linkUrls = refreshed.bookmarks
                .filter((b) => b.type === 'link' && b.url && b.icon_type !== 'url' && b.icon_type !== 'upload')
                .map((b) => b.url);
              bookmarksCount = refreshed.bookmarks.filter((b) => b.type === 'link').length;
              if (linkUrls.length > 0) {
                try {
                  const chk = await fgFetch(
                    '/favicon/check',
                    { method: 'POST', body: JSON.stringify({ urls: linkUrls }) },
                    cfg,
                  );
                  missingCount = Array.isArray(chk?.missing_urls) ? chk.missing_urls.length : 0;
                } catch {
                  missingCount = 0;
                }
              }
            }
          } catch {
            connected = false;
          }
        }

        const latestCfg = await getConfig();
        return {
          ok: true,
          config: {
            serverUrl: latestCfg.serverUrl,
            hasToken: Boolean(latestCfg.authToken),
            overrideNewTab: latestCfg.overrideNewTab,
            autoSyncIcons: latestCfg.autoSyncIcons,
          },
          connected,
          authStatus,
          folders: latestCfg.folders,
          bookmarksCount,
          missingCount,
        };
      }

      case 'SAVE_CONFIG': {
        const nextUrl = normalizeServerUrl(msg.serverUrl);
        if (!nextUrl) {
          return { ok: false, error: '请输入合法的 http:// 或 https:// 服务器地址' };
        }
        let nextToken = msg.clearToken ? '' : (await getConfig()).authToken;
        const password = String(msg.password || '').trim();

        // Test connection and optionally login via /auth/login
        const tempCfg = { serverUrl: nextUrl, authToken: nextToken };
        if (password) {
          const loginRes = await fgFetch(
            '/auth/login',
            { method: 'POST', body: JSON.stringify({ password }) },
            tempCfg,
          );
          if (loginRes?.token) {
            nextToken = loginRes.token;
          }
        }

        const authStatus = await fgFetch('/auth/status', { method: 'GET' }, {
          serverUrl: nextUrl,
          authToken: nextToken,
        });

        await chrome.storage.local.set({
          [STORAGE_KEYS.serverUrl]: nextUrl,
          [STORAGE_KEYS.authToken]: nextToken,
          [STORAGE_KEYS.overrideNewTab]: msg.overrideNewTab !== false,
          [STORAGE_KEYS.autoSyncIcons]: msg.autoSyncIcons !== false,
        });

        await refreshBookmarksFromServer({ serverUrl: nextUrl, authToken: nextToken });
        return { ok: true, serverUrl: nextUrl, authStatus };
      }

      case 'UPDATE_PREFS': {
        const patch = {};
        if (typeof msg.overrideNewTab === 'boolean') {
          patch[STORAGE_KEYS.overrideNewTab] = msg.overrideNewTab;
        }
        if (typeof msg.autoSyncIcons === 'boolean') {
          patch[STORAGE_KEYS.autoSyncIcons] = msg.autoSyncIcons;
        }
        await chrome.storage.local.set(patch);
        return { ok: true };
      }

      case 'ADD_BOOKMARK': {
        const res = await saveBookmarkAndIcon({
          title: msg.title,
          url: msg.url,
          parentId: msg.parentId || null,
          favIconUrl: msg.favIconUrl || '',
        });
        return { ok: true, ...res };
      }

      case 'SYNC_MISSING_ICONS': {
        const stats = await syncMissingIconsNow();
        return { ok: true, stats };
      }

      case 'SYNC_ACTIVE_TAB_ICON': {
        const ok = await syncOriginFromTab(msg.url, msg.favIconUrl, true);
        return { ok };
      }

      default:
        return { ok: false, error: 'unknown message type' };
    }
  };

  handle()
    .then((res) => sendResponse(res))
    .catch((err) =>
      sendResponse({
        ok: false,
        status: err.status || 0,
        error: err.message || '操作失败',
      }),
    );

  return true; // Keep message channel open for async response
});
