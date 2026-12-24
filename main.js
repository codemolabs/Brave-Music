const { app, components, BrowserWindow, dialog, ipcMain, protocol, shell, session, Menu, screen } = require('electron');
const path = require('path');
const fs = require('fs');
if (app) {
  try {
    app.setPath('userData', path.join(app.getPath('appData'), 'brave-music'));
  } catch (_) {}
}
if (protocol && typeof protocol.registerSchemesAsPrivileged === 'function') {
  try {
    protocol.registerSchemesAsPrivileged([
      {
        scheme: 'brave-shield',
        privileges: {
          standard: true,
          secure: true,
          bypassCSP: true,
          supportFetchAPI: true,
          stream: true,
          corsEnabled: true,
        },
      },
    ]);
  } catch (_) {}
}
const backend = require('./backend');
const appConfig = require('./backend/config/appConfig');
const braveShieldsRules = require('./backend/services/BraveShieldsRules');
const permissionPolicy = require('./backend/services/PermissionPolicy');

const SHARED_PARTITION = 'persist:bravemusic';
const CHROME_FULL_VERSION = process.versions.chrome || '156.0.8078.109';
const CHROME_PLATFORM_TOKEN = process.platform === 'win32'
  ? 'Windows NT 10.0; Win64; x64'
  : `X11; Linux ${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`;
const CHROME_USER_AGENT = `Mozilla/5.0 (${CHROME_PLATFORM_TOKEN}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`;

const DEFAULT_BROWSER_SETTINGS = {
  zoomLevel: 1.0,
  audioOutput: 'allow',
  videoPlayback: true,
  autoplay: true,
  inlineMedia: true,
  fullscreenEnabled: true,
  microphone: 'ask',
  camera: 'ask',
  location: 'ask',
  notifications: 'ask',
  clipboard: true,
  popups: true,
  cookiesPolicy: 'all',
  trackingProtection: true,
  localStorage: true,
  webgl: true,
  webrtc: true,
  encryptedMedia: true,
  smoothScrolling: true,
  hardwareAcceleration: 'on_demand',
};

function readSettingsFile() {
  try {
    if (fs.existsSync(appConfig.paths.settingsFile)) {
      return JSON.parse(fs.readFileSync(appConfig.paths.settingsFile, 'utf-8')) || {};
    }
  } catch (_) {}
  return {};
}

function writeSettingsFile(obj) {
  try {
    fs.mkdirSync(path.dirname(appConfig.paths.settingsFile), { recursive: true });
    fs.writeFileSync(appConfig.paths.settingsFile, JSON.stringify(obj, null, 2), 'utf-8');
  } catch (e) {
    console.warn('[Main] Settings save notice:', e.message);
  }
}

let browserSettings = { ...DEFAULT_BROWSER_SETTINGS, ...(readSettingsFile().browserPermissions || {}) };

function saveBrowserSettings(next) {
  browserSettings = { ...DEFAULT_BROWSER_SETTINGS, ...(next || {}) };
  const fileObj = readSettingsFile();
  fileObj.browserPermissions = browserSettings;
  writeSettingsFile(fileObj);
  return browserSettings;
}

if (app) {
  const gotSingleInstanceLock = app.requestSingleInstanceLock();
  if (!gotSingleInstanceLock) {
    app.quit();
    process.exit(0);
  }

  // GPU rasterization, Wayland/X11 auto detection & zero-copy media playback
  if (process.platform === 'linux') {
    app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
    app.commandLine.appendSwitch('class', 'brave-music');
    if (browserSettings.hardwareAcceleration === 'never') {
      app.disableHardwareAcceleration();
    } else {
      app.commandLine.appendSwitch('enable-gpu-rasterization');
      app.commandLine.appendSwitch('ignore-gpu-blocklist');
      app.commandLine.appendSwitch(
        'enable-features',
        'WaylandWindowDecorations,VaapiVideoDecodeLinuxGL,AcceleratedVideoDecodeLinuxGL,CanvasOopRasterization'
      );
      app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
    }
  }

  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // Preserve desktop launcher identity for Brave Music
  app.name = 'Brave Music';
  if (typeof app.setName === 'function') {
    app.setName('Brave Music');
  }
  if (process.platform === 'linux' && typeof app.setDesktopName === 'function') {
    app.setDesktopName('brave-music.desktop');
  }
  if (typeof app.setAppUserModelId === 'function') {
    app.setAppUserModelId('brave-music');
  }
  app.userAgentFallback = CHROME_USER_AGENT;
}

