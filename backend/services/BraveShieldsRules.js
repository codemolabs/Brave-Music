const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const appConfig = require('../config/appConfig');

const RESOURCE_TYPE_MAP = {
  mainFrame: 'document',
  subFrame: 'subdocument',
  stylesheet: 'stylesheet',
  script: 'script',
  image: 'image',
  font: 'font',
  object: 'object',
  xhr: 'xhr',
  ping: 'ping',
  cspReport: 'csp_report',
  media: 'media',
  webSocket: 'websocket',
  other: 'other',
};

const BASELINE_MUSIC_CSS = [
  'ytmusic-upsell-dialog-renderer',
  'ytmusic-mealbar-promo-renderer',
  '#mealbar-promo-renderer',
  'ytd-ad-slot-renderer',
  'ytd-in-feed-ad-layout-renderer',
  'ytd-promoted-sparkles-web-renderer',
  'ytd-banner-promo-renderer',
  'ytd-display-ad-renderer',
  'ytd-statement-banner-renderer',
  'ytd-merch-shelf-renderer',
  'ytmusic-player-bar[is-ad]',
  '.ytp-ad-overlay-container',
  '.ytp-ad-message-container',
  '.ytp-ad-progress-list',
  '.ytp-ad-preview-container',
  '.ytp-ad-player-overlay',
  '.ytp-ad-player-overlay-flyout-cta',
  '.ytp-ad-action-interstitial',
  '.ytp-ad-text-overlay',
  '.Root__globalNav [data-testid="upgrade-button"]',
  '[aria-label="Upgrade to Premium"]',
  '.main-leaderboardComponent-container',
  '.desktop-banner-wrapper',
  '[data-testid="banner-container"]',
  '[data-testid="ad-leaderboard"]',
  '.sponsor-container',
  '.main-leaderboard-container',
  '.Root__top-bar-ad',
  '.Root__ads-container',
  'div[data-testid="top-bar-ad"]',
  'div[data-testid="upgrade-button"]',
  'button[data-testid="upgrade-button"]',
  '[data-testid="upgrade-modal"]',
  '[data-testid="protected-content-banner"]',
  '[data-testid="get-app-modal"]',
  '[data-testid="download-cta"]',
];

// Official Brave Shields Adblock Engine (adblock-rust 0.14.0 Aggressive + JS Fallback)
class BraveShieldsRules {
  constructor() {
    this.blockedDomains = new Set([
      // Google & YouTube Ad Networks
      'doubleclick.net',
      'googleadservices.com',
      'googlesyndication.com',
      'adservice.google.com',
      'pubads.g.doubleclick.net',
      'securepubads.g.doubleclick.net',
      'adclick.g.doubleclick.net',
      'stats.g.doubleclick.net',
      'googleads.g.doubleclick.net',
      'pagead2.googlesyndication.com',
      'ad.doubleclick.net',
      'static.doubleclick.net',
      '2mdn.net',

      // YouTube Video Ad & Telemetry Endpoints
      'youtube.com/pagead',
      'youtube.com/api/stats/ads',
      'youtube.com/api/stats/qoe',
      'youtube.com/ptracking',
      'youtube.com/pcs/activeview',
      'youtube.com/youtubei/v1/log_event',
      'youtube.com/pagead/parallel_ad_playback',
      'youtube.com/get_midroll_info',
      'youtube.com/youtubei/v1/player/ad_break',

      // Spotify Ad Endpoints
      'spclient.wg.spotify.com/ads',
      'spclient.wg.spotify.com/ad-logic',
      'spclient.wg.spotify.com/audio-stream-ad',
      'spclient.wg.spotify.com/melody/v1/check_preroll',
      'spotify.com/ads',
      'spotify.com/ad-logic',
      'spotify.com/gabo-receiver-service',
      'audio-ak-spotify-com.akamaized.net/ad',
      'audio-akp-spotify-com.akamaized.net/ad',
      'adstudio-assets.scdn.co',
      'scdn.co/mp3-ad',
      'pixel.byspotify.com',

      // Cross-platform Ad & Tracker Exchanges (Brave / EasyList standard)
      'scorecardresearch.com',
      'quantserve.com',
      'moatads.com',
      'pubmatic.com',
      'adnxs.com',
      'rubiconproject.com',
      'criteo.com',
      'advertising.com',
      'casalemedia.com',
      'openx.net',
      'smartadserver.com',
      'taboola.com',
      'outbrain.com',
      'amazon-adsystem.com'
    ]);

    this.blockedHosts = new Set();
    this.blockedHostPathRules = [];
    for (const rule of this.blockedDomains) {
      const slashIdx = rule.indexOf('/');
      if (slashIdx !== -1) {
        this.blockedHostPathRules.push({
          host: rule.slice(0, slashIdx).toLowerCase(),
          pathPrefix: rule.slice(slashIdx).toLowerCase()
        });
      } else {
        this.blockedHosts.add(rule.toLowerCase());
      }
    }

    this.nativeAddon = null;
    this.nativeInfo = null;
    this.initialized = false;
    this.aggressiveMode = true;
    this.cosmeticCache = new Map();
    this.redirectAssets = new Map();
    this.shieldProtocolActive = false;
  }

