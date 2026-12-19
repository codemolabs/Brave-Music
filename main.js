const { app, components, BrowserWindow, ipcMain, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const backend = require('./backend');

const SHARED_PARTITION = 'persist:bravemusic';
const CHROME_FULL_VERSION = process.versions.chrome || '156.0.8078.109';
const CHROME_PLATFORM_TOKEN = process.platform === 'win32'
  ? 'Windows NT 10.0; Win64; x64'
  : `X11; Linux ${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`;
const CHROME_USER_AGENT = `Mozilla/5.0 (${CHROME_PLATFORM_TOKEN}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`;

function isGoogleAuthRequestUrl(targetUrl) {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    return (
      host === 'accounts.google.com' ||
      host.startsWith('accounts.google.') ||
      host === 'accounts.youtube.com' ||
      host.startsWith('myaccount.google.') ||
      host === 'consent.google.com'
    );
  } catch (e) {
    return false;
  }
}

// Enforce single instance lock: prevent opening duplicate separate app instances
if (app) {
  const gotSingleInstanceLock = app.requestSingleInstanceLock();
  if (!gotSingleInstanceLock) {
    console.log('[Main] Another instance of Brave Music is already running. Focusing existing instance and quitting.');
    app.quit();
    process.exit(0);
  }

  app.on('second-instance', (event, commandLine, workingDirectory) => {
    // When clicked again in dock or launcher, focus existing window
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // Explicitly identify app name & desktop WMClass to group with installed .desktop launcher
  app.name = 'brave-music';
  if (typeof app.setName === 'function') {
    app.setName('brave-music');
  }
  if (typeof app.setAppUserModelId === 'function') {
    app.setAppUserModelId('brave-music');
  }
  // Use the embedded Chromium build's version without the Electron product suffix.
  app.userAgentFallback = CHROME_USER_AGENT;
}

function isAuthUrl(targetUrl) {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  const lower = targetUrl.toLowerCase();
  return lower.includes('accounts.google.') ||
         lower.includes('accounts.youtube.') ||
         lower.includes('myaccount.google.') ||
         lower.includes('apis.google.') ||
         lower.includes('oauth2.googleapis.') ||
         lower.includes('identitytoolkit.googleapis.') ||
         lower.includes('securetoken.googleapis.') ||
         lower.includes('play.google.com') ||
         lower.includes('clients6.google.com') ||
         lower.includes('gstatic.com') ||
         lower.includes('google.com/recaptcha') ||
         lower.includes('recaptcha.net') ||
         lower.includes('consent.google.com') ||
         lower.includes('/servicelogin') ||
         lower.includes('/signin') ||
         lower.includes('/v3/signin') ||
         lower.includes('/identifier') ||
         lower.includes('/challenge') ||
         lower.includes('/oauth') ||
         lower.includes('/auth/') ||
         lower.includes('appleid.apple.com') ||
         (lower.includes('facebook.com') && lower.includes('login')) ||
         (lower.includes('spotify.com') && (lower.includes('/login') || lower.includes('/signup') || lower.includes('/authorize')));
}

// Capability-Based & Hardened In-App Sign-In Window Manager
let interactiveAuthWindow = null;

function closeInteractiveAuthWindow() {
  if (interactiveAuthWindow && !interactiveAuthWindow.isDestroyed()) {
    try { interactiveAuthWindow.close(); } catch (e) {}
  }
  interactiveAuthWindow = null;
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
      interactiveAuthWindow.show();
      interactiveAuthWindow.focus();
      interactiveAuthWindow.loadURL(startUrl);
    } catch (e) {}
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
    icon: fs.existsSync(path.join(__dirname, 'src', 'assets', 'app-icon.png'))
      ? path.join(__dirname, 'src', 'assets', 'app-icon.png')
      : path.join(__dirname, 'src', 'assets', 'app-icon.svg')
  });
  authWin.webContents.setUserAgent(CHROME_USER_AGENT);

  interactiveAuthWindow = authWin;

  authWin.webContents.on('did-finish-load', async () => {
    if (normalizedService === 'spotify') {
      try {
        const current = authWin.webContents.getURL() || '';
        if (current.startsWith('https://open.spotify.com')) {
          const cookies = await session.fromPartition(SHARED_PARTITION).cookies.get({ url: 'https://open.spotify.com' });
          if (cookies.some((cookie) => cookie.name === 'sp_dc')) {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('auth-sync-completed', { service: 'spotify', count: 1 });
            }
            setTimeout(() => {
              if (interactiveAuthWindow === authWin && !authWin.isDestroyed()) authWin.close();
            }, 400);
          }
        }
      } catch (_) {}
    }
    try {
      const current = authWin.webContents.getURL() || '';
      const ytmDevtoolsAuthService = require('./backend/services/YTMDevtoolsAuthService');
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
          mainWindow.webContents.send('auth-sync-completed', { service: normalizedService, count: normalizedService === 'spotify' ? mem.spotifyCount : mem.ytmCount });
        }
        setTimeout(() => {
          if (interactiveAuthWindow === authWin) closeInteractiveAuthWindow();
        }, 350);
      }
    } catch (e) {}
  });

  authWin.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
    if (!popupUrl) return { action: 'deny' };
    if (isAuthUrl(popupUrl) || popupUrl.includes('youtube.com') || popupUrl.includes('spotify.com') || popupUrl.includes('google.')) {
      authWin.loadURL(popupUrl);
      return { action: 'deny' };
    }
    shell.openExternal(popupUrl);
    return { action: 'deny' };
  });

  authWin.on('closed', () => {
    if (interactiveAuthWindow === authWin) {
      interactiveAuthWindow = null;
    }
    if (typeof onClosed === 'function') {
      try { onClosed(); } catch (e) {}
    }
  });

  authWin.loadURL(startUrl).catch((err) => {
    console.warn('[Main] Auth window load warning:', err.message);
  });

  return authWin;
}