function isGoogleAuthRequestUrl(targetUrl) {
  return braveShieldsRules.isGoogleAuthUrl(targetUrl);
}

function isAuthUrl(targetUrl) {
  return braveShieldsRules.isAuthUrl(targetUrl);
}

let interactiveAuthWindow = null;

function closeInteractiveAuthWindow() {
  if (interactiveAuthWindow && !interactiveAuthWindow.isDestroyed()) {
    try { interactiveAuthWindow.close(); } catch (_) {}
  }
  interactiveAuthWindow = null;
}

function getAppIconPath() {
  const pngPath = path.join(__dirname, 'src', 'assets', 'app-icon.png');
  return fs.existsSync(pngPath) ? pngPath : path.join(__dirname, 'src', 'assets', 'app-icon.svg');
}

function canUseExternalCdpBrowser() {
  try {
    return require('./backend/services/YTMDevtoolsAuthService').hasExternalCdpBrowser();
  } catch (_) {
    return false;
  }
}

function openInteractiveAuthWindow({ service = 'youtube', url = '', onClosed = null } = {}) {
  const normalizedService = (service || '').toLowerCase() === 'spotify' ? 'spotify' : 'youtube';
  const startUrl = url || (
    normalizedService === 'spotify'
      ? 'https://accounts.spotify.com/en/login?continue=https%3A%2F%2Fopen.spotify.com%2F'
      : 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F'
  );

  if (interactiveAuthWindow && !interactiveAuthWindow.isDestroyed()) {
    try {
      if (typeof onClosed === 'function') {
        if (!Array.isArray(interactiveAuthWindow._onClosedCallbacks)) {
          interactiveAuthWindow._onClosedCallbacks = [];
        }
        interactiveAuthWindow._onClosedCallbacks.push(onClosed);
      }
      interactiveAuthWindow.show();
      interactiveAuthWindow.focus();
      interactiveAuthWindow.loadURL(startUrl);
    } catch (_) {}
    return interactiveAuthWindow;
  }

  const authWin = new BrowserWindow({
    title: `Brave Music — ${normalizedService === 'spotify' ? 'Spotify' : 'YouTube Music'} Sign In`,
    width: 540,
    height: 700,
    minWidth: 420,
    minHeight: 540,
    parent: (mainWindow && !mainWindow.isDestroyed()) ? mainWindow : undefined,
    autoHideMenuBar: true,
    backgroundColor: '#0b0d13',
    webPreferences: {
      partition: SHARED_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    },
    icon: getAppIconPath()
  });
  authWin._onClosedCallbacks = typeof onClosed === 'function' ? [onClosed] : [];
  authWin.webContents.setUserAgent(CHROME_USER_AGENT);
  interactiveAuthWindow = authWin;

  const checkAuthCompletion = async () => {
    try {
      const current = authWin.webContents.getURL() || '';
      const s = session.fromPartition(SHARED_PARTITION);
      const ytmDevtoolsAuthService = require('./backend/services/YTMDevtoolsAuthService');
      if (normalizedService === 'spotify' && current.startsWith('https://open.spotify.com')) {
        const cookies = await s.cookies.get({ url: 'https://open.spotify.com' });
        if (cookies.some((cookie) => cookie.name === 'sp_dc')) {
          await ytmDevtoolsAuthService.syncFromBrowserMemory('spotify').catch(() => {});
          ytmDevtoolsAuthService.saveUserAccount('spotify', {
            name: 'Spotify Account',
            email: 'Active Spotify Session',
            authenticated: true,
            source: 'secure-window'
          });
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('auth-sync-completed', { service: 'spotify', count: cookies.length });
          }
          setTimeout(() => {
            if (interactiveAuthWindow === authWin && !authWin.isDestroyed()) authWin.close();
          }, 600);
          return;
        }
      }
      const mem = await ytmDevtoolsAuthService.syncFromBrowserMemory(normalizedService);
      const isDone = normalizedService === 'spotify' ? mem.spotify : mem.ytm;
      const landedHome = normalizedService === 'spotify'
        ? current.startsWith('https://open.spotify.com')
        : (current.startsWith('https://music.youtube.com') || current.startsWith('https://www.youtube.com'));

      if (isDone && landedHome) {
        ytmDevtoolsAuthService.saveUserAccount(normalizedService, {
          name: normalizedService === 'spotify' ? 'Spotify Account' : 'YouTube Music Account',
          email: normalizedService === 'spotify' ? 'Active Spotify Session' : 'Active Google Session',
          authenticated: true,
          source: 'secure-window'
        });
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('auth-sync-completed', {
            service: normalizedService,
            count: normalizedService === 'spotify' ? mem.spotifyCount : mem.ytmCount
          });
        }
        setTimeout(() => {
          if (interactiveAuthWindow === authWin) closeInteractiveAuthWindow();
        }, 450);
      }
    } catch (_) {}
  };

  const maybeHandoffGoogleAuth = (e, reqUrl) => {
    if (!reqUrl || typeof reqUrl !== 'string') return false;
    const lower = reqUrl.toLowerCase();
    // Hand off Google login (direct nav or 302 server redirect from Spotify) to non-Electron auth browser.
    if (!lower.includes('/logout') && isGoogleAuthRequestUrl(reqUrl) && canUseExternalCdpBrowser()) {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      closeInteractiveAuthWindow();
      launchPreferredGoogleAuth({ service: normalizedService, url: reqUrl });
      return true;
    }
    return false;
  };

  authWin.webContents.on('did-finish-load', () => {
    const cur = (authWin.webContents.getURL() || '').toLowerCase();
    if (cur.includes('accounts.google.') && (cur.includes('/signin/rejected') || cur.includes('/v3/signin/rejected'))) {
      closeInteractiveAuthWindow();
      if (canUseExternalCdpBrowser()) {
        launchPreferredGoogleAuth({ service: normalizedService });
      } else {
        try {
          require('./backend/services/YTMDevtoolsAuthService')._notify('status', {
            service: normalizedService,
            state: 'error',
            message: 'Google rejected embedded sign-in for this session. Use Emergency Cookies (.json) below, or install the .deb release.'
          });
        } catch (_) {}
      }
      return;
    }
    if (maybeHandoffGoogleAuth(null, authWin.webContents.getURL() || '')) {
      return;
    }
    checkAuthCompletion();
  });
  authWin.webContents.on('did-navigate-in-page', checkAuthCompletion);
  authWin.webContents.on('will-navigate', maybeHandoffGoogleAuth);
  authWin.webContents.on('will-redirect', maybeHandoffGoogleAuth);

  // Preserve window.opener for federated OAuth popups (Continue with Apple / Facebook / Captcha); hand Google off only when external CDP exists.
  authWin.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
    if (!popupUrl) return { action: 'deny' };
    if (!popupUrl.toLowerCase().includes('/logout') && isGoogleAuthRequestUrl(popupUrl) && canUseExternalCdpBrowser()) {
      closeInteractiveAuthWindow();
      launchPreferredGoogleAuth({ service: normalizedService, url: popupUrl });
      return { action: 'deny' };
    }
    if (permissionPolicy.isTrustedBrowserOrigin(popupUrl)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          backgroundColor: '#0b0d13',
          icon: getAppIconPath(),
          webPreferences: {
            partition: SHARED_PARTITION,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
            allowRunningInsecureContent: false
          }
        }
      };
    }
    if (permissionPolicy.isSafeExternalUrl(popupUrl)) {
      shell.openExternal(popupUrl);
    }
    return { action: 'deny' };
  });

  authWin.on('closed', () => {
    if (interactiveAuthWindow === authWin) {
      interactiveAuthWindow = null;
    }
    const callbacks = Array.isArray(authWin._onClosedCallbacks) ? authWin._onClosedCallbacks.splice(0) : [];
    for (const cb of callbacks) {
      if (typeof cb === 'function') {
        try { cb(); } catch (_) {}
      }
    }
  });

  authWin.loadURL(startUrl).catch((err) => {
    console.warn('[Main] Auth window load warning:', err.message);
  });

  return authWin;
}

