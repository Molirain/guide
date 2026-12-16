const STORAGE_KEYS = {
  serverUrl: 'fg_server_url',
  overrideNewTab: 'fg_override_newtab',
};

const card = document.getElementById('setup-card');
const descEl = document.getElementById('setup-desc');
const urlInput = document.getElementById('nt-server-url');
const pwdInput = document.getElementById('nt-password');
const msgEl = document.getElementById('nt-msg');
const saveBtn = document.getElementById('nt-save-btn');

const params = new URLSearchParams(window.location.search);
const forceSetup = params.get('setup') === '1';

function showMsg(text, tone = 'info') {
  msgEl.textContent = text;
  msgEl.className = `status-msg ${tone}`;
  msgEl.hidden = false;
}

async function init() {
  const data = await chrome.storage.local.get([STORAGE_KEYS.serverUrl, STORAGE_KEYS.overrideNewTab]);
  const serverUrl = String(data[STORAGE_KEYS.serverUrl] || '').trim();
  const overrideNewTab = data[STORAGE_KEYS.overrideNewTab] !== false;

  if (serverUrl && overrideNewTab && !forceSetup) {
    // Instant top-level navigation preserves Service Worker, HttpOnly Cookies, mTLS & hotkeys.
    window.location.replace(serverUrl);
    return;
  }

  urlInput.value = serverUrl;
  if (serverUrl && !overrideNewTab && !forceSetup) {
    descEl.textContent = '当前已暂停新标签页自动跳转。你可以直接打开 FocusGuide，或在下方重新开启接管。';
    saveBtn.textContent = '开启接管并打开 FocusGuide';
  }
  card.classList.add('visible');
  urlInput.focus();
}

saveBtn.addEventListener('click', async () => {
  const serverUrl = urlInput.value.trim();
  if (!serverUrl) {
    showMsg('请输入 FocusGuide 地址，例如 https://guide.svc.molirain.com:8443', 'error');
    return;
  }
  saveBtn.disabled = true;
  showMsg('正在连接并校验 FocusGuide 服务…', 'info');

  try {
    const res = await chrome.runtime.sendMessage({
      type: 'SAVE_CONFIG',
      serverUrl,
      password: pwdInput.value.trim(),
      overrideNewTab: true,
      autoSyncIcons: true,
    });
    if (!res?.ok) {
      showMsg(res?.error || '连接失败，请检查地址与网络', 'error');
      saveBtn.disabled = false;
      return;
    }
    window.location.replace(res.serverUrl);
  } catch (err) {
    showMsg(err?.message || '连接失败', 'error');
    saveBtn.disabled = false;
  }
});

urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveBtn.click();
});
pwdInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveBtn.click();
});

void init();