  ensureInitialized({ aggressive = true } = {}) {
    if (this.initialized && this.aggressiveMode === Boolean(aggressive)) {
      return this.nativeInfo;
    }

    this.aggressiveMode = Boolean(aggressive);
    this.cosmeticCache.clear();
    this.initialized = true;

    const addonPath = appConfig.paths.braveShieldsNative;
    if (!addonPath) {
      console.warn('[BraveShields] Native adblock-rust addon not found; using baseline JS rules.');
      return null;
    }

    try {
      if (!this.nativeAddon) {
        const mod = { exports: {} };
        process.dlopen(mod, addonPath);
        this.nativeAddon = mod.exports;
      }

      const shieldsDir = appConfig.paths.shieldsDir;
      const filterPaths = [
        path.join(shieldsDir, 'brave-filters-standard.txt.gz'),
      ];
      if (this.aggressiveMode) {
        filterPaths.push(path.join(shieldsDir, 'brave-filters-aggressive.txt.gz'));
      }
      filterPaths.push(path.join(shieldsDir, 'brave-music-shields.txt'));

      const existingFilterPaths = filterPaths.filter((p) => fs.existsSync(p));
      if (existingFilterPaths.length === 0) {
        console.warn('[BraveShields] No filter bundles found in', shieldsDir);
        return null;
      }

      const resourcesPath = path.join(shieldsDir, 'brave-resources.json.gz');
      const configPayload = {
        filterPaths: existingFilterPaths,
        resourcesPath: fs.existsSync(resourcesPath) ? resourcesPath : undefined,
        cacheDir: appConfig.paths.shieldsCacheDir,
        aggressive: this.aggressiveMode,
      };

      this.nativeInfo = this.nativeAddon.initShields(JSON.stringify(configPayload));
      console.log(
        `[BraveShields] Native adblock-rust v${this.nativeInfo.adblockVersion} active ` +
        `(${this.nativeInfo.aggressive ? 'Aggressive' : 'Standard'}, ` +
        `${this.nativeInfo.rulesCount} rules, ${this.nativeInfo.resourcesCount} resources, ` +
        `cache=${this.nativeInfo.fromCache})`
      );
      return this.nativeInfo;
    } catch (err) {
      console.warn('[BraveShields] Native engine init notice:', err?.message || err);
      this.nativeAddon = null;
      this.nativeInfo = null;
      return null;
    }
  }

  getEngineStatus() {
    this.ensureInitialized({ aggressive: this.aggressiveMode });
    return {
      native: Boolean(this.nativeInfo?.ok),
      aggressive: this.aggressiveMode,
      rulesCount: this.nativeInfo?.rulesCount || this.blockedDomains.size,
      resourcesCount: this.nativeInfo?.resourcesCount || 0,
      fromCache: Boolean(this.nativeInfo?.fromCache),
      adblockVersion: this.nativeInfo?.adblockVersion || 'js-fallback',
    };
  }