let mainWindow = null;
let widevineStatus = { attempted: false, ready: false, error: null };

function getWindowStatePayload() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { maximized: false, fullscreen: false, decorated: false, alwaysOnTop: false };
  }
  return {
    maximized: mainWindow.isMaximized(),
    fullscreen: mainWindow.isFullScreen(),
    decorated: false,
    alwaysOnTop: mainWindow.isAlwaysOnTop()
  };
}

function broadcastWindowState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('window-state-changed', getWindowStatePayload());
  }
}

const STANDARD_WIN_WIDTH = 1280;
const STANDARD_WIN_HEIGHT = 800;
const MIN_WIN_WIDTH = 760;
const MIN_WIN_HEIGHT = 560;

function getConstrainedWindowBounds(targetBounds = {}) {
  const fallback = { x: 0, y: 0, width: STANDARD_WIN_WIDTH, height: STANDARD_WIN_HEIGHT };
  let displayArea = fallback;
  try {
    const primary = screen?.getPrimaryDisplay?.()?.workArea;
    if (primary) displayArea = primary;
    if (targetBounds.x !== undefined && targetBounds.y !== undefined && screen?.getDisplayMatching) {
      const refRect = {
        x: Math.round(Number(targetBounds.x) || 0),
        y: Math.round(Number(targetBounds.y) || 0),
        width: Math.max(200, Math.round(Number(targetBounds.width) || STANDARD_WIN_WIDTH)),
        height: Math.max(200, Math.round(Number(targetBounds.height) || STANDARD_WIN_HEIGHT))
      };
      displayArea = screen.getDisplayMatching(refRect)?.workArea || displayArea;
    }
  } catch (_) {}

  const maxW = Math.max(360, displayArea.width || STANDARD_WIN_WIDTH);
  const maxH = Math.max(360, displayArea.height || STANDARD_WIN_HEIGHT);
  const minW = Math.min(MIN_WIN_WIDTH, maxW);
  const minH = Math.min(MIN_WIN_HEIGHT, maxH);
  const width = Math.min(maxW, Math.max(minW, Math.round(Number(targetBounds.width) || STANDARD_WIN_WIDTH)));
  const height = Math.min(maxH, Math.max(minH, Math.round(Number(targetBounds.height) || STANDARD_WIN_HEIGHT)));

  const out = { width, height, minW, minH };
  if (targetBounds.x !== undefined && Number.isFinite(Number(targetBounds.x))) {
    out.x = Math.round(Number(targetBounds.x));
  }
  if (targetBounds.y !== undefined && Number.isFinite(Number(targetBounds.y))) {
    out.y = Math.round(Number(targetBounds.y));
  }
  return out;
}

