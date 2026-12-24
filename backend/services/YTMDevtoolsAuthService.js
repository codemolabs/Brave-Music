const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const http = require('http');
const WebSocket = require('ws');
const { SecretVault } = require('./SecretVault');
const getElectron = require('../config/electronBridge');
const electron = getElectron();
const session = electron?.session || null;
const app = electron?.app || null;
const safeStorage = electron?.safeStorage || null;

const SHARED_PARTITION = 'persist:bravemusic';

class YTMDevtoolsAuthService {
  constructor() {
    this.userDataPath = app 
      ? app.getPath('userData') 
      : path.join(process.env.HOME || os.homedir(), '.config', 'brave-music');
    
    if (!fs.existsSync(this.userDataPath)) {
      try { fs.mkdirSync(this.userDataPath, { recursive: true, mode: 0o700 }); } catch (e) {}
    }

    this.vault = new SecretVault({ userDataPath: this.userDataPath, safeStorage });
    this.ytmProfileDir = path.join(this.userDataPath, 'ytm-auth-profile');
    this.spotifyProfileDir = path.join(this.userDataPath, 'spotify-auth-profile');
    this.ytmSessionPath = path.join(this.userDataPath, 'ytmusic_session.json');
    this.spotifySessionPath = path.join(this.userDataPath, 'spotify_session.json');
    this.accountsPath = path.join(this.userDataPath, 'user_accounts.json');
    this.savedSessionPath = this.ytmSessionPath; // Backwards-compatible alias

    this.activeProcess = null;
    this.activeWs = null;
    this.activePollInterval = null;
    this.loginAttemptId = 0;
    this.statusListeners = new Set();
    this.interactiveAuthLauncher = null;
    this.interactiveAuthCloser = null;
  }

  _cleanProfileLocks(profileDir) {
    if (!profileDir || !fs.existsSync(profileDir)) return;
    for (const lockName of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      const lockPath = path.join(profileDir, lockName);
      try {
        const st = fs.lstatSync(lockPath);
        if (st.isSymbolicLink()) {
          let pidAlive = false;
          try {
            const target = fs.readlinkSync(lockPath);
            const parts = String(target).split('-');
            const pid = parseInt(parts[parts.length - 1], 10);
            if (Number.isInteger(pid) && pid > 1) {
              process.kill(pid, 0);
              pidAlive = true;
            }
          } catch (_) {}
          if (!pidAlive) fs.unlinkSync(lockPath);
        }
      } catch (_) {}
    }
  }

  _clearProfileCookies(profileDir) {
    if (!profileDir) return;
    for (const rel of [
      'Default/Cookies', 'Default/Cookies-journal', 'Default/Network/Cookies', 'Default/Network/Cookies-journal',
      'cookies.sqlite', 'cookies.sqlite-wal', 'cookies.sqlite-shm'
    ]) {
      const target = path.join(profileDir, rel);
      try {
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } catch (_) {}
    }
  }

  async _getPartitionSeedCookies(service = 'spotify') {
    if (!session) return [];
    const s = session.fromPartition(SHARED_PARTITION);
    if (!s) return [];
    try {
      const all = await s.cookies.get({});
      const isSpotify = service === 'spotify';
      return all
        .filter((c) => {
          const d = (c.domain || '').toLowerCase();
          return isSpotify
            ? (d.includes('spotify.com') || d.includes('spotifycdn.com') || d.includes('scdn.co'))
            : (d.includes('youtube.com') || d.includes('google.com'));
        })
        .map((c) => {
          const rawSameSite = (c.sameSite || '').toLowerCase();
          let sameSite = undefined;
          if (rawSameSite === 'strict') sameSite = 'Strict';
          else if (rawSameSite === 'lax') sameSite = 'Lax';
          else if (rawSameSite === 'no_restriction') sameSite = 'None';
          const rawDomain = String(c.domain || '').trim();
          const cleanDomain = rawDomain.replace(/^\./, '') || (isSpotify ? 'spotify.com' : 'google.com');
          const cookiePath = c.path || '/';
          const out = {
            url: `${c.secure ? 'https://' : 'http://'}${cleanDomain}${cookiePath}`,
            name: c.name,
            value: c.value,
            domain: c.domain,
            path: cookiePath,
            secure: !!c.secure,
            httpOnly: !!c.httpOnly
          };
          if (sameSite) out.sameSite = sameSite;
          if (c.expirationDate && c.expirationDate > 0) out.expires = c.expirationDate;
          return out;
        });
    } catch (_) {
      return [];
    }
  }

  registerInteractiveAuthLauncher({ open, close } = {}) {
    if (typeof open === 'function') this.interactiveAuthLauncher = open;
    if (typeof close === 'function') this.interactiveAuthCloser = close;
  }

  onStatus(callback) {
    this.statusListeners.add(callback);
    return () => this.statusListeners.delete(callback);
  }

  _notify(type, data) {
    for (const cb of this.statusListeners) {
      try { cb({ type, ...data }); } catch (e) {}
    }
  }