  setShieldProtocolActive(active) {
    this.shieldProtocolActive = Boolean(active);
  }

  registerRedirectDataUri(dataUri) {
    if (!dataUri || typeof dataUri !== 'string' || !dataUri.startsWith('data:')) return null;
    const commaIdx = dataUri.indexOf(',');
    if (commaIdx < 0) return null;

    const meta = dataUri.slice(5, commaIdx);
    const bodyRaw = dataUri.slice(commaIdx + 1);
    const isBase64 = /;base64$/i.test(meta);
    const mimeType = (meta.replace(/;base64$/i, '') || 'text/plain').split(';')[0].trim();

    const buffer = isBase64
      ? Buffer.from(bodyRaw, 'base64')
      : Buffer.from(decodeURIComponent(bodyRaw), 'utf8');

    const key = crypto.createHash('sha1').update(dataUri).digest('hex').slice(0, 24);
    if (!this.redirectAssets.has(key)) {
      if (this.redirectAssets.size >= 128) {
        const oldestKey = this.redirectAssets.keys().next().value;
        this.redirectAssets.delete(oldestKey);
      }
      this.redirectAssets.set(key, { mimeType, buffer });
    }
    return `brave-shield://noop/${key}`;
  }

  resolveShieldAsset(requestUrl) {
    try {
      const parsed = new URL(requestUrl);
      if (parsed.protocol !== 'brave-shield:' || parsed.hostname !== 'noop') return null;
      const key = parsed.pathname.replace(/^\/+/, '');
      return this.redirectAssets.get(key) || null;
    } catch (_) {
      return null;
    }
  }