function applyStandardWindowSize(reqWidth, reqHeight) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  const { width, height } = getConstrainedWindowBounds({ width: reqWidth, height: reqHeight });
  mainWindow.setSize(width, height);
  mainWindow.center();
  broadcastWindowState();
}

function createWindow() {
  const initialBounds = getConstrainedWindowBounds({ width: STANDARD_WIN_WIDTH, height: STANDARD_WIN_HEIGHT });
  mainWindow = new BrowserWindow({
    title: 'Brave Music',
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: initialBounds.minW,
    minHeight: initialBounds.minH,
    frame: false,
    resizable: true,
    center: true,
    backgroundColor: '#07080c',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: true,
      sandbox: true,
      backgroundThrottling: false
    },
    icon: getAppIconPath()
  });

  backend.init({ mainWindow });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.on('maximize', broadcastWindowState);
  mainWindow.on('unmaximize', broadcastWindowState);
  mainWindow.on('enter-full-screen', broadcastWindowState);
  mainWindow.on('leave-full-screen', broadcastWindowState);

  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.send('widevine-status', { ...widevineStatus });
    broadcastWindowState();
  });
  mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[Main] App interface failed to load (${code}): ${description} ${url}`);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Main] App renderer exited:', details);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (permissionPolicy.isSafeExternalUrl(url, { allowMailto: true })) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const expectedProviderPreload = path.resolve(__dirname, 'src', 'js', 'provider-webview-preload.js');
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preloadURL;
    if (webPreferences.preload) {
      let resolvedPreload = '';
      try {
        resolvedPreload = webPreferences.preload.startsWith('file://')
          ? path.resolve(new URL(webPreferences.preload).pathname)
          : path.resolve(webPreferences.preload);
      } catch (_) {}
      if (resolvedPreload !== expectedProviderPreload) {
        delete webPreferences.preload;
      }
    }
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    webPreferences.partition = SHARED_PARTITION;

    const initialSrc = String(params?.src || '');
    if (initialSrc && initialSrc !== 'about:blank' && !permissionPolicy.isTrustedStreamingOrigin(initialSrc)) {
      event.preventDefault();
    }
  });
}

let lastGoogleAuthLaunch = { key: '', at: 0 };

function launchPreferredGoogleAuth({ service = 'youtube', url = '' } = {}) {
  const normalizedService = service === 'spotify' ? 'spotify' : 'youtube';
  const dedupeKey = `${normalizedService}|${url}`;
  const now = Date.now();
  if (lastGoogleAuthLaunch.key === dedupeKey && (now - lastGoogleAuthLaunch.at) < 1800) {
    return;
  }
  lastGoogleAuthLaunch = { key: dedupeKey, at: now };

  const ytmDevtoolsAuthService = require('./backend/services/YTMDevtoolsAuthService');
  const hasRealBrowser = ytmDevtoolsAuthService.hasExternalCdpBrowser();
  if (hasRealBrowser) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('auth-browser-opened', { service: normalizedService });
    }
    ytmDevtoolsAuthService.startCdpLogin(normalizedService, 'auto', url).then((res) => {
      if (res?.success && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('auth-sync-completed', { service: normalizedService, count: res.count || 0 });
      }
    }).catch((err) => {
      console.warn('[Main] Separate browser sign-in notice:', err?.message || err);
    });
    return;
  }
  openInteractiveAuthWindow({ service: normalizedService, url });
}

// Guest Webview & Child OAuth Popups Management
app.on('web-contents-created', (_event, contents) => {
  const cType = contents.getType();
  if (cType === 'webview' || cType === 'window') {
    try { contents.setUserAgent(CHROME_USER_AGENT); } catch (_) {}
  }
  if (cType === 'window') {
    const enforcePopupScope = (e, targetUrl) => {
      if (contents.isDestroyed()) return;
      if (mainWindow && !mainWindow.isDestroyed() && contents === mainWindow.webContents) return;
      if (!targetUrl || targetUrl === 'about:blank') return;
      if (!permissionPolicy.isTrustedBrowserOrigin(targetUrl)) {
        e.preventDefault();
        if (permissionPolicy.isSafeExternalUrl(targetUrl)) {
          shell.openExternal(targetUrl);
        }
      }
    };
    contents.on('will-navigate', enforcePopupScope);
    contents.on('will-redirect', enforcePopupScope);
  }
  if (cType === 'webview') {
    contents.setUserAgent(CHROME_USER_AGENT);
    contents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL) => {
      if (errorCode !== -3) {
        console.log(`[Webview Fail Load] ${validatedURL}: ${errorDescription} (${errorCode})`);
      }
    });

    contents.on('did-finish-load', () => {
      const currentUrl = contents.getURL() || '';
      const lowerUrl = currentUrl.toLowerCase();
      if (lowerUrl.includes('accounts.google.') && (lowerUrl.includes('/signin/rejected') || lowerUrl.includes('/v3/signin/rejected'))) {
        try {
          contents.loadURL('https://music.youtube.com');
        } catch (_) {}
        launchPreferredGoogleAuth({ service: 'youtube' });
        return;
      }
      if (lowerUrl.startsWith('https://open.spotify.com') || lowerUrl.startsWith('https://music.youtube.com')) {
        try {
          const ytmDevtoolsAuthService = require('./backend/services/YTMDevtoolsAuthService');
          if (typeof ytmDevtoolsAuthService.syncFromBrowserMemory === 'function') {
            ytmDevtoolsAuthService.syncFromBrowserMemory().catch(() => {});
          }
        } catch (_) {}
      }
    });

    contents.setWindowOpenHandler(({ url }) => {
      try {
        if (!url || typeof url !== 'string') return { action: 'deny' };
        const action = permissionPolicy.classifyWindowOpenUrl(url, browserSettings);

        if (action === 'deny') {
          return { action: 'deny' };
        }

        if (action === 'google-handoff') {
          const current = contents.getURL() || '';
          const isFromSpotify = current.includes('spotify.com') || url.includes('spotify.com');
          launchPreferredGoogleAuth({
            service: isFromSpotify ? 'spotify' : 'youtube',
            url
          });
          return { action: 'deny' };
        }

        if (action === 'auth-popup') {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              width: 560,
              height: 720,
              autoHideMenuBar: true,
              backgroundColor: '#0b0d13',
              icon: getAppIconPath(),
              webPreferences: {
                partition: SHARED_PARTITION,
                nodeIntegration: false,
                contextIsolation: true,
                sandbox: true,
                webSecurity: true,
                allowRunningInsecureContent: false
              }
            }
          };
        }

        if (action === 'in-tab') {
          contents.loadURL(url);
          return { action: 'deny' };
        }

        // Open non-auth external links safely in the user's system browser rather than inside the signed-in session.
        if (action === 'external-browser' && permissionPolicy.isSafeExternalUrl(url)) {
          shell.openExternal(url);
          return { action: 'deny' };
        }
      } catch (e) {
        console.warn('[Main] Window open handler caught:', e.message);
      }
      return { action: 'deny' };
    });

    // Pop out accounts.google.* top-level navigations & server redirects into separate non-Electron auth browser.
    const handleWebviewGoogleNav = (e, reqUrl) => {
      if (!reqUrl || typeof reqUrl !== 'string') return;
      const lower = reqUrl.toLowerCase();

      if (
        lower.startsWith('spotify:') ||
        lower.includes('support.spotify.com') ||
        lower.includes('fallback=getapp') ||
        lower.includes('app_open_trigger')
      ) {
        e.preventDefault();
        return;
      }

      if (!lower.includes('/logout') && isGoogleAuthRequestUrl(reqUrl)) {
        const current = contents.getURL() || '';
        const isFromSpotify = current.includes('spotify.com') || reqUrl.includes('spotify.com');
        e.preventDefault();
        launchPreferredGoogleAuth({
          service: isFromSpotify ? 'spotify' : 'youtube',
          url: reqUrl
        });
      }
    };
    contents.on('will-navigate', handleWebviewGoogleNav);
    contents.on('will-redirect', handleWebviewGoogleNav);
  }
});

// IPC: Auth & Download Float
ipcMain.handle('open-in-app-provider-sign-in', (_event, service) => {
  if (service !== 'spotify' && service !== 'youtube') throw new Error('Unknown provider.');
  openInteractiveAuthWindow({ service });
  return { success: true };
});

let cachedProviderFonts = null;
function getProviderFontsPayload() {
  if (cachedProviderFonts) return cachedProviderFonts;
  const fontsDir = path.join(__dirname, 'src', 'assets', 'fonts');
  const specs = [
    { weight: '400', file: 'NotoSans-Regular.ttf' },
    { weight: '500', file: 'NotoSans-Medium.ttf' },
    { weight: '600', file: 'NotoSans-SemiBold.ttf' },
    { weight: '700', file: 'NotoSans-Bold.ttf' },
  ];
  cachedProviderFonts = specs.map((spec) => {
    try {
      const buf = fs.readFileSync(path.join(fontsDir, spec.file));
      return { family: 'BraveSans', weight: spec.weight, base64: buf.toString('base64') };
    } catch (_) {
      return null;
    }
  }).filter(Boolean);
  return cachedProviderFonts;
}

ipcMain.handle('read-provider-fonts', (event) => {
  if (event.sender.getType() !== 'webview') return [];
  return getProviderFontsPayload();
});

ipcMain.handle('read-provider-overlay-source', (event) => {
  if (event.sender.getType() !== 'webview') return '';
  try {
    return fs.readFileSync(path.join(__dirname, 'src', 'js', 'provider-download-float.js'), 'utf8');
  } catch (error) {
    console.warn('[Main] Could not read provider download float:', error.message);
    return '';
  }
});

// IPC: Window Controls & Ubuntu Window Options Menu
ipcMain.handle('window-minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
});

ipcMain.handle('window-maximize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    broadcastWindowState();
  }
});

ipcMain.handle('window-close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
});

ipcMain.handle('window-toggle-fullscreen', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setFullScreen(!mainWindow.isFullScreen());
    broadcastWindowState();
  }
  return getWindowStatePayload();
});

ipcMain.handle('window-get-state', () => getWindowStatePayload());

ipcMain.handle('window-get-bounds', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  return mainWindow.getBounds();
});

ipcMain.handle('window-set-bounds', (_event, bounds) => {
  if (!mainWindow || mainWindow.isDestroyed() || !bounds) return false;
  try {
    const safe = getConstrainedWindowBounds(bounds);
    const next = { width: safe.width, height: safe.height };
    if (safe.x !== undefined) next.x = safe.x;
    if (safe.y !== undefined) next.y = safe.y;
    mainWindow.setBounds(next);
    return true;
  } catch (_) {
    return false;
  }
});

ipcMain.handle('show-window-menu', (_event, coords = {}) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const isMax = mainWindow.isMaximized();
  const isFull = mainWindow.isFullScreen();
  const isTop = mainWindow.isAlwaysOnTop();
  const menu = Menu.buildFromTemplate([
    {
      label: isMax ? 'Restore' : 'Maximize',
      click: () => {
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
        broadcastWindowState();
      }
    },
    {
      label: 'Minimize',
      click: () => mainWindow.minimize()
    },
    {
      label: isFull ? 'Exit Full Screen (F11)' : 'Full Screen (F11)',
      click: () => {
        mainWindow.setFullScreen(!isFull);
        broadcastWindowState();
      }
    },
    { type: 'separator' },
    {
      label: 'Always on Top',
      type: 'checkbox',
      checked: isTop,
      click: () => {
        mainWindow.setAlwaysOnTop(!isTop);
        broadcastWindowState();
      }
    },
    {
      label: 'Window Size',
      submenu: [
        {
          label: 'Standard (1280 × 800)',
          click: () => applyStandardWindowSize(1280, 800)
        },
        {
          label: 'Compact (840 × 620)',
          click: () => applyStandardWindowSize(840, 620)
        },
        {
          label: 'Large (1440 × 900)',
          click: () => applyStandardWindowSize(1440, 900)
        }
      ]
    },
    { type: 'separator' },
    {
      label: 'Close',
      click: () => mainWindow.close()
    }
  ]);
  const opts = { window: mainWindow };
  if (Number.isFinite(coords?.x) && Number.isFinite(coords?.y)) {
    opts.x = Math.round(coords.x);
    opts.y = Math.round(coords.y);
  }
  menu.popup(opts);
});

// IPC: Site Permissions & Browser Controls
ipcMain.handle('get-browser-settings', () => ({ ...browserSettings }));

ipcMain.handle('update-browser-settings', (_event, next) => {
  sessionPermissionDecisions.clear();
  return saveBrowserSettings(next);
});

ipcMain.handle('clear-browser-data', async (_event, scope = 'cache') => {
  const s = session.fromPartition(SHARED_PARTITION);
  if (!s) return { success: false };
  if (scope === 'cookies') {
    await s.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers'] });
    return { success: true, scope: 'cookies' };
  }
  await s.clearCache();
  return { success: true, scope: 'cache' };
});

ipcMain.handle('get-browser-driver-status', () => ({
  runtime: `Chromium ${process.versions.chrome || ''}`.trim(),
  widevine: { ...widevineStatus }
}));

ipcMain.handle('open-external', (_event, url) => {
  if (permissionPolicy.isSafeExternalUrl(url, { allowMailto: true })) {
    shell.openExternal(url.trim());
    return { success: true };
  }
  return { success: false, error: 'Unsupported or unsafe external URL.' };
});

ipcMain.handle('get-platform-info', () => ({
  platform: process.platform,
  isLinux: process.platform === 'linux',
  isMac: process.platform === 'darwin'
}));
ipcMain.handle('get-widevine-status', () => ({ ...widevineStatus }));

ipcMain.handle('set-taskbar-progress', (_event, progress) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      const val = typeof progress === 'number' ? progress : -1;
      mainWindow.setProgressBar(val);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
  return { success: false };
});

const sessionPermissionDecisions = new Map();
const pendingPermissionPrompts = new Map();

function getRequestOriginForWebContents(webContents, details = {}) {
  if (details && typeof details.requestingUrl === 'string' && details.requestingUrl) {
    return details.requestingUrl;
  }
  try {
    if (webContents && !webContents.isDestroyed() && typeof webContents.getURL === 'function') {
      return webContents.getURL() || '';
    }
  } catch (_) {}
  return '';
}

async function promptForSitePermission(host, promptKey, label) {
  const decisionKey = `${host}|${promptKey}`;
  if (sessionPermissionDecisions.has(decisionKey)) {
    return sessionPermissionDecisions.get(decisionKey);
  }
  if (pendingPermissionPrompts.has(decisionKey)) {
    return pendingPermissionPrompts.get(decisionKey);
  }

  const promptPromise = (async () => {
    try {
      const parentWin = (mainWindow && !mainWindow.isDestroyed()) ? mainWindow : undefined;
      const result = await dialog.showMessageBox(parentWin, {
        type: 'question',
        title: 'Site Permission Request',
        message: `Allow ${host} to access ${label || promptKey}?`,
        detail: 'Brave Music only prompts for trusted streaming sites. Choosing Deny keeps access disabled.',
        buttons: ['Deny', 'Allow'],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      });
      const allowed = result.response === 1;
      sessionPermissionDecisions.set(decisionKey, allowed);
      return allowed;
    } catch (_) {
      return false;
    } finally {
      pendingPermissionPrompts.delete(decisionKey);
    }
  })();

  pendingPermissionPrompts.set(decisionKey, promptPromise);
  return promptPromise;
}

// App lifecycle
app.whenReady().then(async () => {
  // Fast non-blocking Widevine wait (2.5s cap so cached CDM initializes before first paint without offline stalls)
  if (components && typeof components.whenReady === 'function') {
    widevineStatus = { attempted: true, ready: false, pending: true, error: null };
    const componentAttempt = components.whenReady().then(() => {
      widevineStatus = { attempted: true, ready: true, pending: false, error: null };
      console.log('[Main] Widevine components ready:', components.status());
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('widevine-status', { ...widevineStatus });
    }).catch((err) => {
      widevineStatus = { attempted: true, ready: false, pending: false, error: err.message };
      console.warn('[Main] Widevine component notice:', err.message);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('widevine-status', { ...widevineStatus });
    });
    let timeout;
    await Promise.race([componentAttempt, new Promise((resolve) => { timeout = setTimeout(resolve, 2500); })]);
    clearTimeout(timeout);
  } else {
    widevineStatus = { attempted: true, ready: false, pending: false, error: 'Widevine updater unavailable.' };
  }

  try {
    braveShieldsRules.ensureInitialized({ aggressive: true });

    const mountShieldProtocol = (targetSess) => {
      if (!targetSess || !targetSess.protocol || typeof targetSess.protocol.handle !== 'function') return;
      try {
        targetSess.protocol.handle('brave-shield', (request) => {
          const asset = braveShieldsRules.resolveShieldAsset(request.url);
          if (!asset) {
            return new Response('', { status: 404 });
          }
          return new Response(asset.buffer, {
            status: 200,
            headers: {
              'Content-Type': asset.mimeType || 'text/plain',
              'Cache-Control': 'no-store',
              'Access-Control-Allow-Origin': '*',
            },
          });
        });
        return true;
      } catch (_) {
        return false;
      }
    };

    const s = session.fromPartition(SHARED_PARTITION);
    const mountedShared = mountShieldProtocol(s);
    const mountedDefault = mountShieldProtocol(session.defaultSession);
    if (mountedShared || mountedDefault) {
      braveShieldsRules.setShieldProtocolActive(true);
    }

    s.setUserAgent(CHROME_USER_AGENT);

    const shieldsPreloadPath = path.join(__dirname, 'src', 'js', 'webview-shields.js');
    if (typeof s.registerPreloadScript === 'function') {
      try {
        s.registerPreloadScript({ id: 'brave-shields-preload', type: 'frame', filePath: shieldsPreloadPath });
      } catch (_) {
        if (typeof s.setPreloads === 'function') s.setPreloads([shieldsPreloadPath]);
      }
    } else if (typeof s.setPreloads === 'function') {
      s.setPreloads([shieldsPreloadPath]);
    }

    s.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const origin = getRequestOriginForWebContents(webContents, details);
      const evaluation = permissionPolicy.evaluatePermissionRequest(permission, origin, browserSettings, details);
      if (evaluation.decision === 'allow') {
        callback(true);
        return;
      }
      if (evaluation.decision === 'ask') {
        promptForSitePermission(evaluation.host, evaluation.promptKey, evaluation.label)
          .then((allowed) => callback(Boolean(allowed)))
          .catch(() => callback(false));
        return;
      }
      callback(false);
    });
    if (typeof s.setPermissionCheckHandler === 'function') {
      s.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
        const origin = requestingOrigin || getRequestOriginForWebContents(webContents);
        return permissionPolicy.checkPermission(permission, origin, browserSettings);
      });
    }
    if (session.defaultSession && session.defaultSession !== s) {
      session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
      if (typeof session.defaultSession.setPermissionCheckHandler === 'function') {
        session.defaultSession.setPermissionCheckHandler(() => false);
      }
    }
  } catch (e) {
    console.warn('[Main] Session config warning for', SHARED_PARTITION, e.message);
  }

  try {
    const ytmDevtoolsAuthService = require('./backend/services/YTMDevtoolsAuthService');
    ytmDevtoolsAuthService.registerInteractiveAuthLauncher({
      open: openInteractiveAuthWindow,
      close: closeInteractiveAuthWindow
    });
    await ytmDevtoolsAuthService.loadPersistedSession();
  } catch (err) {
    console.warn('[Main] Startup session restore notice:', err.message);
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  backend.shutdown();
  if (process.platform !== 'darwin') app.quit();
});

process.on('SIGINT', () => {
  backend.shutdown();
  app.quit();
});

process.on('SIGTERM', () => {
  backend.shutdown();
  app.quit();
});
