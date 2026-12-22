(() => {
  const invoke = (cmd, args) => window.__TAURI__?.core?.invoke
    ? window.__TAURI__.core.invoke(cmd, args)
    : Promise.resolve(null);
  const listen = (name, cb) => window.__TAURI__?.event?.listen
    ? window.__TAURI__.event.listen(name, (e) => cb(e?.payload))
    : Promise.resolve(() => {});

  const DEFAULTS = {
    zoomLevel: 1.0,
    audioOutput: 'allow',
    videoPlayback: true,
    autoplay: true,
    inlineMedia: true,
    fullscreenEnabled: true,
    microphone: 'allow',
    camera: 'ask',
    location: 'ask',
    notifications: 'allow',
    clipboard: true,
    popups: true,
    cookiesPolicy: 'all',
    trackingProtection: false,
    localStorage: true,
    webgl: true,
    webrtc: true,
    encryptedMedia: true,
    smoothScrolling: true,
    hardwareAcceleration: 'on_demand',
  };

  let settings = { ...DEFAULTS };
  let currentTab = 'yt-view';
  let activePrompt = null;
  let cookieConfirmTimer = null;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);
  const flashStatus = (msg) => {
    const el = $('toast-line');
    if (!el) return;
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.textContent = ''; }, 1800);
  };

  function updateSiteHeader(tab, url) {
    currentTab = tab || currentTab;
    let host = 'music.youtube.com';
    let sub = 'Tab permissions';
    if (currentTab === 'downloads-view' || currentTab === 'downloads') {
      host = 'Downloads';
      sub = 'Offline library settings';
    } else if (url && url.startsWith('http')) {
      try {
        host = new URL(url).hostname;
      } catch (_) {}
    } else if (currentTab === 'spotify-view' || currentTab === 'spotify') {
      host = 'open.spotify.com';
    }
    $('site-host').textContent = host;
    $('site-sub').textContent = sub;
  }

  function renderSettings(s) {
    settings = { ...DEFAULTS, ...(s || {}) };
    const pct = Math.round((Number(settings.zoomLevel) || 1.0) * 100);
    $('btn-zoom-reset').textContent = `${pct}%`;

    const muted = settings.audioOutput === 'block';
    const muteBtn = $('btn-mute-toggle');
    muteBtn.classList.toggle('is-muted', muted);
    $('mute-label').textContent = muted ? 'Muted' : 'Sound On';
    $('mute-icon').innerHTML = muted
      ? '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line>'
      : '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>';

    $('sw-popups').checked = Boolean(settings.popups);
    $('sw-autoplay').checked = Boolean(settings.autoplay);
    $('sw-video').checked = Boolean(settings.videoPlayback && settings.fullscreenEnabled);
    $('sw-drm').checked = Boolean(settings.encryptedMedia);
    $('sw-clipboard').checked = Boolean(settings.clipboard);
    $('sel-mic').value = settings.microphone || 'allow';
    $('sel-cam').value = settings.camera || 'ask';
    $('sel-loc').value = settings.location || 'ask';
    $('sel-notif').value = settings.notifications || 'allow';
    $('sel-cookies').value = settings.cookiesPolicy || 'all';
    $('sel-hw').value = settings.hardwareAcceleration || 'on_demand';
  }

  async function savePatch(patch, label) {
    const next = { ...settings, ...patch };
    renderSettings(next);
    try {
      const saved = await invoke('update_browser_settings', { settings: next });
      if (saved) renderSettings(saved);
      if (label) flashStatus(label);
    } catch (_) {
      flashStatus('Save failed');
    }
  }

  async function loadDiagnostics() {
    try {
      const diag = await invoke('get_browser_driver_status');
      const yv = diag?.youtubeVideo || {};
      const ready = Boolean(yv.ready);
      $('diag-dot').classList.toggle('warn', !ready);
      const codecStr = yv.gstLibavDetected ? 'Codecs Ready' : 'Standard Codecs';
      $('diag-text').textContent = `WebKitGTK · ${codecStr}`;
    } catch (_) {
      $('diag-text').textContent = 'WebKitGTK · Ready';
    }
  }

  async function hydrateInitialState() {
    try {
      const state = await invoke('get_permissions_popup_state');
      if (state) {
        updateSiteHeader(state.activeTab, state.activeUrl);
      }
    } catch (_) {}
  }

  $('btn-close').addEventListener('click', () => invoke('close_permissions_popup'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') invoke('close_permissions_popup');
  });

  $('btn-reload').addEventListener('click', () => {
    invoke('reload_tab', { tab: currentTab });
    flashStatus('Reloading…');
  });

  $('btn-reset').addEventListener('click', () => savePatch(DEFAULTS, 'Reset'));

  const stepZoom = (d) => {
    const next = Math.min(2.0, Math.max(0.5, Math.round(((settings.zoomLevel || 1) + d) * 100) / 100));
    savePatch({ zoomLevel: next }, `${Math.round(next * 100)}%`);
  };
  $('btn-zoom-out').addEventListener('click', () => stepZoom(-0.1));
  $('btn-zoom-in').addEventListener('click', () => stepZoom(0.1));
  $('btn-zoom-reset').addEventListener('click', () => savePatch({ zoomLevel: 1.0 }, '100%'));

  $('btn-mute-toggle').addEventListener('click', () => {
    const muted = settings.audioOutput === 'block';
    savePatch({ audioOutput: muted ? 'allow' : 'block' }, muted ? 'Sound on' : 'Muted');
  });

  $('sw-popups').addEventListener('change', (e) => savePatch({ popups: e.target.checked }));
  $('sw-autoplay').addEventListener('change', (e) => savePatch({ autoplay: e.target.checked }));
  $('sw-video').addEventListener('change', (e) => savePatch({ videoPlayback: e.target.checked, fullscreenEnabled: e.target.checked }));
  $('sw-drm').addEventListener('change', (e) => savePatch({ encryptedMedia: e.target.checked }));
  $('sw-clipboard').addEventListener('change', (e) => savePatch({ clipboard: e.target.checked }));
  $('sel-mic').addEventListener('change', (e) => savePatch({ microphone: e.target.value }));
  $('sel-cam').addEventListener('change', (e) => savePatch({ camera: e.target.value }));
  $('sel-loc').addEventListener('change', (e) => savePatch({ location: e.target.value }));
  $('sel-notif').addEventListener('change', (e) => savePatch({ notifications: e.target.value }));
  $('sel-cookies').addEventListener('change', (e) => savePatch({ cookiesPolicy: e.target.value }, 'Saved'));
  $('sel-hw').addEventListener('change', (e) => savePatch({ hardwareAcceleration: e.target.value }, 'Saved'));

  $('btn-clear-cache').addEventListener('click', async () => {
    await invoke('clear_browser_data', { scope: 'cache' });
    flashStatus('Cache cleared');
  });

  const clearCookiesBtn = $('btn-clear-cookies');
  clearCookiesBtn.addEventListener('click', async () => {
    if (!clearCookiesBtn.classList.contains('confirm-danger')) {
      clearCookiesBtn.classList.add('confirm-danger');
      clearCookiesBtn.textContent = 'Confirm Clear?';
      clearTimeout(cookieConfirmTimer);
      cookieConfirmTimer = setTimeout(() => {
        clearCookiesBtn.classList.remove('confirm-danger');
        clearCookiesBtn.textContent = 'Clear Cookies';
      }, 3000);
      return;
    }
    clearTimeout(cookieConfirmTimer);
    clearCookiesBtn.classList.remove('confirm-danger');
    clearCookiesBtn.textContent = 'Clear Cookies';
    await invoke('clear_browser_data', { scope: 'cookies' });
    flashStatus('Cookies cleared');
  });

  const answerPrompt = (allow, remember) => {
    if (!activePrompt) return;
    const { id, permission } = activePrompt;
    activePrompt = null;
    $('prompt-banner').hidden = true;
    invoke('respond_permission_prompt', {
      id,
      allow,
      rememberKey: remember ? permission : null,
    }).then(() => invoke('get_browser_settings').then(renderSettings));
  };
  $('btn-perm-block').addEventListener('click', () => answerPrompt(false, true));
  $('btn-perm-once').addEventListener('click', () => answerPrompt(true, false));
  $('btn-perm-allow').addEventListener('click', () => answerPrompt(true, true));

  listen('permissions-popup-state', (payload) => {
    if (!payload) return;
    updateSiteHeader(payload.activeTab, payload.activeUrl);
    if (payload.open) {
      invoke('get_browser_settings').then(renderSettings).catch(() => {});
      loadDiagnostics();
    }
  });

  listen('browser-permission-prompt', (payload) => {
    if (!payload?.id) return;
    activePrompt = payload;
    $('prompt-title').textContent = `${payload.label || 'Permission'} requested`;
    $('prompt-sub').textContent = `${payload.origin || 'This site'} wants access.`;
    $('prompt-banner').hidden = false;
  });

  hydrateInitialState();
  invoke('get_browser_settings').then(renderSettings).catch(() => {});
  loadDiagnostics();
})();