function openLoginModal(authUrl, callerContents) {
  const service = (authUrl && authUrl.includes('spotify')) ? 'spotify' : 'youtube';

  // Notify frontend to display the capability Auth Modal
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('auth-browser-opened', {
      url: authUrl,
      service
    });
  }
}

// CastLabs' component updater installs and maintains the Widevine CDM from its
// configured source. The app never copies a CDM from another browser profile.

let mainWindow = null;
let widevineStatus = { attempted: false, ready: false, error: null };

function createWindow() {
  mainWindow = new BrowserWindow({
    title: 'Brave Music',
    width: 1360,
    height: 840,
    minWidth: 400,
    minHeight: 500,
    frame: false,
    backgroundColor: '#07080c',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: true,
      sandbox: true
    },
    icon: fs.existsSync(path.join(__dirname, 'src', 'assets', 'app-icon.png'))
      ? path.join(__dirname, 'src', 'assets', 'app-icon.png')
      : path.join(__dirname, 'src', 'assets', 'app-icon.svg')
  });

  // Initialize modular backend services & IPC
  backend.init({ mainWindow });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.webContents.on('did-finish-load', () => {
    console.log('[Main] App interface loaded.');
    mainWindow.webContents.send('widevine-status', { ...widevineStatus });
  });
  mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[Main] App interface failed to load (${code}): ${description} ${url}`);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Main] App renderer exited:', details);
  });

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    console.log(`[Renderer Console] ${message} (${sourceId}:${line})`);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

// Web Contents Creation Handler: intercept window.open in webviews and popup windows
app.on('web-contents-created', (event, contents) => {
  console.log('[App] web-contents-created:', contents.getType(), contents.id);
  const musicSession = session.fromPartition(SHARED_PARTITION);

  // Keep the runtime's native browser identity.

  if (contents.getType() === 'webview') {
    contents.setUserAgent(CHROME_USER_AGENT);
    contents.on('console-message', (e, level, message) => {
      console.log(`[Webview Console] ${message}`);
    });
    contents.on('did-fail-load', (e, errorCode, errorDescription, validatedURL) => {
      console.log(`[Webview Fail Load] ${validatedURL}: ${errorDescription} (${errorCode})`);
    });
    contents.on('did-finish-load', () => {
      const currentUrl = contents.getURL() || '';
      console.log(`[Webview Finished Load] ${currentUrl}`);
      const lowerUrl = currentUrl.toLowerCase();
      if (lowerUrl.includes('accounts.google.') && (lowerUrl.includes('/signin/rejected') || lowerUrl.includes('/v3/signin/rejected'))) {
        console.log('[Main] Google rejected embedded webview sign-in. Recovering webview and opening hardened Sign-In window.');
        try {
          contents.loadURL('https://music.youtube.com');
        } catch (e) {}
        openInteractiveAuthWindow({ service: 'youtube' });
        return;
      }
      try {
        const ytmDevtoolsAuthService = require('./backend/services/YTMDevtoolsAuthService');
        if (typeof ytmDevtoolsAuthService.syncFromBrowserMemory === 'function') {
          ytmDevtoolsAuthService.syncFromBrowserMemory().catch(() => {});
        }
      } catch (e) {}
    });
    // Intercept window.open calls from inside Spotify or YouTube
    contents.setWindowOpenHandler(({ url }) => {
      try {
        if (!url || typeof url !== 'string') return { action: 'deny' };
        const lower = url.toLowerCase();

        // 1. Completely suppress Spotify desktop protocol, fallback getapp, and support redirections
        if (
          lower.startsWith('spotify:') ||
          lower.includes('support.spotify.com') ||
          lower.includes('fallback=getapp') ||
          lower.includes('app_open_trigger') ||
          lower.includes('spotify.com/redirect') ||
          lower.includes('spotify.com/download') ||
          lower.includes('spclient.wg.spotify.com')
        ) {
          console.log('[Main] Suppressed Spotify playback/app window.open:', url);
          return { action: 'deny' };
        }

        // 2. Intercept OAuth / authentication popups into our hardened top-level Sign-In window
        if (isAuthUrl(url)) {
          openInteractiveAuthWindow({
            service: lower.includes('spotify') ? 'spotify' : 'youtube',
            url
          });
          return { action: 'deny' };
        }

        const parsed = new URL(url);

        // 3. Keep in-app navigation for legitimate web player pages
        if (
          (parsed.hostname === 'open.spotify.com' || parsed.hostname === 'music.youtube.com') &&
          !url.includes('fallback=getapp') &&
          !url.includes('app_open_trigger')
        ) {
          contents.loadURL(url);
          return { action: 'deny' };
        }

        // 4. External links (e.g., terms, privacy policy, external artist links) open in default system browser
        if (!lower.includes('spotify.com') && !lower.includes('youtube.com')) {
          shell.openExternal(url);
        }
      } catch (e) {
        console.warn('[Main] Window open handler caught:', e.message);
      }
      return { action: 'deny' };
    });

    // Intercept in-place navigations inside webviews so Google/Spotify logins open cleanly in a top-level hardened window
    contents.on('will-navigate', (e, reqUrl) => {
      if (!reqUrl || typeof reqUrl !== 'string') return;
      const lower = reqUrl.toLowerCase();

      // Block desktop protocol and support/getapp redirects
      if (
        lower.startsWith('spotify:') ||
        lower.includes('support.spotify.com') ||
        lower.includes('fallback=getapp') ||
        lower.includes('app_open_trigger')
      ) {
        e.preventDefault();
        console.log('[Main] Blocked webview navigation to:', reqUrl);
        return;
      }

      // Route Google / Spotify account login navigations out of <webview> (prevents embedded browser rejection)
      if (
        !lower.includes('/logout') &&
        (isGoogleAuthRequestUrl(reqUrl) ||
          (lower.includes('accounts.spotify.com') && (lower.includes('/login') || lower.includes('/authorize'))))
      ) {
        e.preventDefault();
        const svc = lower.includes('spotify') ? 'spotify' : 'youtube';
        console.log(`[Main] Routing webview login navigation (${svc}) into hardened Sign-In window.`);
        openInteractiveAuthWindow({ service: svc, url: reqUrl });
      }
    });
  }
});

// Open the provider's own sign-in page in an app-owned Chromium window.
ipcMain.handle('open-in-app-provider-sign-in', (_event, service) => {
  if (service !== 'spotify') throw new Error('Unknown provider.');
  openInteractiveAuthWindow({ service: 'spotify' });
  return { success: true };
});

ipcMain.handle('read-provider-overlay-source', (event) => {
  if (event.sender.getType() !== 'webview') return '';
  try {
    return fs.readFileSync(path.join(__dirname, 'src', 'js', 'provider-download-overlay.js'), 'utf8');
  } catch (error) {
    console.warn('[Main] Could not read provider download control:', error.message);
    return '';
  }
});

// Window control IPC
ipcMain.handle('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.handle('window-maximize', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  }
});

ipcMain.handle('window-close', () => {
  if (mainWindow) mainWindow.close();
});

ipcMain.handle('open-external', (event, url) => {
  if (url && typeof url === 'string') {
    shell.openExternal(url);
    return { success: true };
  }
  return { success: false };
});

ipcMain.handle('get-platform-info', () => ({
  platform: process.platform,
  isLinux: process.platform === 'linux',
  isMac: process.platform === 'darwin'
}));
ipcMain.handle('get-widevine-status', () => ({ ...widevineStatus }));

ipcMain.handle('set-taskbar-progress', (event, progress) => {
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

// App lifecycle
app.whenReady().then(async () => {
  // Register Widevine before opening the player pages so EME requests see the CDM.
  if (components && typeof components.whenReady === 'function') {
    widevineStatus = { attempted: true, ready: false, pending: true, error: null };
    const componentAttempt = components.whenReady().then(() => {
      widevineStatus = { attempted: true, ready: true, pending: false, error: null };
      console.log('[Main] Widevine components ready:', components.status());
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('widevine-status', { ...widevineStatus });
    }).catch((err) => {
      widevineStatus = { attempted: true, ready: false, pending: false, error: err.message };
      console.warn('[Main] Widevine component install notice:', err.message);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('widevine-status', { ...widevineStatus });
    });
    let timeout;
    await Promise.race([componentAttempt, new Promise((resolve) => { timeout = setTimeout(resolve, 12000); })]);
    clearTimeout(timeout);
  } else {
    widevineStatus = { attempted: true, ready: false, pending: false, error: 'This Chromium runtime has no Widevine updater.' };
  }

  // Configure shared browser storage partition for both YouTube Music & Spotify
  try {
    const s = session.fromPartition(SHARED_PARTITION);
    s.setUserAgent(CHROME_USER_AGENT);

    // Register the ad and tracker filter across the provider session
    const shieldsPreloadPath = path.join(__dirname, 'src', 'js', 'webview-shields.js');
    if (typeof s.registerPreloadScript === 'function') {
      try {
        s.registerPreloadScript({ id: 'brave-shields-preload', type: 'frame', filePath: shieldsPreloadPath });
        console.log('[Main] Registered Brave Shields session preload');
      } catch (err) {
        console.warn('[Main] Fallback to setPreloads:', err.message);
        if (typeof s.setPreloads === 'function') {
          s.setPreloads([shieldsPreloadPath]);
        }
      }
    } else if (typeof s.setPreloads === 'function') {
      s.setPreloads([shieldsPreloadPath]);
    }

    // Keep Chromium-generated client hints alongside the matching runtime UA.
    // Auto-grant mediaKeySystem for Widevine DRM and audio/video playback
    s.setPermissionRequestHandler((webContents, permission, callback) => {
      const allowed = ['mediaKeySystem', 'media', 'audioCapture', 'notifications', 'pointerLock'];
      callback(allowed.includes(permission));
    });
  } catch (e) {
    console.warn('[Main] Session config warning for', SHARED_PARTITION, e.message);
  }

  // Restore persisted authentic YouTube Music session and bind hardened Sign-In window launcher
  try {
    const ytmDevtoolsAuthService = require('./backend/services/YTMDevtoolsAuthService');
    ytmDevtoolsAuthService.registerInteractiveAuthLauncher({
      open: openInteractiveAuthWindow,
      close: closeInteractiveAuthWindow
    });
    const restored = await ytmDevtoolsAuthService.loadPersistedSession();
    if (restored) {
      console.log('[Main] Restored active YouTube Music session into persist:bravemusic partition.');
    }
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