  parseHttpUrl(targetUrl) {
    if (!targetUrl || typeof targetUrl !== 'string') return null;
    try {
      const parsed = new URL(targetUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  hostMatches(host, root) {
    return host === root || host.endsWith(`.${root}`);
  }

  isGoogleAuthUrl(targetUrl) {
    const parsed = this.parseHttpUrl(targetUrl);
    if (!parsed) return false;
    const host = parsed.hostname.toLowerCase();
    return (
      /^accounts\.google\.[a-z.]{2,6}$/.test(host) ||
      host === 'accounts.youtube.com' ||
      /^myaccount\.google\.[a-z.]{2,6}$/.test(host) ||
      host === 'consent.google.com' ||
      host === 'gds.google.com'
    );
  }

  isSpotifyInfraHost(host) {
    return (
      this.hostMatches(host, 'spotify.com') ||
      this.hostMatches(host, 'spotifycdn.com') ||
      this.hostMatches(host, 'scdn.co') ||
      this.hostMatches(host, 'pscdn.co') ||
      host.startsWith('audio-ak-spotify')
    );
  }

  // Strictly match hostname (and host-scoped paths) so third-party trackers cannot bypass via /signin, /verify, or /oauth query strings.
  isAuthUrl(targetUrl) {
    const parsed = this.parseHttpUrl(targetUrl);
    if (!parsed) return false;
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();

    if (this.isGoogleAuthUrl(targetUrl)) return true;

    const exactAuthHosts = [
      'apis.google.com',
      'oauth2.googleapis.com',
      'identitytoolkit.googleapis.com',
      'securetoken.googleapis.com',
      'play.google.com',
      'clients2.google.com',
      'clients4.google.com',
      'clients6.google.com',
      'challenges.cloudflare.com',
      'appleid.apple.com',
      'login.live.com',
      'accounts.spotify.com',
      'challenge.spotify.com'
    ];
    if (exactAuthHosts.includes(host)) return true;

    const suffixAuthHosts = [
      'gstatic.com',
      'recaptcha.net',
      'hcaptcha.com',
      'arkoselabs.com',
      'funcaptcha.com',
      'geetest.com'
    ];
    if (suffixAuthHosts.some((root) => this.hostMatches(host, root))) return true;

    if (/^(?:www\.)?google\.[a-z.]{2,6}$/.test(host) && pathname.startsWith('/recaptcha')) {
      return true;
    }

    if (this.hostMatches(host, 'cloudflare.com') &&
        (pathname.startsWith('/cdn-cgi/challenge') || pathname.includes('/turnstile'))) {
      return true;
    }

    if ((host === 'facebook.com' || host === 'www.facebook.com' || host === 'm.facebook.com') &&
        (pathname.startsWith('/login') || /^\/(?:v[\d.]+\/)?dialog\/oauth/.test(pathname))) {
      return true;
    }

    if ((host === 'open.spotify.com' || host === 'www.spotify.com' || host === 'spotify.com') &&
        (pathname.startsWith('/login') ||
         pathname.startsWith('/signup') ||
         pathname.startsWith('/authorize') ||
         pathname.startsWith('/oauth') ||
         pathname.startsWith('/challenge') ||
         /^\/intl-[a-z-]+\/(?:login|signup|authorize)/.test(pathname))) {
      return true;
    }

    if ((host === 'music.youtube.com' || host === 'www.youtube.com' || host === 'youtube.com') &&
        (pathname.startsWith('/signin') || pathname.startsWith('/servicelogin'))) {
      return true;
    }

    return false;
  }

  mapResourceType(resourceType) {
    if (!resourceType || typeof resourceType !== 'string') return 'other';
    return RESOURCE_TYPE_MAP[resourceType] || resourceType.toLowerCase();
  }

  evaluateRequest(targetUrl, sourceUrl = '', resourceType = 'other', method = 'GET') {
    const parsed = this.parseHttpUrl(targetUrl);
    if (!parsed) {
      return { blocked: false, redirect: null, rewrittenUrl: null, native: false };
    }
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      return { blocked: false, redirect: null, rewrittenUrl: null, native: false };
    }
    if (this.isAuthUrl(targetUrl)) {
      return { blocked: false, redirect: null, rewrittenUrl: null, native: false };
    }

    this.ensureInitialized({ aggressive: this.aggressiveMode });

    const effectiveSource = this.parseHttpUrl(sourceUrl) ? sourceUrl : targetUrl;
    const mappedType = this.mapResourceType(resourceType);
    const normMethod = String(method || 'get').toLowerCase();

    if (this.nativeAddon && this.nativeInfo?.ok) {
      const nativeRes = this.nativeAddon.checkRequest(targetUrl, effectiveSource, mappedType, normMethod);
      if (nativeRes.blocked) {
        let redirectUrl = nativeRes.redirect || null;
        if (redirectUrl && this.shieldProtocolActive) {
          redirectUrl = this.registerRedirectDataUri(redirectUrl) || redirectUrl;
        }
        return {
          blocked: true,
          important: Boolean(nativeRes.important),
          redirect: redirectUrl,
          rewrittenUrl: null,
          native: true,
        };
      }
      if (!nativeRes.hasException && this.isUrlBlocked(targetUrl)) {
        return { blocked: true, important: false, redirect: null, rewrittenUrl: null, native: false };
      }
      return {
        blocked: false,
        important: false,
        redirect: null,
        rewrittenUrl: (nativeRes.rewrittenUrl && nativeRes.rewrittenUrl !== targetUrl) ? nativeRes.rewrittenUrl : null,
        native: true,
      };
    }

    const jsBlocked = this.isUrlBlocked(targetUrl);
    return { blocked: jsBlocked, important: false, redirect: null, rewrittenUrl: null, native: false };
  }

  getCosmeticResources(pageUrl) {
    const parsed = this.parseHttpUrl(pageUrl);
    if (!parsed || this.isAuthUrl(pageUrl)) {
      return {
        hideSelectors: [],
        proceduralActions: [],
        injectedScript: '',
        cssText: '',
        native: false,
        aggressive: this.aggressiveMode,
      };
    }

    this.ensureInitialized({ aggressive: this.aggressiveMode });

    const cacheKey = `${parsed.hostname}${parsed.pathname.startsWith('/watch') ? '/watch' : '/'}`;
    if (this.cosmeticCache.has(cacheKey)) {
      return this.cosmeticCache.get(cacheKey);
    }

    let hideSelectors = [];
    let proceduralActions = [];
    let injectedScript = '';
    let isNative = false;

    if (this.nativeAddon && this.nativeInfo?.ok) {
      try {
        const res = this.nativeAddon.getCosmeticResources(pageUrl);
        hideSelectors = Array.isArray(res.hideSelectors) ? res.hideSelectors : [];
        proceduralActions = Array.isArray(res.proceduralActions) ? res.proceduralActions : [];
        injectedScript = typeof res.injectedScript === 'string' ? res.injectedScript : '';
        isNative = true;
      } catch (err) {
        console.warn('[BraveShields] Cosmetic lookup warning:', err?.message || err);
      }
    }

    const isPureCssSelector = (sel) => {
      if (typeof sel !== 'string' || !sel.trim()) return false;
      if (/^\{|\}$/.test(sel.trim())) return false;
      return !/:(?:has-text|xpath|matches-css|matches-attr|matches-path|matches-prop|upward|remove-attr|remove-class|remove|style|min-text-length|watch-attr)\(|:-abp-/i.test(sel);
    };

    const mergedSelectors = Array.from(new Set([...hideSelectors, ...BASELINE_MUSIC_CSS]))
      .filter(isPureCssSelector);
    const cssText = mergedSelectors.length
      ? `${mergedSelectors.join(',\n')} { display: none !important; visibility: hidden !important; opacity: 0 !important; pointer-events: none !important; }`
      : '';

    const payload = {
      hideSelectors: mergedSelectors,
      proceduralActions,
      injectedScript,
      cssText,
      native: isNative,
      aggressive: this.aggressiveMode,
    };

    if (this.cosmeticCache.size >= 64) {
      const firstKey = this.cosmeticCache.keys().next().value;
      this.cosmeticCache.delete(firstKey);
    }
    this.cosmeticCache.set(cacheKey, payload);
    return payload;
  }

  // O(1) label-suffix check against blockedHosts + host-scoped path rules
  isUrlBlocked(targetUrl) {
    const parsed = this.parseHttpUrl(targetUrl);
    if (!parsed) return false;
    if (this.isAuthUrl(targetUrl)) return false;

    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();

    if (this.hostMatches(host, 'youtube.com') &&
        (pathname.startsWith('/pagead/') ||
         pathname.startsWith('/api/stats/ads') ||
         pathname.startsWith('/ptracking') ||
         pathname.startsWith('/pcs/activeview') ||
         pathname.startsWith('/get_midroll_info') ||
         pathname.startsWith('/youtubei/v1/player/ad_break') ||
         pathname.startsWith('/youtubei/v1/log_event'))) {
      return true;
    }

    if (host.endsWith('.googlevideo.com') &&
        (pathname.startsWith('/videoplayback') || pathname.startsWith('/initplayback')) &&
        (parsed.searchParams.has('adformat') || parsed.searchParams.has('oad'))) {
      return true;
    }

    if (this.blockedHosts.has(host)) return true;
    let idx = host.indexOf('.');
    while (idx !== -1) {
      const parent = host.slice(idx + 1);
      if (this.blockedHosts.has(parent)) return true;
      idx = host.indexOf('.', idx + 1);
    }

    for (const rule of this.blockedHostPathRules) {
      if (this.hostMatches(host, rule.host) && pathname.startsWith(rule.pathPrefix)) {
        return true;
      }
    }

    // Preserve non-ad Spotify infra hosts after explicit /ads, /ad-logic, and mp3-ad rules run above
    if (this.isSpotifyInfraHost(host)) {
      return false;
    }

    return false;
  }
}

module.exports = new BraveShieldsRules();