  // Find an available free TCP port
  async getFreePort() {
    return new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.listen(0, '127.0.0.1', () => {
        const port = srv.address().port;
        srv.close(() => resolve(port));
      });
      srv.on('error', reject);
    });
  }

  isExecutableBrowser(bin) {
    if (!bin || typeof bin !== 'string') return false;
    // Cross-snap launchers are denied by AppArmor inside strict Snap confinement.
    if (process.env.SNAP && (bin.startsWith('/snap/') || bin.startsWith('/var/lib/snapd/snap/'))) {
      return false;
    }
    try {
      fs.accessSync(bin, fs.constants.X_OK);
      return true;
    } catch (_) {
      return false;
    }
  }

  getBundledAuthBrowserPath() {
    const candidates = [
      path.join(__dirname, '..', '..', 'auth-browser', 'firefox'),
      path.join(path.dirname(process.execPath), '..', 'auth-browser', 'firefox')
    ];
    for (const candidate of candidates) {
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch (_) {}
    }
    return '';
  }

  hasExternalCdpBrowser() {
    return this.detectBrowsers().length > 0;
  }

  // Detect installed browsers in priority order (cross-platform Windows & Linux)
  detectBrowsers() {
    const list = [];
    const isWin = process.platform === 'win32';
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const progFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

    // Google Chrome
    const chromeCandidates = isWin ? [
      path.join(progFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(progFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')
    ] : [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/google-chrome-beta'
    ];
    for (const bin of chromeCandidates) {
      if (this.isExecutableBrowser(bin)) {
        list.push({ id: 'chrome', kind: 'cdp', name: 'Google Chrome', path: bin });
        break;
      }
    }

    // Brave Browser (prefer native packages over confined Snap before falling back)
    const braveCandidates = isWin ? [
      path.join(progFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(progFilesX86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
    ] : [
      '/usr/bin/brave-browser',
      '/usr/bin/brave',
      '/snap/bin/brave',
      '/var/lib/snapd/snap/bin/brave'
    ];
    for (const bin of braveCandidates) {
      if (this.isExecutableBrowser(bin)) {
        list.push({ id: 'brave', kind: 'cdp', name: 'Brave Browser', path: bin });
        break;
      }
    }

    // Microsoft Edge
    const edgeCandidates = isWin ? [
      path.join(progFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(progFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    ] : [
      '/usr/bin/microsoft-edge',
      '/usr/bin/microsoft-edge-stable'
    ];
    for (const bin of edgeCandidates) {
      if (this.isExecutableBrowser(bin)) {
        list.push({ id: 'edge', kind: 'cdp', name: 'Microsoft Edge', path: bin });
        break;
      }
    }

    // Chromium
    const chromiumCandidates = isWin ? [
      path.join(localAppData, 'Chromium', 'Application', 'chrome.exe'),
      path.join(progFiles, 'Chromium', 'Application', 'chrome.exe')
    ] : [
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium'
    ];
    for (const bin of chromiumCandidates) {
      if (this.isExecutableBrowser(bin)) {
        list.push({ id: 'chromium', kind: 'cdp', name: 'Chromium', path: bin });
        break;
      }
    }

    // Bundled or host Mozilla Firefox (genuine non-Electron browser inside strict Snap confinement)
    const bundledFirefox = this.getBundledAuthBrowserPath();
    if (bundledFirefox) {
      list.push({ id: 'firefox', kind: 'firefox', name: 'Mozilla Firefox', path: bundledFirefox });
    } else {
      const ffCandidates = isWin ? [
        path.join(progFiles, 'Mozilla Firefox', 'firefox.exe'),
        path.join(progFilesX86, 'Mozilla Firefox', 'firefox.exe')
      ] : ['/usr/bin/firefox', '/usr/bin/firefox-esr'];
      for (const bin of ffCandidates) {
        if (this.isExecutableBrowser(bin)) {
          list.push({ id: 'firefox', kind: 'firefox', name: 'Mozilla Firefox', path: bin });
          break;
        }
      }
    }

    return list;
  }

  resolveBrowserBinary(preferredId = 'auto') {
    const detected = this.detectBrowsers();
    if (detected.length === 0) {
      throw new Error('No compatible browser (Google Chrome, Brave, Chromium) found installed on your system.');
    }

    if (preferredId && preferredId !== 'auto') {
      const match = detected.find(b => b.id === preferredId || b.id.includes(preferredId));
      if (match) return match;
    }

    // Default to Google Chrome or Brave
    return detected[0];
  }

  // =========================================================================
  // IN-BROWSER SESSION MEMORY & AUTHENTICATION FLOW
  // =========================================================================

  async syncFromBrowserMemory(targetService = 'all') {
    if (!session) return { ytm: false, spotify: false, ytmCount: 0, spotifyCount: 0 };
    const s = session.fromPartition(SHARED_PARTITION);
    if (!s) return { ytm: false, spotify: false, ytmCount: 0, spotifyCount: 0 };

    let allCookies = [];
    try {
      allCookies = await s.cookies.get({});
    } catch (e) {
      return { ytm: false, spotify: false, ytmCount: 0, spotifyCount: 0 };
    }

    const ytmCookies = allCookies.filter((c) => {
      const d = (c.domain || '').toLowerCase();
      return (
        d.includes('youtube.com') ||
        d.includes('google.com') ||
        d.includes('googleusercontent.com') ||
        d.includes('gstatic.com')
      );
    });

    const spotifyCookies = allCookies.filter((c) => {
      const d = (c.domain || '').toLowerCase();
      return (
        d.includes('spotify.com') ||
        d.includes('spotifycdn.com') ||
        d.includes('scdn.co')
      );
    });

    const ytOnlyCookies = ytmCookies.filter((c) => (c.domain || '').toLowerCase().includes('youtube.com'));
    const hasYtmLogin =
      ytOnlyCookies.some((c) => c.name === 'LOGIN_INFO' || c.name === '__Secure-3PAPISID') ||
      (ytOnlyCookies.some((c) => c.name === 'SAPISID') && ytOnlyCookies.some((c) => c.name === 'SID'));

    const hasSpotifyLogin =
      spotifyCookies.some((c) => c.name === 'sp_dc') ||
      (spotifyCookies.some((c) => c.name === 'sp_key') && spotifyCookies.some((c) => c.name === 'sp_t'));

    const checkYtm = targetService === 'all' || targetService === 'youtube' || targetService === 'ytmusic';
    const checkSpotify = targetService === 'all' || targetService === 'spotify';

    if ((checkYtm && hasYtmLogin) || (checkSpotify && hasSpotifyLogin)) {
      try {
        if (typeof s.cookies.flushStore === 'function') {
          await s.cookies.flushStore();
        }
      } catch (e) {}
    }

    const accounts = this.getSavedAccounts();

    if (checkYtm && hasYtmLogin && ytmCookies.length > 0) {
      try {
        this.vault.writeJson(this.ytmSessionPath, ytmCookies);
      } catch (e) {}
      if (!accounts.youtube || !accounts.youtube.authenticated) {
        this.saveUserAccount('youtube', {
          name: accounts.youtube?.name || 'YouTube Music Account',
          email: accounts.youtube?.email || 'Active Google Session',
          avatar: accounts.youtube?.avatar || '',
          authenticated: true,
          source: 'browser-memory'
        });
      }
    }

    if (checkSpotify && hasSpotifyLogin && spotifyCookies.length > 0) {
      try {
        this.vault.writeJson(this.spotifySessionPath, spotifyCookies);
      } catch (e) {}
      if (!accounts.spotify || !accounts.spotify.authenticated) {
        this.saveUserAccount('spotify', {
          name: accounts.spotify?.name || 'Spotify Account',
          email: accounts.spotify?.email || 'Active Spotify Session',
          avatar: accounts.spotify?.avatar || '',
          authenticated: true,
          source: 'browser-memory'
        });
      }
    }

    return {
      ytm: hasYtmLogin,
      spotify: hasSpotifyLogin,
      ytmCount: ytmCookies.length,
      spotifyCount: spotifyCookies.length
    };
  }

  async startCdpLogin(service = 'youtube', preferredBrowser = 'auto', customUrl = '') {
    this.cancelCdpLogin(undefined, true);
    const attemptId = this.loginAttemptId;
    const normalizedService = (service || 'youtube').toLowerCase() === 'spotify' ? 'spotify' : 'youtube';
    this.activeLoginService = normalizedService;
    const isSpotify = normalizedService === 'spotify';

    const targetUrl = (customUrl && /^https:\/\//i.test(customUrl))
      ? customUrl
      : (isSpotify
        ? 'https://accounts.spotify.com/en/login?continue=https%3A%2F%2Fopen.spotify.com%2F'
        : 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F');

    // Prefer launching a genuine separate browser popup window (Chrome/Brave/Edge/Chromium CDP, or Firefox in Snap) so Google passes trust checks natively.
    const detected = this.detectBrowsers();
    const externalBrowser = detected.find((b) => b.kind === 'cdp' && !b.path.startsWith('/snap/'))
      || detected.find((b) => b.kind === 'cdp')
      || detected[0]
      || null;
    if (preferredBrowser !== 'in-app' && externalBrowser && externalBrowser.kind === 'firefox') {
      return await this._startFirefoxAuthPopup(externalBrowser, normalizedService, targetUrl, attemptId);
    }
    if (preferredBrowser !== 'in-app' && externalBrowser) {
      let cdpConnected = false;
      try {
        const port = await this.getFreePort();
        const profileDir = isSpotify ? this.spotifyProfileDir : this.ytmProfileDir;
        fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
        this._cleanProfileLocks(profileDir);

        // When continuing a Spotify OAuth redirect into Google, seed Spotify CSRF cookies into Chrome before navigation.
        const seedCookies = (isSpotify && customUrl && /accounts\.google\./i.test(customUrl))
          ? await this._getPartitionSeedCookies('spotify')
          : [];
        const initialUrl = seedCookies.length > 0 ? 'about:blank' : targetUrl;

        let spawnError = null;
        const child = spawn(externalBrowser.path, [
          `--remote-debugging-port=${port}`,
          '--remote-debugging-address=127.0.0.1',
          `--user-data-dir=${profileDir}`,
          `--app=${initialUrl}`,
          '--window-size=560,720',
          '--no-first-run',
          '--no-default-browser-check',
          '--new-window'
        ], {
          stdio: 'ignore',
          windowsHide: false
        });
        child.on('error', (err) => {
          spawnError = err;
          if (this.activeProcess === child) this.activeProcess = null;
        });
        this.activeProcess = child;

        // Allow synchronous/immediate exec errors (such as EACCES/ENOENT) to surface before notifying external popup state.
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (spawnError) {
          throw spawnError;
        }

        this._notify('status', {
          service: normalizedService,
          state: 'waiting_login',
          mode: 'external-cdp',
          message: `Opened ${externalBrowser.name} sign-in popup. Finish sign-in there and Brave Music will sync automatically.`
        });

        const browserWsUrl = await this._waitForCdpBrowserWs(port, 12000);
        const fallbackTarget = browserWsUrl ? null : await this._waitForCdpTarget(port, 4000);
        const wsEndpoint = browserWsUrl || fallbackTarget?.webSocketDebuggerUrl;
        if (wsEndpoint && attemptId === this.loginAttemptId) {
          cdpConnected = true;
          const result = await this._connectAndPollCookies(wsEndpoint, port, normalizedService, child, {
            isBrowserWs: Boolean(browserWsUrl),
            seedCookies,
            navigateAfterSeedUrl: seedCookies.length > 0 ? targetUrl : ''
          });
          const account = this.saveUserAccount(normalizedService, {
            name: isSpotify ? 'Spotify Account' : 'Google Account',
            email: isSpotify ? 'Active Spotify Session' : 'Active Google Session',
            authenticated: true,
            source: 'external-browser-cdp'
          });
          return {
            success: true,
            service: normalizedService,
            count: result?.count || 0,
            hasLogin: true,
            account: account.account
          };
        }
        try { child.kill('SIGTERM'); } catch (_) {}
        if (this.activeProcess === child) this.activeProcess = null;
      } catch (cdpErr) {
        if (attemptId !== this.loginAttemptId) throw new Error('Sign-in cancelled.');
        if (cdpConnected || cdpErr?.userClosed) {
          this._notify('status', {
            service: normalizedService,
            state: 'error',
            message: cdpErr?.message || 'Sign-in was not completed in the browser popup.'
          });
          throw cdpErr;
        }
        console.warn('[CDP-Auth] External browser popup fallback notice:', cdpErr?.message || cdpErr);
      }
    }

    const authSyncService = require('./AuthSyncService');
    const hostAccess = authSyncService.hasAccessibleHostBrowsers();
    const wantsInAppWindow =
      preferredBrowser === 'in-app' ||
      (preferredBrowser !== 'external' && typeof this.interactiveAuthLauncher === 'function');

    let authWindowHandle = null;
    let authWindowClosed = false;

    if (wantsInAppWindow && typeof this.interactiveAuthLauncher === 'function') {
      try {
        authWindowHandle = this.interactiveAuthLauncher({
          service: normalizedService,
          url: targetUrl,
          onClosed: () => { authWindowClosed = true; }
        });
      } catch (e) {
        console.warn('[Auth] interactiveAuthLauncher error:', e.message);
      }

      this._notify('status', {
        service: normalizedService,
        state: 'waiting_login',
        mode: 'in-app',
        message: `Secure ${isSpotify ? 'Spotify' : 'YouTube Music'} Sign-In window opened. Complete login there to auto-refresh Brave Music.`
      });
    } else if (preferredBrowser !== 'in-app') {
      if (!hostAccess.accessible && hostAccess.isSnap) {
        throw new Error('Default browser profile access is restricted by Ubuntu Snap confinement. Use Brave Music Secure Sign-In window or Emergency Cookies (.json) import.');
      }

      let browserLabel = 'default browser';
      try {
        const rawTarget = authSyncService.getDefaultBrowserTarget() || 'browser';
        browserLabel = rawTarget.split(':')[0] || 'default browser';
      } catch (e) {}

      const opened = await authSyncService.openInDefaultBrowser(targetUrl);
      if (!opened.success) {
        console.warn('[Auth] openInDefaultBrowser notice:', opened.error);
      }

      this._notify('status', {
        service: normalizedService,
        state: 'waiting_login',
        mode: 'external',
        message: `Opened your ${browserLabel} browser for sign-in. Brave Music will sync your session into browser memory once complete.`
      });
    } else {
      this._notify('status', {
        service: normalizedService,
        state: 'waiting_login',
        mode: 'in-app',
        message: `Sign in directly inside Brave Music (${isSpotify ? 'Spotify' : 'YouTube Music'} tab). Session will be saved in browser memory.`
      });
    }

    const deadline = Date.now() + (wantsInAppWindow ? 300000 : 120000);
    let lastError = '';
    let consecutiveAccessErrors = 0;

    while (Date.now() < deadline && attemptId === this.loginAttemptId) {
      // 1. Check in-app browser session memory (captures interactive Sign-In window, webviews, or cookie imports immediately)
      const memState = await this.syncFromBrowserMemory(normalizedService);
      const isLoggedIn = isSpotify ? memState.spotify : memState.ytm;
      const cookieCount = isSpotify ? memState.spotifyCount : memState.ytmCount;

      if (isLoggedIn && attemptId === this.loginAttemptId) {
        if (typeof this.interactiveAuthCloser === 'function') {
          try { this.interactiveAuthCloser(normalizedService); } catch (e) {}
        }
        const account = this.saveUserAccount(normalizedService, {
          name: isSpotify ? 'Spotify Account' : 'YouTube Music Account',
          email: isSpotify ? 'Active Spotify Session' : 'Active Google Session',
          authenticated: true,
          source: wantsInAppWindow ? 'secure-window' : 'browser-memory'
        });
        this._notify('status', {
          service: normalizedService,
          state: 'complete',
          count: cookieCount,
          message: 'Sign-in complete! Session saved in Brave Music browser memory.'
        });
        return {
          success: true,
          service: normalizedService,
          count: cookieCount,
          hasLogin: true,
          account: account.account
        };
      }

      // If user closed the interactive Sign-In window before login cookies appeared, stop waiting cleanly
      if (wantsInAppWindow && authWindowClosed) {
        break;
      }

      // 2. When using host browser sync (deb/unpacked with readable profile DB), extract & apply cookies
      if (!wantsInAppWindow && preferredBrowser !== 'in-app' && hostAccess.accessible) {
        try {
          const result = await authSyncService.extractDefaultBrowserCookies(normalizedService);
          if (result && result.success && Array.isArray(result.cookies) && result.cookies.length > 0) {
            consecutiveAccessErrors = 0;
            const cookies = result.cookies;
            const hasServiceLogin = isSpotify
              ? cookies.some((c) => c.name === 'sp_dc') ||
                (cookies.some((c) => c.name === 'sp_key') && cookies.some((c) => c.name === 'sp_t'))
              : cookies.some((c) => c.name === 'LOGIN_INFO' || c.name === '__Secure-3PAPISID') ||
                (cookies.some((c) => c.name === 'SAPISID') && cookies.some((c) => c.name === 'SID'));

            if (hasServiceLogin && attemptId === this.loginAttemptId) {
              const applied = await this._injectCdpCookies(cookies, normalizedService);
              if (applied && applied.success) {
                const account = this.saveUserAccount(normalizedService, {
                  name: isSpotify ? 'Spotify Account' : 'Google Account',
                  email: isSpotify ? 'Active Spotify Session' : 'Active Google Session',
                  authenticated: true,
                  source: 'default-browser'
                });
                this._notify('status', {
                  service: normalizedService,
                  state: 'complete',
                  count: applied.count,
                  message: 'Sign-in complete! Default browser session synced into Brave Music browser memory.'
                });
                return { ...applied, account: account.account };
              }
            }
          } else if (result && result.error) {
            lastError = result.error;
            if (/permission denied|eacces|operation not permitted/i.test(lastError)) {
              consecutiveAccessErrors++;
              if (consecutiveAccessErrors >= 2) {
                throw new Error(`Browser profile access blocked (${lastError}). Use Secure In-App Sign-In instead.`);
              }
            }
          }
        } catch (err) {
          lastError = err.message || String(err);
          if (/blocked|eacces|permission/i.test(lastError) && consecutiveAccessErrors >= 2) {
            throw err;
          }
        }
      }

      if (attemptId !== this.loginAttemptId) break;
      await new Promise((resolve) => setTimeout(resolve, wantsInAppWindow ? 700 : 1800));
    }

    if (attemptId !== this.loginAttemptId) throw new Error('Sign-in cancelled.');
    if (wantsInAppWindow && authWindowClosed) {
      this._notify('status', {
        service: normalizedService,
        state: 'error',
        message: 'Sign-in window closed before completing login. Click "Sign in" to try again.'
      });
      throw new Error('Sign-in window closed before completing login.');
    }
    throw new Error(
      lastError
        ? `Sign-in timed out (${lastError}). Try Secure In-App Sign-In or Emergency Cookies (.json) import.`
        : 'Sign-in timed out. Please complete login inside the Sign-In window or use Emergency Cookies (.json) import.'
    );
  }

  _cleanFirefoxProfileLocks(profileDir) {
    if (!profileDir || !fs.existsSync(profileDir)) return;
    for (const name of ['.parentlock', 'parent.lock', 'lock']) {
      try {
        fs.rmSync(path.join(profileDir, name), { force: true });
      } catch (_) {}
    }
  }

  _prepareFirefoxAuthProfile(profileDir, seedCookies = []) {
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    this._cleanFirefoxProfileLocks(profileDir);

    const userJs = [
      'user_pref("termsofuse.bypassNotification", true);',
      'user_pref("termsofuse.acceptedVersion", 99);',
      'user_pref("termsofuse.acceptedDate", "1798040000000");',
      'user_pref("termsofuse.firstAcceptedDate", "1798040000000");',
      'user_pref("browser.shell.checkDefaultBrowser", false);',
      'user_pref("browser.aboutwelcome.enabled", false);',
      'user_pref("startup.homepage_welcome_url", "");',
      'user_pref("startup.homepage_welcome_url.additional", "");',
      'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
      'user_pref("toolkit.telemetry.enabled", false);',
      'user_pref("browser.tabs.warnOnClose", false);',
      'user_pref("browser.sessionstore.resume_from_crash", false);',
      'user_pref("signon.rememberSignons", false);',
      'user_pref("signon.autofillForms", false);',
      'user_pref("privacy.resistFingerprinting", false);',
      'user_pref("ui.systemUsesDarkTheme", 1);',
      ''
    ].join('\n');
    fs.writeFileSync(path.join(profileDir, 'user.js'), userJs, { mode: 0o600 });

    const xulStorePath = path.join(profileDir, 'xulstore.json');
    if (!fs.existsSync(xulStorePath)) {
      fs.writeFileSync(xulStorePath, JSON.stringify({
        'chrome://browser/content/browser.xhtml': {
          'main-window': { width: '560', height: '720', sizemode: 'normal' }
        }
      }), { mode: 0o600 });
    }

    if (Array.isArray(seedCookies) && seedCookies.length > 0) {
      const pySeed = [
        'import sqlite3, json, sys, os, time',
        'db_path = sys.argv[1]',
        'cookies = json.loads(sys.stdin.read() or "[]")',
        'conn = sqlite3.connect(db_path)',
        'conn.execute("PRAGMA journal_mode=WAL")',
        'conn.execute("PRAGMA user_version=17")',
        'conn.execute("""CREATE TABLE IF NOT EXISTS moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT \'\', name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, lastAccessed INTEGER, creationTime INTEGER, isSecure INTEGER, isHttpOnly INTEGER, inBrowserElement INTEGER DEFAULT 0, sameSite INTEGER DEFAULT 0, schemeMap INTEGER DEFAULT 0, isPartitionedAttributeSet INTEGER DEFAULT 0, updateTime INTEGER, CONSTRAINT moz_uniqueid UNIQUE (name, host, path, originAttributes))""")',
        'now_us = int(time.time() * 1000000)',
        'default_exp = int(time.time()) + 86400 * 30',
        'for c in cookies:',
        '    name = c.get("name") or ""',
        '    val = c.get("value") or ""',
        '    host = c.get("domain") or ""',
        '    if not host and c.get("url"):',
        '        from urllib.parse import urlparse',
        '        host = urlparse(c["url"]).hostname or ""',
        '    if not name or not host: continue',
        '    cpath = c.get("path") or "/"',
        '    exp = int(c.get("expires") or default_exp)',
        '    sec = 1 if c.get("secure") else 0',
        '    httponly = 1 if c.get("httpOnly") else 0',
        '    ss_raw = str(c.get("sameSite") or "").lower()',
        '    ss = 2 if ss_raw == "strict" else (1 if ss_raw == "lax" else 0)',
        '    smap = 2 if sec else 1',
        '    conn.execute("INSERT OR REPLACE INTO moz_cookies (originAttributes, name, value, host, path, expiry, lastAccessed, creationTime, isSecure, isHttpOnly, inBrowserElement, sameSite, schemeMap, isPartitionedAttributeSet, updateTime) VALUES (\'\', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?)", (name, val, host, cpath, exp, now_us, sec, httponly, ss, smap, now_us))',
        'conn.commit()',
        'conn.close()'
      ].join('\n');
      try {
        execFileSync('python3', ['-c', pySeed, path.join(profileDir, 'cookies.sqlite')], {
          input: JSON.stringify(seedCookies),
          encoding: 'utf8',
          timeout: 5000
        });
      } catch (err) {
        console.warn('[Firefox-Auth] Seed cookies notice:', err.message);
      }
    }
  }

  _readFirefoxProfileCookies(profileDir) {
    const dbPath = path.join(profileDir, 'cookies.sqlite');
    if (!fs.existsSync(dbPath)) return [];
    const pyRead = [
      'import sqlite3, shutil, tempfile, os, json, sys',
      'p = sys.argv[1]',
      'if not os.path.exists(p): print("[]"); sys.exit(0)',
      'td = tempfile.mkdtemp()',
      'try:',
      '    for suf in ("", "-wal", "-shm"):',
      '        if os.path.exists(p + suf): shutil.copy2(p + suf, os.path.join(td, "c.sqlite" + suf))',
      '    conn = sqlite3.connect(os.path.join(td, "c.sqlite"))',
      '    rows = conn.execute("SELECT host, name, value, path, expiry, isSecure, isHttpOnly, sameSite FROM moz_cookies WHERE originAttributes = \'\'").fetchall()',
      '    conn.close()',
      '    out = []',
      '    for host, name, value, cpath, expiry, sec, httponly, ss in rows:',
      '        ss_low = int(ss or 0) & 3',
      '        same_site = "strict" if ss_low == 2 else ("lax" if ss_low == 1 else ("no_restriction" if sec else "unspecified"))',
      '        clean_host = (host or "").lstrip(".")',
      '        proto = "https://" if sec else "http://"',
      '        out.append({"domain": host, "url": f"{proto}{clean_host}{cpath or \'/\'}", "name": name, "value": value, "path": cpath or "/", "expires": int(expiry or 0), "secure": bool(sec), "httpOnly": bool(httponly), "sameSite": same_site})',
      '    print(json.dumps(out))',
      'except Exception:',
      '    print("[]")',
      'finally:',
      '    shutil.rmtree(td, ignore_errors=True)'
    ].join('\n');
    try {
      const raw = execFileSync('python3', ['-c', pyRead, dbPath], {
        encoding: 'utf8',
        timeout: 4000,
        maxBuffer: 8 * 1024 * 1024
      });
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  _evaluateFirefoxCookieAuthState(cookies, service) {
    if (service === 'spotify') {
      const spCookies = cookies.filter((c) => {
        const h = this._extractCookieHost(c);
        return h === 'spotify.com' || h.endsWith('.spotify.com');
      });
      return spCookies.some((c) => c.name === 'sp_dc' && c.value);
    }

    const ytCookies = cookies.filter((c) => {
      const h = this._extractCookieHost(c);
      return h === 'youtube.com' || h.endsWith('.youtube.com');
    });
    const googleCookies = cookies.filter((c) => {
      const h = this._extractCookieHost(c);
      return h === 'google.com' || h.endsWith('.google.com');
    });
    const hasGoogleAuth =
      googleCookies.some((c) => c.name === '__Secure-3PAPISID' && c.value) ||
      googleCookies.some((c) => c.name === '__Secure-1PAPISID' && c.value) ||
      (googleCookies.some((c) => c.name === 'SAPISID' && c.value) && googleCookies.some((c) => c.name === 'SID' && c.value));
    const hasYoutubeAuth =
      ytCookies.some((c) => c.name === 'LOGIN_INFO' && c.value) &&
      ytCookies.some((c) => (c.name === 'SAPISID' || c.name === '__Secure-3PAPISID' || c.name === '__Secure-1PAPISID') && c.value);
    return hasGoogleAuth && hasYoutubeAuth;
  }

  async _startFirefoxAuthPopup(browserInfo, normalizedService, targetUrl, attemptId) {
    const isSpotify = normalizedService === 'spotify';
    const profileDir = isSpotify ? `${this.spotifyProfileDir}-ff` : `${this.ytmProfileDir}-ff`;
    this._clearProfileCookies(profileDir);
    const seedCookies = (isSpotify && /accounts\.google\./i.test(targetUrl))
      ? await this._getPartitionSeedCookies('spotify')
      : [];
    this._prepareFirefoxAuthProfile(profileDir, seedCookies);

    const childEnv = { ...process.env };
    delete childEnv.ELECTRON_RUN_AS_NODE;
    delete childEnv.ELECTRON_NO_ATTACH_CONSOLE;
    if (!childEnv.WAYLAND_DISPLAY && childEnv.DISPLAY) {
      childEnv.GDK_BACKEND = 'x11';
      childEnv.MOZ_ENABLE_WAYLAND = '0';
    }

    let spawnError = null;
    const child = spawn(browserInfo.path, [
      '--no-remote',
      '--profile', profileDir,
      '--width', '560',
      '--height', '720',
      '--new-window',
      targetUrl
    ], {
      env: childEnv,
      stdio: 'ignore'
    });
    child.on('error', (err) => {
      spawnError = err;
      if (this.activeProcess === child) this.activeProcess = null;
    });
    this.activeProcess = child;

    await new Promise((resolve) => setTimeout(resolve, 90));
    if (spawnError) throw spawnError;

    this._notify('status', {
      service: normalizedService,
      state: 'waiting_login',
      mode: 'external-firefox',
      message: `Opened ${browserInfo.name} sign-in popup. Finish sign-in there and Brave Music will sync automatically.`
    });

    const result = await new Promise((resolve, reject) => {
      let finished = false;
      let finalizing = false;
      let settleTimer = null;
      let safetyTimer = null;

      const cleanup = () => {
        if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
        if (safetyTimer) { clearTimeout(safetyTimer); safetyTimer = null; }
        if (this.activePollInterval) { clearInterval(this.activePollInterval); this.activePollInterval = null; }
        child.removeListener('exit', onExit);
        if (this.activeProcess === child) this.activeProcess = null;
        try { child.kill('SIGTERM'); } catch (_) {}
      };

      const onExit = () => {
        if (!finished && !finalizing) {
          finished = true;
          cleanup();
          if (attemptId !== this.loginAttemptId) {
            reject(new Error('Sign-in cancelled.'));
            return;
          }
          const err = new Error('Sign-in browser popup was closed before completing login.');
          err.userClosed = true;
          this._notify('status', {
            service: normalizedService,
            state: 'error',
            message: err.message
          });
          reject(err);
        }
      };
      child.once('exit', onExit);

      const finalize = async () => {
        if (finished) return;
        finished = true;
        try {
          this._notify('status', {
            service: normalizedService,
            state: 'syncing',
            message: 'Sign-in detected! Syncing session cookies…'
          });
          const cookies = this._readFirefoxProfileCookies(profileDir);
          const injected = await this._injectCdpCookies(cookies, normalizedService);
          cleanup();
          this._notify('status', {
            service: normalizedService,
            state: 'complete',
            count: injected.count,
            message: 'Sign-in complete! Session applied.'
          });
          resolve(injected);
        } catch (err) {
          cleanup();
          reject(err);
        }
      };

      this.activePollInterval = setInterval(() => {
        if (finished || finalizing) return;
        if (attemptId !== this.loginAttemptId) {
          finished = true;
          cleanup();
          reject(new Error('Sign-in cancelled.'));
          return;
        }
        const cookies = this._readFirefoxProfileCookies(profileDir);
        if (cookies.length > 0 && this._evaluateFirefoxCookieAuthState(cookies, normalizedService)) {
          finalizing = true;
          this._notify('status', {
            service: normalizedService,
            state: 'syncing',
            message: 'Completing account handoff into Brave Music…'
          });
          settleTimer = setTimeout(finalize, 1200);
        }
      }, 850);

      safetyTimer = setTimeout(() => {
        if (!finished) {
          finished = true;
          cleanup();
          reject(new Error('Authentication timed out after 5 minutes.'));
        }
      }, 300000);
    });

    const account = this.saveUserAccount(normalizedService, {
      name: isSpotify ? 'Spotify Account' : 'Google Account',
      email: isSpotify ? 'Active Spotify Session' : 'Active Google Session',
      authenticated: true,
      source: 'external-browser-firefox'
    });
    return {
      success: true,
      service: normalizedService,
      count: result?.count || 0,
      hasLogin: true,
      account: account.account
    };
  }

  async _waitForCdpBrowserWs(port, timeoutMs = 12000) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      if (!this.activeProcess) return null;
      try {
        const version = await new Promise((resolve, reject) => {
          const req = http.get(`http://127.0.0.1:${port}/json/version`, (res) => {
            let data = '';
            res.on('data', chunk => { data += chunk; });
            res.on('end', () => {
              try { resolve(JSON.parse(data)); } catch (e) { resolve(null); }
            });
          });
          req.on('error', reject);
          req.setTimeout(1500, () => { req.destroy(); reject(new Error('timeout')); });
        });
        if (version && version.webSocketDebuggerUrl && /^ws:\/\/127\.0\.0\.1:\d+\//.test(version.webSocketDebuggerUrl)) {
          return version.webSocketDebuggerUrl;
        }
      } catch (_) {}
      await new Promise(r => setTimeout(r, 400));
    }
    return null;
  }

  async _waitForCdpTarget(port, timeoutMs = 20000) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      if (!this.activeProcess) return null;
      try {
        const targets = await new Promise((resolve, reject) => {
          const req = http.get(`http://127.0.0.1:${port}/json/list`, (res) => {
            let data = '';
            res.on('data', chunk => { data += chunk; });
            res.on('end', () => {
              try { resolve(JSON.parse(data)); } catch (e) { resolve([]); }
            });
          });
          req.on('error', reject);
          req.setTimeout(1500, () => { req.destroy(); reject(new Error('timeout')); });
        });

        if (Array.isArray(targets) && targets.length > 0) {
          const page = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl) || targets[0];
          if (page && page.webSocketDebuggerUrl && /^ws:\/\/127\.0\.0\.1:\d+\//.test(page.webSocketDebuggerUrl)) {
            return page;
          }
        }
      } catch (e) {
        // Wait and retry
      }
      await new Promise(r => setTimeout(r, 600));
    }
    return null;
  }

  _evaluateCdpAuthState(cookies, pageUrls, service) {
    const normalizedUrls = (Array.isArray(pageUrls) ? pageUrls : []).map((u) => String(u || '').toLowerCase());
    if (service === 'spotify') {
      const spCookies = cookies.filter((c) => {
        const h = this._extractCookieHost(c);
        return h === 'spotify.com' || h.endsWith('.spotify.com');
      });
      const hasSpDc = spCookies.some((c) => c.name === 'sp_dc' && c.value);
      const onSpotifyHome = normalizedUrls.some((u) => /^https:\/\/open\.spotify\.com(\/|$|\?)/i.test(u));
      const inSpotifyOAuth = normalizedUrls.some((u) =>
        u.includes('accounts.spotify.') || u.includes('accounts.google.') || u.includes('challenge.spotify.')
      );
      return {
        authenticated: hasSpDc && onSpotifyHome && !inSpotifyOAuth,
        hasPartialAuth: hasSpDc,
        onServiceHome: onSpotifyHome,
        inLoginFlow: inSpotifyOAuth,
        needsYoutubeRedirect: false
      };
    }

    const ytCookies = cookies.filter((c) => {
      const h = this._extractCookieHost(c);
      return h === 'youtube.com' || h.endsWith('.youtube.com');
    });
    const googleCookies = cookies.filter((c) => {
      const h = this._extractCookieHost(c);
      return h === 'google.com' || h.endsWith('.google.com');
    });
    const hasGoogleAuth =
      googleCookies.some((c) => c.name === '__Secure-3PAPISID' && c.value) ||
      googleCookies.some((c) => c.name === '__Secure-1PAPISID' && c.value) ||
      (googleCookies.some((c) => c.name === 'SAPISID' && c.value) && googleCookies.some((c) => c.name === 'SID' && c.value));
    const hasYoutubeAuth =
      ytCookies.some((c) => c.name === 'LOGIN_INFO' && c.value) &&
      ytCookies.some((c) => (c.name === 'SAPISID' || c.name === '__Secure-3PAPISID' || c.name === '__Secure-1PAPISID') && c.value);
    const onYoutubeHome = normalizedUrls.some((u) =>
      /^https:\/\/(music|www)\.youtube\.com(\/|$|\?)/i.test(u) && !u.includes('/accounts/') && !u.includes('/signin')
    );
    const inLoginFlow = normalizedUrls.some((u) =>
      u === 'about:blank' ||
      u.includes('accounts.google.') ||
      u.includes('accounts.youtube.') ||
      u.includes('consent.google.') ||
      u.includes('gds.google.')
    );
    const idleOnGoogleAccount = normalizedUrls.some((u) =>
      /^https:\/\/(myaccount|www)\.google\.com(\/|$|\?)/i.test(u)
    );
    return {
      authenticated: hasYoutubeAuth && onYoutubeHome,
      hasPartialAuth: hasGoogleAuth || hasYoutubeAuth,
      onServiceHome: onYoutubeHome,
      inLoginFlow,
      needsYoutubeRedirect: (hasGoogleAuth || hasYoutubeAuth) && !onYoutubeHome && !inLoginFlow && idleOnGoogleAccount
    };
  }

  _connectAndPollCookies(wsUrl, port, service = 'youtube', browserChild = null, options = {}) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.activeWs = ws;
      const isBrowserWs = options.isBrowserWs !== false;
      const seedCookies = Array.isArray(options.seedCookies) ? options.seedCookies : [];
      const navigateAfterSeedUrl = String(options.navigateAfterSeedUrl || '');
      let msgId = 1000;
      let isResolved = false;
      let isFinalizing = false;
      let settleTimer = null;
      let safetyTimer = null;
      let latestTargets = [];
      let latestCookies = [];
      let redirectNudged = false;
      let idleGoogleTicks = 0;

      const sendCdp = (method, params = {}, explicitId = null, sessionId = null) => {
        if (ws.readyState !== WebSocket.OPEN) return null;
        const id = explicitId || msgId++;
        const payload = { id, method, params };
        if (sessionId) payload.sessionId = sessionId;
        ws.send(JSON.stringify(payload));
        return id;
      };

      const pendingNavigate = new Map();
      let seedCommandId = null;

      const navigatePageTarget = (targetUrl) => {
        if (!targetUrl || ws.readyState !== WebSocket.OPEN) return;
        const page = latestTargets.find((t) => t.type === 'page' && t.targetId);
        if (isBrowserWs && page) {
          const attachId = sendCdp('Target.attachToTarget', { targetId: page.targetId, flatten: true });
          pendingNavigate.set(attachId, targetUrl);
        } else if (!isBrowserWs) {
          sendCdp('Page.navigate', { url: targetUrl });
        }
      };

      const onChildExit = () => {
        if (!isResolved && !isFinalizing) {
          isResolved = true;
          cleanup();
          const err = new Error('Sign-in browser popup was closed before completing login.');
          err.userClosed = true;
          reject(err);
        }
      };

      const cleanup = () => {
        if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
        if (safetyTimer) { clearTimeout(safetyTimer); safetyTimer = null; }
        if (browserChild) {
          browserChild.removeListener('exit', onChildExit);
        }
        if (this.activePollInterval) {
          clearInterval(this.activePollInterval);
          this.activePollInterval = null;
        }
        try { ws.close(); } catch (e) {}
        if (this.activeWs === ws) this.activeWs = null;
        if (this.activeProcess) {
          try { this.activeProcess.kill('SIGTERM'); } catch (e) {}
          this.activeProcess = null;
        }
      };

      if (browserChild) {
        browserChild.once('exit', onChildExit);
      }

      const pollOnce = () => {
        if (ws.readyState !== WebSocket.OPEN || isResolved) return;
        if (isBrowserWs) {
          sendCdp('Target.getTargets', {}, 101);
        } else {
          sendCdp('Runtime.evaluate', { expression: 'window.location.href' }, 102);
        }
        sendCdp('Storage.getCookies', {}, 100);
        if (!isBrowserWs) {
          sendCdp('Network.getAllCookies', {}, 103);
        }
      };

      const finalizeWithCookies = async (cookiesToApply) => {
        if (isResolved) return;
        isResolved = true;
        try {
          this._notify('status', {
            service,
            state: 'syncing',
            message: 'Sign-in detected! Syncing session cookies…'
          });
          const result = await this._injectCdpCookies(cookiesToApply, service);
          cleanup();
          this._notify('status', {
            service,
            state: 'complete',
            count: result.count,
            message: '✓ Sign-in complete! Session applied.'
          });
          resolve(result);
        } catch (err) {
          cleanup();
          reject(err);
        }
      };

      ws.on('open', () => {
        console.log(`[CDP-Auth] WebSocket connected for ${service} (browserWs=${isBrowserWs}):`, wsUrl);
        if (!isBrowserWs) {
          sendCdp('Network.enable');
          sendCdp('Page.enable');
        }
        if (seedCookies.length > 0 && navigateAfterSeedUrl) {
          seedCommandId = sendCdp('Storage.setCookies', { cookies: seedCookies });
          if (isBrowserWs) sendCdp('Target.getTargets', {}, 101);
        }
        pollOnce();
        this.activePollInterval = setInterval(pollOnce, 800);
      });

      ws.on('message', async (data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (seedCommandId && msg.id === seedCommandId && navigateAfterSeedUrl) {
            seedCommandId = null;
            setTimeout(() => navigatePageTarget(navigateAfterSeedUrl), 120);
          }

          if (pendingNavigate.has(msg.id)) {
            const targetUrl = pendingNavigate.get(msg.id);
            pendingNavigate.delete(msg.id);
            if (msg.result?.sessionId) {
              sendCdp('Page.navigate', { url: targetUrl }, null, msg.result.sessionId);
            }
          }

          if (msg.id === 101 && Array.isArray(msg.result?.targetInfos)) {
            latestTargets = msg.result.targetInfos;
            if (seedCookies.length > 0 && navigateAfterSeedUrl && !seedCommandId) {
              const page = latestTargets.find((t) => t.type === 'page' && t.url === 'about:blank');
              if (page) navigatePageTarget(navigateAfterSeedUrl);
            }
          } else if (msg.id === 102 && typeof msg.result?.result?.value === 'string') {
            latestTargets = [{ type: 'page', url: msg.result.result.value }];
          }

          if ((msg.id === 100 || msg.id === 103) && Array.isArray(msg.result?.cookies)) {
            latestCookies = msg.result.cookies;
            if (isResolved || isFinalizing) return;

            const pageUrls = latestTargets.filter((t) => t.type === 'page').map((t) => t.url);
            const state = this._evaluateCdpAuthState(latestCookies, pageUrls, service);

            if (state.needsYoutubeRedirect && !redirectNudged) {
              idleGoogleTicks++;
              if (idleGoogleTicks >= 2) {
                redirectNudged = true;
                this._notify('status', {
                  service,
                  state: 'waiting_login',
                  message: 'Completing Google-to-YouTube Music verification…'
                });
                navigatePageTarget('https://music.youtube.com/');
              }
            } else {
              idleGoogleTicks = 0;
            }

            if (state.authenticated && !isFinalizing && !isResolved) {
              isFinalizing = true;
              this._notify('status', {
                service,
                state: 'syncing',
                message: 'Completing account handoff into Brave Music…'
              });
              settleTimer = setTimeout(() => {
                if (!isResolved && ws.readyState === WebSocket.OPEN) {
                  sendCdp('Storage.getCookies', {}, 199);
                } else if (!isResolved) {
                  finalizeWithCookies(latestCookies);
                }
              }, 1100);
            }
          }

          if (msg.id === 199 && Array.isArray(msg.result?.cookies) && isFinalizing && !isResolved) {
            await finalizeWithCookies(msg.result.cookies);
          }
        } catch (e) {
          console.warn('[CDP-Auth] Error processing WebSocket message:', e.message);
        }
      });

      ws.on('error', (err) => {
        console.warn('[CDP-Auth] WebSocket error:', err.message);
        if (!isResolved) {
          isResolved = true;
          cleanup();
          reject(err);
        }
      });

      // 5-minute safety timeout
      safetyTimer = setTimeout(() => {
        if (!isResolved) {
          isResolved = true;
          cleanup();
          reject(new Error('Authentication timed out after 5 minutes.'));
        }
      }, 300000);
    });
  }

  cancelCdpLogin(service, silent = false) {
    this.loginAttemptId++;
    const targetService = service || this.activeLoginService || 'youtube';
    if (this.activePollInterval) {
      clearInterval(this.activePollInterval);
      this.activePollInterval = null;
    }
    if (this.activeWs) {
      try { this.activeWs.close(); } catch (e) {}
      this.activeWs = null;
    }
    if (this.activeProcess) {
      try { this.activeProcess.kill('SIGKILL'); } catch (e) {}
      this.activeProcess = null;
    }
    if (typeof this.interactiveAuthCloser === 'function') {
      try { this.interactiveAuthCloser(); } catch (e) {}
    }
    if (!silent) {
      this._notify('status', { service: targetService, state: 'cancelled', message: 'Sign-in cancelled.' });
    }
    this.activeLoginService = null;
  }

  // =========================================================================
  // COOKIE INJECTION & PERSISTENCE
  // =========================================================================

  _extractCookieHost(c) {
    if (c && c.domain) {
      return String(c.domain).toLowerCase().replace(/^\./, '');
    }
    if (c && c.url) {
      try {
        return new URL(c.url).hostname.toLowerCase();
      } catch (e) {}
    }
    return '';
  }

  async _injectCdpCookies(cdpCookies, targetService = 'youtube') {
    let service = targetService;
    // Auto-detect service from cookies if not clearly specified
    const hasSpotifyCookies = cdpCookies.some(c => {
      const d = this._extractCookieHost(c);
      return d.includes('spotify.com') || c.name === 'sp_dc';
    });
    if (hasSpotifyCookies && (!targetService || targetService === 'spotify')) {
      service = 'spotify';
    }

    const isSpotify = service === 'spotify';
    const relevantCookies = [];

    for (const c of cdpCookies) {
      const d = this._extractCookieHost(c);
      if (isSpotify) {
        if (
          d.includes('spotify.com') ||
          d.includes('spotifycdn.com') ||
          d.includes('scdn.co')
        ) {
          relevantCookies.push(c);
        }
      } else {
        if (
          d.includes('youtube.com') ||
          d.includes('google.com') ||
          d.includes('googleusercontent.com') ||
          d.includes('gstatic.com') ||
          d.includes('doubleclick.net')
        ) {
          relevantCookies.push(c);
        }
      }
    }

    const partitions = [];
    if (session) {
      partitions.push(session.fromPartition(SHARED_PARTITION));
    }

    // Drop third-party cross-site partitioned cookies and order partitioned cookies before first-party cookies
    // so first-party .google.com / .youtube.com / .spotify.com cookies are never overwritten.
    const orderedCookies = relevantCookies
      .filter((c) => !(c.partitionKey && c.partitionKey.hasCrossSiteAncestor))
      .sort((a, b) => Number(Boolean(b.partitionKey)) - Number(Boolean(a.partitionKey)));

    const dedupedMap = new Map();
    for (const c of orderedCookies) {
      const key = `${(c.domain || '').toLowerCase()}|${c.name}|${c.path || '/'}`;
      dedupedMap.set(key, c);
    }

    let injectedCount = 0;

    for (const c of dedupedMap.values()) {
      const rawDomain = (c.domain || '').toLowerCase();
      const hostFromUrl = this._extractCookieHost(c);
      const domainCookieRoots = ['youtube.com', 'google.com', 'googleusercontent.com', 'gstatic.com', 'spotify.com', 'spotifycdn.com', 'scdn.co'];
      const isHostPrefix = c.name && c.name.startsWith('__Host-');
      const isDomain = !isHostPrefix && (rawDomain.startsWith('.') || domainCookieRoots.includes(rawDomain));
      const cleanDomain = isDomain 
        ? (rawDomain.startsWith('.') ? rawDomain.substring(1) : rawDomain)
        : (hostFromUrl || c.domain || (isSpotify ? 'open.spotify.com' : 'music.youtube.com'));
      const isSecurePrefix = c.name && c.name.startsWith('__Secure-');
      const isSecure = c.secure || isHostPrefix || isSecurePrefix;
      const protocol = isSecure ? 'https://' : 'http://';
      const cookieUrl = c.url || `${protocol}${cleanDomain}${c.path || '/'}`;

      let sameSite = 'unspecified';
      const rawSameSite = (c.sameSite || '').toLowerCase();
      if (rawSameSite === 'strict') sameSite = 'strict';
      else if (rawSameSite === 'lax') sameSite = 'lax';
      else if (rawSameSite === 'no_restriction' || rawSameSite === 'none') {
        sameSite = isSecure ? 'no_restriction' : 'unspecified';
      }

      const cookieObj = {
        url: cookieUrl,
        name: c.name,
        value: c.value,
        path: isHostPrefix ? '/' : (c.path || '/'),
        secure: isSecure,
        httpOnly: !!c.httpOnly,
        sameSite: sameSite
      };

      if (!isHostPrefix && isDomain) {
        cookieObj.domain = `.${cleanDomain}`;
      }

      if (c.expires && c.expires > 0) {
        cookieObj.expirationDate = Math.min(Math.floor(c.expires), 2147483647);
      } else if (c.expirationDate && c.expirationDate > 0) {
        cookieObj.expirationDate = Math.min(Math.floor(c.expirationDate), 2147483647);
      }

      let setOk = false;
      for (const s of partitions) {
        try {
          if (isDomain) {
            await s.cookies.remove(cookieUrl, c.name).catch(() => {});
          }
          await s.cookies.set(cookieObj);
          setOk = true;
        } catch (setErr) {
          try {
            const fallback = {
              url: cookieUrl,
              name: c.name,
              value: c.value,
              path: isHostPrefix ? '/' : (c.path || '/'),
              secure: isSecure
            };
            await s.cookies.set(fallback);
            setOk = true;
          } catch (e2) {
            console.warn(`[CDP-Auth] Skipping cookie ${c.name} (${cleanDomain}): ${setErr.message}`);
          }
        }
      }
      if (setOk) injectedCount++;
    }

    for (const s of partitions) {
      try {
        if (typeof s.cookies.flushStore === 'function') {
          await s.cookies.flushStore();
        }
        if (typeof s.clearCache === 'function') {
          await s.clearCache().catch(() => {});
        }
        if (typeof s.clearStorageData === 'function') {
          await s.clearStorageData({
            origin: isSpotify ? 'https://open.spotify.com' : 'https://music.youtube.com',
            storages: ['serviceworkers']
          }).catch(() => {});
        }
      } catch (e) {}
    }

    // Save encrypted session snapshot for instant startup loading
    const sessionFilePath = isSpotify ? this.spotifySessionPath : this.ytmSessionPath;
    try {
      this.vault.writeJson(sessionFilePath, relevantCookies);
      console.log(`[CDP-Auth] Saved ${relevantCookies.length} encrypted cookies snapshot to ${sessionFilePath}`);
    } catch (e) {
      console.warn('[CDP-Auth] Error saving session snapshot:', e.message);
    }

    // Automatically record and persist the saved user account
    try {
      this.saveUserAccount(service, {
        name: isSpotify ? 'Spotify Account' : 'YouTube Music Account',
        email: isSpotify ? 'Active Spotify Session' : 'Active Google Session',
        authenticated: true,
        source: 'cdp'
      });
    } catch (e) {}

    return {
      success: true,
      service,
      count: injectedCount,
      hasLogin: true,
      message: `Successfully applied ${injectedCount} session cookies!`
    };
  }

  // Get all saved user accounts (with automatic session cookie backfill)
  getSavedAccounts() {
    let accounts = {};
    try {
      if (fs.existsSync(this.accountsPath)) {
        accounts = JSON.parse(fs.readFileSync(this.accountsPath, 'utf8')) || {};
      }
    } catch (e) {
      console.warn('[CDP-Auth] Error reading user_accounts.json:', e.message);
      accounts = {};
    }

    // Auto-detect and synthesize saved accounts if session cookies exist but no account record was written
    let needsSave = false;
    const hasYtmSession = fs.existsSync(this.ytmSessionPath);
    if (hasYtmSession && (!accounts.youtube || !accounts.youtube.authenticated)) {
      accounts.youtube = {
        service: 'youtube',
        name: accounts.youtube?.name || 'YouTube Music Account',
        email: accounts.youtube?.email || 'Active Google Session',
        avatar: accounts.youtube?.avatar || '',
        authenticated: true,
        lastLogin: accounts.youtube?.lastLogin || Date.now(),
        source: 'session'
      };
      needsSave = true;
    }

    const hasSpotifySession = fs.existsSync(this.spotifySessionPath);
    if (hasSpotifySession && (!accounts.spotify || !accounts.spotify.authenticated)) {
      accounts.spotify = {
        service: 'spotify',
        name: accounts.spotify?.name || 'Spotify Account',
        email: accounts.spotify?.email || 'Active Spotify Session',
        avatar: accounts.spotify?.avatar || '',
        authenticated: true,
        lastLogin: accounts.spotify?.lastLogin || Date.now(),
        source: 'session'
      };
      needsSave = true;
    }

    if (needsSave) {
      try {
        fs.writeFileSync(this.accountsPath, JSON.stringify(accounts, null, 2), { mode: 0o600 });
      } catch (e) {}
    }

    return accounts;
  }

  // Save / Update a user account record persistently
  saveUserAccount(service, data = {}) {
    if (!service) return { success: false, error: 'No service specified' };
    const svc = (service === 'ytmusic' || service === 'youtube') ? 'youtube' : 'spotify';
    const accounts = this.getSavedAccounts();

    const current = accounts[svc] || {};
    accounts[svc] = {
      ...current,
      service: svc,
      name: (data.name && data.name.trim()) ? data.name.trim() : (current.name || (svc === 'youtube' ? 'YouTube Music Account' : 'Spotify Account')),
      email: (data.email && data.email.trim()) ? data.email.trim() : (current.email || (svc === 'youtube' ? 'Active Google Session' : 'Active Spotify Session')),
      avatar: (data.avatar && data.avatar.trim()) ? data.avatar.trim() : (current.avatar || ''),
      authenticated: data.authenticated !== undefined ? !!data.authenticated : true,
      lastLogin: Date.now(),
      source: data.source || current.source || 'user'
    };

    try {
      fs.writeFileSync(this.accountsPath, JSON.stringify(accounts, null, 2), { mode: 0o600 });
      console.log(`[CDP-Auth] Successfully saved account record for ${svc} to ${this.accountsPath}`);
      this._notify('account-saved', { service: svc, account: accounts[svc] });
      return { success: true, service: svc, account: accounts[svc] };
    } catch (e) {
      console.warn('[CDP-Auth] Failed to write user_accounts.json:', e.message);
      return { success: false, error: e.message };
    }
  }

  // Remove a saved user account on signout
  removeUserAccount(service = 'all') {
    const accounts = this.getSavedAccounts();
    if (service === 'all') {
      accounts.youtube = { authenticated: false };
      accounts.spotify = { authenticated: false };
    } else {
      const svc = (service === 'ytmusic' || service === 'youtube') ? 'youtube' : 'spotify';
      accounts[svc] = { authenticated: false };
    }

    try {
      fs.writeFileSync(this.accountsPath, JSON.stringify(accounts, null, 2), { mode: 0o600 });
      console.log(`[CDP-Auth] Cleared saved account for ${service}`);
    } catch (e) {}
    return { success: true, service };
  }

  // Load saved session on application launch so user stays logged in
  async loadPersistedSession() {
    let ytmRestored = false;
    let spotifyRestored = false;

    const sharedSession = session ? session.fromPartition(SHARED_PARTITION) : null;
    const hasLiveCookies = async (domain, names) => {
      if (!sharedSession) return false;
      try {
        const cookies = await sharedSession.cookies.get({ domain });
        return cookies.some((cookie) => names.includes(cookie.name));
      } catch (error) {
        return false;
      }
    };

    // 1. YouTube Music
    if (fs.existsSync(this.ytmSessionPath)) {
      try {
        const alreadyAuthenticated = await hasLiveCookies('youtube.com', ['LOGIN_INFO']);
        const cookies = this.vault.readJson(this.ytmSessionPath, []);
        if (alreadyAuthenticated) {
          ytmRestored = true;
        } else if (Array.isArray(cookies) && cookies.length > 0) {
          await this._injectCdpCookies(cookies, 'youtube');
          console.log(`[CDP-Auth] Restored ${cookies.length} persisted YouTube Music cookies on startup.`);
          ytmRestored = true;
        }
      } catch (e) {
        console.warn('[CDP-Auth] Error restoring YouTube session:', e.message);
      }
    }

    // 2. Spotify
    if (fs.existsSync(this.spotifySessionPath)) {
      try {
        const alreadyAuthenticated = await hasLiveCookies('spotify.com', ['sp_dc']);
        const cookies = this.vault.readJson(this.spotifySessionPath, []);
        if (alreadyAuthenticated) {
          spotifyRestored = true;
        } else if (Array.isArray(cookies) && cookies.length > 0) {
          await this._injectCdpCookies(cookies, 'spotify');
          console.log(`[CDP-Auth] Restored ${cookies.length} persisted Spotify cookies on startup.`);
          spotifyRestored = true;
        }
      } catch (e) {
        console.warn('[CDP-Auth] Error restoring Spotify session:', e.message);
      }
    }

    // Ensure user_accounts.json is consistent
    this.getSavedAccounts();

    return { ytm: ytmRestored, spotify: spotifyRestored };
  }

  // Check live cookie authentication status for both services
  async getServiceAuthStatus() {
    let hasYtm = false;
    let hasSpotify = false;

    try {
      const memState = await this.syncFromBrowserMemory('all');
      hasYtm = !!memState.ytm;
      hasSpotify = !!memState.spotify;
    } catch (e) {}

    const savedAccounts = this.getSavedAccounts();

    return {
      youtube: { authenticated: hasYtm, account: hasYtm ? savedAccounts.youtube : { authenticated: false } },
      ytmusic: { authenticated: hasYtm, account: hasYtm ? savedAccounts.youtube : { authenticated: false } },
      spotify: { authenticated: hasSpotify, account: hasSpotify ? savedAccounts.spotify : { authenticated: false } }
    };
  }

  // Logout / clear session
  async logoutService(service = 'all') {
    const s = session ? session.fromPartition(SHARED_PARTITION) : null;

    if (service === 'youtube' || service === 'ytmusic' || service === 'all') {
      try {
        if (fs.existsSync(this.ytmSessionPath)) fs.unlinkSync(this.ytmSessionPath);
        this._clearProfileCookies(this.ytmProfileDir);
        this._clearProfileCookies(`${this.ytmProfileDir}-ff`);
        this.removeUserAccount('youtube');
        if (s) {
          const cookies = await s.cookies.get({});
          for (const c of cookies) {
            const d = (c.domain || '').toLowerCase();
            if (d.includes('youtube.com') || d.includes('google.com')) {
              const url = `${c.secure ? 'https://' : 'http://'}${c.domain.startsWith('.') ? c.domain.slice(1) : c.domain}${c.path || '/'}`;
              await s.cookies.remove(url, c.name).catch(() => {});
            }
          }
        }
      } catch (e) {}
    }

    if (service === 'spotify' || service === 'all') {
      try {
        if (fs.existsSync(this.spotifySessionPath)) fs.unlinkSync(this.spotifySessionPath);
        this._clearProfileCookies(this.spotifyProfileDir);
        this._clearProfileCookies(`${this.spotifyProfileDir}-ff`);
        this.removeUserAccount('spotify');
        if (s) {
          const cookies = await s.cookies.get({});
          for (const c of cookies) {
            const d = (c.domain || '').toLowerCase();
            if (d.includes('spotify.com') || d.includes('scdn.co') || d.includes('spotifycdn.com')) {
              const url = `${c.secure ? 'https://' : 'http://'}${c.domain.startsWith('.') ? c.domain.slice(1) : c.domain}${c.path || '/'}`;
              await s.cookies.remove(url, c.name).catch(() => {});
            }
          }
        }
      } catch (e) {}
    }

    if (s && typeof s.cookies.flushStore === 'function') {
      try { await s.cookies.flushStore(); } catch (e) {}
    }

    return { success: true, service };
  }

  // =========================================================================
  // JSON COOKIES IMPORT (CLEAN FILE IMPORT)
  // =========================================================================

  async importCookiesJson(service = 'youtube', rawInput) {
    if (!rawInput) {
      throw new Error('Please select a valid cookies.json file.');
    }

    let parsed = [];
    if (typeof rawInput === 'string') {
      try {
        const json = JSON.parse(rawInput);
        parsed = Array.isArray(json) ? json : (json.cookies || [json]);
      } catch (e) {
        throw new Error('Could not parse JSON cookies file: ' + e.message);
      }
    } else if (Array.isArray(rawInput)) {
      parsed = rawInput;
    } else if (rawInput && Array.isArray(rawInput.cookies)) {
      parsed = rawInput.cookies;
    }

    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error('No cookie items found in the selected JSON file.');
    }

    return this._injectCdpCookies(parsed, service);
  }

  // Backwards-compatible Netscape format parser
  parseNetscapeCookies(content) {
    const lines = content.split('\n');
    const cookies = [];

    for (const line of lines) {
      let trimmed = line.trim();
      if (!trimmed) continue;

      let isHttpOnly = false;
      if (trimmed.startsWith('#HttpOnly_')) {
        isHttpOnly = true;
        trimmed = trimmed.replace('#HttpOnly_', '');
      } else if (trimmed.startsWith('#')) {
        continue;
      }

      const parts = trimmed.split('\t');
      if (parts.length < 7) continue;

      const [domain, flag, cookiePath, secure, expiry, name, value] = parts;
      if (!name || value === undefined) continue;

      cookies.push({
        domain,
        path: cookiePath,
        secure: secure.toUpperCase() === 'TRUE',
        expires: parseInt(expiry, 10),
        name: name.trim(),
        value: value.trim(),
        httpOnly: isHttpOnly
      });
    }
    return cookies;
  }

  async importCookiesText(rawText) {
    if (!rawText || typeof rawText !== 'string') {
      throw new Error('Please provide cookie content to import.');
    }

    let parsed = [];
    const trimmed = rawText.trim();

    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      return this.importCookiesJson('youtube', trimmed);
    }

    parsed = this.parseNetscapeCookies(trimmed);
    if (parsed.length === 0) {
      throw new Error('No valid cookies found in provided text.');
    }

    return this._injectCdpCookies(parsed, 'youtube');
  }
}

module.exports = new YTMDevtoolsAuthService();
